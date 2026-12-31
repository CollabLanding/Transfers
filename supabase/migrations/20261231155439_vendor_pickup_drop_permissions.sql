alter table transfers_private.vendor_blocked_locations
  add column block_pickup boolean not null default true,
  add column block_drop boolean not null default true;

create function transfers_private.vendor_route_allowed(p_pickups text[],p_drops text[])
returns boolean language sql stable security definer set search_path=''
as $$
  select not exists (
    select 1 from transfers_private.vendor_blocked_locations b
    where b.vendor_id=(select auth.uid())
      and ((b.block_pickup and b.location=any(p_pickups)) or (b.block_drop and b.location=any(p_drops)))
  );
$$;
revoke execute on function transfers_private.vendor_route_allowed(text[],text[]) from public,anon;
grant execute on function transfers_private.vendor_route_allowed(text[],text[]) to authenticated;

create or replace function public.get_vendor_view_editor(p_vendor uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
  if auth.uid() is null or not public.is_latest_board_session()
     or transfers_private.current_access_role() not in ('Admin','Owner')
     or not transfers_private.has_permission('manage_users') then
    raise exception 'User management access required' using errcode='42501';
  end if;
  if not exists (select 1 from auth.users u
     left join transfers_private.user_access a on a.user_id=u.id
     where u.id=p_vendor and coalesce(a.role,'Vendor')='Vendor') then
    raise exception 'Select a Vendor account' using errcode='42501';
  end if;
  return jsonb_build_object(
    'hidden_fields',coalesce((select hidden_fields from transfers_private.vendor_view_settings where vendor_id=p_vendor),'{}'::text[]),
    'locations',coalesce((select jsonb_agg(jsonb_build_object('name',l.name,'pickup_allowed',not coalesce(b.block_pickup,false),'drop_allowed',not coalesce(b.block_drop,false)) order by l.name)
      from public.transfer_locations l left join transfers_private.vendor_blocked_locations b on b.location=l.name and b.vendor_id=p_vendor),'[]'::jsonb)
  );
end;
$$;


create or replace function public.save_vendor_view_editor(p_vendor uuid,p_hidden text[],p_pickup_blocked text[],p_drop_blocked text[])
returns void language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null or not public.is_latest_board_session()
     or transfers_private.current_access_role() not in ('Admin','Owner')
     or not transfers_private.has_permission('manage_users') then
    raise exception 'User management access required' using errcode='42501';
  end if;
  if not exists (select 1 from auth.users u
     left join transfers_private.user_access a on a.user_id=u.id
     where u.id=p_vendor and coalesce(a.role,'Vendor')='Vendor') then
    raise exception 'Select a Vendor account' using errcode='42501';
  end if;
  if p_hidden is null or p_pickup_blocked is null or p_drop_blocked is null or array_position(p_hidden,null) is not null
     or array_position(p_pickup_blocked,null) is not null or array_position(p_drop_blocked,null) is not null
     or not p_hidden <@ array['move_number','scheduled_date','scheduled_time','pickup','drop','docks','stop_type','order_status','eta','status_actions','build_driver','build_status','build_packing','build_docks','build_pickup','build_drop','build_notes','build_urgent']::text[] then
    raise exception 'Invalid Vendor View settings';
  end if;
  insert into transfers_private.vendor_view_settings(vendor_id,hidden_fields)
  values(p_vendor,p_hidden)
  on conflict(vendor_id) do update set hidden_fields=excluded.hidden_fields;
  delete from transfers_private.vendor_blocked_locations where vendor_id=p_vendor;
  insert into transfers_private.vendor_blocked_locations(vendor_id,location,block_pickup,block_drop)
  select p_vendor, location, location=any(p_pickup_blocked), location=any(p_drop_blocked)
  from (select unnest(p_pickup_blocked) as location union select unnest(p_drop_blocked)) selected;
end;
$$;


revoke execute on function public.save_vendor_view_editor(uuid,text[],text[]) from authenticated;
revoke execute on function public.save_vendor_view_editor(uuid,text[],text[],text[]) from public,anon;
grant execute on function public.save_vendor_view_editor(uuid,text[],text[],text[]) to authenticated;

CREATE OR REPLACE FUNCTION transfers_private.board_options()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 return jsonb_build_object(
 'hidden_fields',case when transfers_private.current_access_role()='Vendor' then to_jsonb(transfers_private.vendor_hidden_fields()) else '[]'::jsonb end,
 'drivers',(select coalesce(jsonb_agg(jsonb_build_object('name',name,'sort_order',sort_order,'is_active',is_active,'inactive_periods',inactive_periods) order by sort_order,name),'[]'::jsonb) from public.transfer_drivers),
 'locations',(select coalesce(jsonb_agg(jsonb_build_object('name',name) order by name),'[]'::jsonb)
    from public.transfer_locations where transfers_private.current_access_role()<>'Vendor'
      or transfers_private.vendor_route_allowed(array[name],array[]::text[])
      or transfers_private.vendor_route_allowed(array[]::text[],array[name])),
 'pickup_locations',(select coalesce(jsonb_agg(name order by name),'[]'::jsonb) from public.transfer_locations
    where transfers_private.current_access_role()<>'Vendor' or transfers_private.vendor_route_allowed(array[name],array[]::text[])),
 'drop_locations',(select coalesce(jsonb_agg(name order by name),'[]'::jsonb) from public.transfer_locations
    where transfers_private.current_access_role()<>'Vendor' or transfers_private.vendor_route_allowed(array[]::text[],array[name])));
end $function$;



CREATE OR REPLACE FUNCTION transfers_private.enforce_transfer_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare vendor_hidden text[];
begin
 if auth.uid() is null then return new;end if;
 if transfers_private.current_access_role()='Vendor' then
   if tg_op='INSERT' then
     vendor_hidden:=transfers_private.vendor_hidden_fields();
     if ('build_status'=any(vendor_hidden) and new.order_status is distinct from 'Planned')
        or ('build_packing'=any(vendor_hidden) and (coalesce(new.pallet_count,0)<>0 or new.packing_slip is not null))
        or ('build_docks'=any(vendor_hidden) and (new.dock_number is not null or new.destination_dock_number is not null))
        or ('build_notes'=any(vendor_hidden) and coalesce(new.job_number,'')<>'')
        or ('build_urgent'=any(vendor_hidden) and new.urgent)
        or exists (select 1 from (values (new.additional_stop,new.stop_type),(new.additional_stop_2,new.stop_type_2),(new.additional_stop_3,new.stop_type_3),(new.additional_stop_4,new.stop_type_4)) s(location,kind)
          where nullif(s.location,'') is not null and (case lower(s.kind) when 'drop' then 'build_drop' else 'build_pickup' end)=any(vendor_hidden)) then
       raise exception 'A field in this transfer is unavailable to your Vendor account' using errcode='42501';
     end if;
   end if;
   if tg_op='INSERT' or
      (new.origin,new.destination,new.additional_stop,new.additional_stop_2,new.additional_stop_3,new.additional_stop_4,new.stop_type,new.stop_type_2,new.stop_type_3,new.stop_type_4)
      is distinct from
      (old.origin,old.destination,old.additional_stop,old.additional_stop_2,old.additional_stop_3,old.additional_stop_4,old.stop_type,old.stop_type_2,old.stop_type_3,old.stop_type_4) then
     if not transfers_private.vendor_route_allowed(array[new.origin],array[new.destination])
        or exists (
          select 1 from (values
            (new.additional_stop,new.stop_type),(new.additional_stop_2,new.stop_type_2),
            (new.additional_stop_3,new.stop_type_3),(new.additional_stop_4,new.stop_type_4)
          ) s(location,kind)
          where nullif(s.location,'') is not null
            and not transfers_private.vendor_route_allowed(
              case when lower(s.kind)='drop' then array[]::text[] else array[s.location] end,
              case when lower(s.kind)='pickup' then array[]::text[] else array[s.location] end)
        ) then
       raise exception 'A location in this route is unavailable to your Vendor account' using errcode='42501';
     end if;
   end if;
 end if;
 if new.order_status = 'Cancelled' then
   if tg_op = 'INSERT' or new.order_status is distinct from old.order_status then
     if transfers_private.current_access_role() = 'Driver' then
       raise exception 'Driver accounts cannot cancel transfers' using errcode = '42501';
     end if;
   end if;
 end if;

 if tg_op='UPDATE' then
   if transfers_private.is_location_rename(tg_relid) then return new; end if;
   if transfers_private.current_access_role()='Vendor' and new.order_status is distinct from old.order_status then
     if current_user = pg_catalog.pg_get_userbyid((select relowner from pg_catalog.pg_class where oid=tg_relid))
        and old.created_by=auth.uid()
        and ((old.order_status='Planned' and new.order_status in ('Loading','Loaded'))
             or (old.order_status='Loading' and new.order_status='Loaded'))
        and not exists (select 1 from transfers_private.vendor_status_handoffs h where h.transfer_id=old.id)
        and (to_jsonb(new)-'order_status'-'updated_at')=(to_jsonb(old)-'order_status'-'updated_at')
     then return new; end if;
     raise exception 'Vendor status change is no longer available' using errcode='42501';
   end if;
   -- The driver RPC runs as the table owner and has already locked and checked the assignment.
   if current_user = pg_catalog.pg_get_userbyid((select relowner from pg_catalog.pg_class where oid=tg_relid))
      and transfers_private.current_access_role()='Driver'
      and (to_jsonb(new)-'order_status'-'updated_at'-'driver_stops_delivered'-'eta_leg_index'-'trailer_number') = (to_jsonb(old)-'order_status'-'updated_at'-'driver_stops_delivered'-'eta_leg_index'-'trailer_number')
   then return new; end if;
 if new.id is distinct from old.id or new.created_by is distinct from old.created_by or new.created_by_name is distinct from old.created_by_name or new.move_number is distinct from old.move_number or new.created_at is distinct from old.created_at then raise exception 'Load identity and creator cannot be changed' using errcode='42501';end if;
 if (new.scheduled_date,new.scheduled_time,new.driver) is distinct from (old.scheduled_date,old.scheduled_time,old.driver) and not (transfers_private.has_any_permission(array['edit_load','move_load','summary_edit']) or (transfers_private.has_permission('resize_load') and new.scheduled_date=old.scheduled_date and new.driver=old.driver and new.duration_minutes is distinct from old.duration_minutes)) then raise exception 'Moving loads is not permitted' using errcode='42501';end if;
 if new.duration_minutes is distinct from old.duration_minutes and not transfers_private.has_any_permission(array['edit_load','resize_load','summary_edit']) then raise exception 'Resizing loads is not permitted' using errcode='42501';end if;
 if (new.origin,new.destination,new.additional_stop,new.additional_stop_2,new.additional_stop_3,new.additional_stop_4,new.stop_type,new.stop_type_2,new.stop_type_3,new.stop_type_4,new.driver_stops_delivered,new.eta_leg_index,new.dock_number,new.destination_dock_number,new.pallet_count,new.packing_slip,new.job_number,new.order_status) is distinct from (old.origin,old.destination,old.additional_stop,old.additional_stop_2,old.additional_stop_3,old.additional_stop_4,old.stop_type,old.stop_type_2,old.stop_type_3,old.stop_type_4,old.driver_stops_delivered,old.eta_leg_index,old.dock_number,old.destination_dock_number,old.pallet_count,old.packing_slip,old.job_number,old.order_status) and not transfers_private.has_any_permission(array['edit_load','summary_edit']) then raise exception 'Editing loads is not permitted' using errcode='42501';end if;
 if new.linked_next_id is distinct from old.linked_next_id and not transfers_private.has_permission('link_boxes') then raise exception 'Linking loads is not permitted' using errcode='42501';end if;
 if (new.urgent,new.pickup_by_date,new.pickup_by_time,new.deliver_by_date,new.deliver_by_time) is distinct from (old.urgent,old.pickup_by_date,old.pickup_by_time,old.deliver_by_date,old.deliver_by_time) and not transfers_private.has_permission('load_deadlines') then raise exception 'Urgency and deadline editing is not permitted' using errcode='42501';end if;
 else
 if not transfers_private.has_any_permission(array['create_load','duplicate_load','duplicate_day','restore_records']) then raise exception 'Creating loads is not permitted' using errcode='42501';end if;
 if (new.urgent or new.pickup_by_date is not null or new.pickup_by_time is not null or new.deliver_by_date is not null or new.deliver_by_time is not null) and not transfers_private.has_any_permission(array['load_deadlines','duplicate_load','duplicate_day','restore_records']) then raise exception 'Urgency and deadline access required' using errcode='42501';end if;
 end if;
 return new;
end $function$;

