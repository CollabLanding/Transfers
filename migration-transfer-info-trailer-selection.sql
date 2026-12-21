alter table public.transfers add column trailer_number text
 check (trailer_number is null or trailer_number ~ '^[A-Z0-9-]{1,30}$');

create function transfers_private.guard_transfer_trailer() returns trigger
language plpgsql set search_path='' as $fn$
begin
 if auth.uid() is not null and new.trailer_number is distinct from old.trailer_number
    and not transfers_private.has_permission('edit_load') then
  raise exception 'Editing the transfer trailer is not permitted' using errcode='42501';
 end if;
 return new;
end
$fn$;
revoke all on function transfers_private.guard_transfer_trailer() from public,anon,authenticated;
create trigger guard_transfer_trailer before update of trailer_number on public.transfers
 for each row execute function transfers_private.guard_transfer_trailer();

create function public.get_transfer_trailer_catalog() returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare k text; api_key text; issued bigint:=floor(extract(epoch from now())); response extensions.http_response;
begin
 if auth.uid() is null or not transfers_private.has_permission('edit_load') then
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
revoke all on function public.get_transfer_trailer_catalog() from public,anon,authenticated;
grant execute on function public.get_transfer_trailer_catalog() to authenticated;