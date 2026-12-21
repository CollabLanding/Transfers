create or replace function public.get_transfer_trailer_catalog() returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare k text; api_key text; issued bigint:=floor(extract(epoch from now())); response extensions.http_response;
begin
 if auth.uid() is null or not (
   transfers_private.has_permission('edit_load') or exists(
     select from transfers_private.user_access a join public.transfers t on t.driver=a.driver_slot
     where a.user_id=auth.uid() and a.role='Driver'
       and t.scheduled_date=(now() at time zone 'America/Chicago')::date
       and t.order_status not in ('Delivered','Cancelled')
   )
 ) then
   raise exception 'Trailer catalog access required' using errcode='42501';
 end if;
 select decrypted_secret into k from vault.decrypted_secrets where name='transfer_trailer_bridge';
 select decrypted_secret into api_key from vault.decrypted_secrets where name='transfer_trailer_yard_api_key';
 if k is null or api_key is null then raise exception 'Trailer catalog unavailable'; end if;
 perform set_config('http.curlopt_timeout_msec','4000',true);
 perform set_config('http.curlopt_connecttimeout_msec','2000',true);
 select * into response from extensions.http(('POST',
   'https://wcbmyrtpmrwstbmkeqjt.supabase.co/rest/v1/rpc/get_transfer_bridge_trailer_catalog',
   array[extensions.http_header('apikey',api_key)],'application/json',
   jsonb_build_object('p_time',issued,
     'p_signature',encode(extensions.hmac('trailer-catalog:'||issued::text,k,'sha256'),'hex'))::text
 )::extensions.http_request);
 if response.status<>200 then raise exception 'Trailer catalog unavailable'; end if;
 return response.content::jsonb;
end
$fn$;

create or replace function transfers_private.guard_transfer_trailer() returns trigger
language plpgsql set search_path='' as $fn$
begin
 if auth.uid() is not null and new.trailer_number is distinct from old.trailer_number
    and not transfers_private.has_permission('edit_load')
    and not (transfers_private.current_access_role()='Driver'
      and current_user=pg_catalog.pg_get_userbyid((select relowner from pg_catalog.pg_class where oid=tg_relid))) then
  raise exception 'Editing the transfer trailer is not permitted' using errcode='42501';
 end if;
 return new;
end
$fn$;

do $migration$
declare def text; old_compare constant text:=$old$-'driver_stops_delivered'-'eta_leg_index'$old$;
begin
 def:=pg_get_functiondef('transfers_private.enforce_transfer_permissions()'::regprocedure);
 if strpos(def,old_compare)=0 then raise exception 'Transfer permission trigger changed'; end if;
 execute replace(def,old_compare,old_compare||$new$-'trailer_number'$new$);
 def:=pg_get_functiondef('transfers_private.driver_dispatches()'::regprocedure);
 if strpos(def,$old$'destination_dock',destination_dock_number,'pallets'$old$)=0 then raise exception 'Driver dispatch projection changed'; end if;
 execute replace(def,$old$'destination_dock',destination_dock_number,'pallets'$old$,
   $new$'destination_dock',destination_dock_number,'trailer_number',trailer_number,'pallets'$new$);
end
$migration$;

create function public.set_my_driver_trailer(p_id uuid,p_trailer_number text,p_previous_trailer text)
returns void language plpgsql security definer set search_path='' as $fn$
declare slot text; job public.transfers%rowtype; selected text:=nullif(upper(btrim(p_trailer_number)),'');
begin
 if not exists(select from transfers_private.user_access where user_id=auth.uid() and role='Driver' and driver_slot is not null) then
   raise exception 'Driver column required' using errcode='42501';
 end if;
 if selected is not null and (selected !~ '^[A-Z0-9-]{1,30}$' or not (public.get_transfer_trailer_catalog() ? selected)) then
   raise exception 'Select a trailer from the catalog';
 end if;
 select a.driver_slot into slot from transfers_private.user_access a
 where a.user_id=auth.uid() and a.role='Driver' for share;
 if slot is null then raise exception 'Driver column required' using errcode='42501'; end if;
 select * into job from public.transfers where id=p_id and driver=slot
   and scheduled_date=(now() at time zone 'America/Chicago')::date for update;
 if not found then raise exception 'This move is no longer assigned to you today' using errcode='42501'; end if;
 if job.order_status in ('Cancelled','Delivered') then raise exception 'This move is already closed'; end if;
 if job.trailer_number is distinct from p_previous_trailer then raise exception 'The trailer changed. Close and reopen the picker to review the latest assignment.'; end if;
 if job.trailer_number is distinct from selected then
   update public.transfers set trailer_number=selected,updated_at=now() where id=job.id;
 end if;
end
$fn$;
revoke all on function public.set_my_driver_trailer(uuid,text,text) from public,anon,authenticated;
grant execute on function public.set_my_driver_trailer(uuid,text,text) to authenticated;
