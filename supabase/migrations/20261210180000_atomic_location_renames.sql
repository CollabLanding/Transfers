create function transfers_private.is_location_rename(p_table oid)
returns boolean language sql stable set search_path='' as $$
  select current_user=pg_catalog.pg_get_userbyid(relowner)
    and current_setting('transfers.location_rename',true)='on'
  from pg_catalog.pg_class where oid=p_table
$$;
revoke all on function transfers_private.is_location_rename(oid) from public,anon;
grant execute on function transfers_private.is_location_rename(oid) to authenticated,service_role;

CREATE OR REPLACE FUNCTION transfers_private.capture_eta_departure()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op='UPDATE' and transfers_private.is_location_rename(tg_relid) then return new; end if;
  if tg_op='INSERT' then
    new.departure_eta:=null;
    new.eta_leg_index:=case when new.order_status='In Transit' then new.driver_stops_delivered end;
    new.eta_departed_at:=case when new.order_status='In Transit' then clock_timestamp() end;
  elsif new.order_status is distinct from old.order_status
      or (new.order_status='In Transit' and new.eta_leg_index is distinct from old.eta_leg_index) then
    new.departure_eta:=null;
    new.eta_leg_index:=case
      when new.order_status='In Transit' then new.driver_stops_delivered
      when new.order_status='On Site' then old.eta_leg_index
    end;
    new.eta_departed_at:=case when new.order_status='In Transit' then clock_timestamp() end;
  elsif (new.origin,new.destination,new.additional_stop,new.additional_stop_2,new.additional_stop_3,
         new.additional_stop_4,new.driver,new.scheduled_date,new.driver_stops_delivered)
       is distinct from
        (old.origin,old.destination,old.additional_stop,old.additional_stop_2,old.additional_stop_3,
         old.additional_stop_4,old.driver,old.scheduled_date,old.driver_stops_delivered) then
    new.departure_eta:=null;
    new.eta_departed_at:=null;
    new.eta_leg_index:=null;
  else
    new.eta_departed_at:=old.eta_departed_at;
    new.eta_leg_index:=old.eta_leg_index;
    if current_user <> 'postgres' then new.departure_eta:=old.departure_eta; end if;
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION transfers_private.enforce_transfer_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null then return new;end if;
 if tg_op='UPDATE' then
   if transfers_private.is_location_rename(tg_relid) then return new; end if;
   -- The driver RPC runs as the table owner and has already locked and checked the assignment.
   if current_user = pg_catalog.pg_get_userbyid((select relowner from pg_catalog.pg_class where oid=tg_relid))
      and transfers_private.current_access_role()='Driver'
      and (to_jsonb(new)-'order_status'-'updated_at'-'driver_stops_delivered'-'eta_leg_index') = (to_jsonb(old)-'order_status'-'updated_at'-'driver_stops_delivered'-'eta_leg_index')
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
end $function$
;

CREATE OR REPLACE FUNCTION transfers_private.reset_driver_stop_progress()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op='UPDATE' and transfers_private.is_location_rename(tg_relid) then return new; end if;
  if (new.origin,new.additional_stop,new.additional_stop_2,new.additional_stop_3,new.additional_stop_4,new.stop_type,new.stop_type_2,new.stop_type_3,new.stop_type_4,new.destination)
      is distinct from (old.origin,old.additional_stop,old.additional_stop_2,old.additional_stop_3,old.additional_stop_4,old.stop_type,old.stop_type_2,old.stop_type_3,old.stop_type_4,old.destination) then
    new.driver_stops_delivered:=0;
  end if;
  return new;
end $function$
;

create function transfers_private.save_location(
  p_original text,p_name text,p_address text,p_city text,p_state text,p_contact_name text,p_contact_number text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  original text:=btrim(p_original);
  replacement text:=btrim(p_name);
  saved public.transfer_locations;
  prior_context text:=current_setting('transfers.location_rename',true);
begin
  if auth.uid() is null or not coalesce(transfers_private.has_permission('locations'),false) then
    raise exception 'Location management access required' using errcode='42501';
  end if;
  if nullif(original,'') is null or nullif(replacement,'') is null then
    raise exception 'Enter a location name.';
  end if;

  perform pg_advisory_xact_lock(70428120);
  if exists(select 1 from public.transfer_locations where lower(name)=lower(replacement) and name<>original) then
    raise exception 'A location with that name already exists.' using errcode='23505';
  end if;

  update public.transfer_locations set name=replacement,address=p_address,city=p_city,state=p_state,
    contact_name=p_contact_name,contact_number=p_contact_number
  where name=original returning * into saved;
  if not found then raise exception 'This location no longer exists. Reload the Locations page.'; end if;

  if original<>replacement then
    -- A directory rename preserves the route, completed stops, and ETA.
    perform set_config('transfers.location_rename','on',true);
    update public.transfers set
      origin=case when origin=original then replacement else origin end,
      destination=case when destination=original then replacement else destination end,
      additional_stop=case when additional_stop=original then replacement else additional_stop end,
      additional_stop_2=case when additional_stop_2=original then replacement else additional_stop_2 end,
      additional_stop_3=case when additional_stop_3=original then replacement else additional_stop_3 end,
      additional_stop_4=case when additional_stop_4=original then replacement else additional_stop_4 end,
      updated_at=now()
    where original in (origin,destination,additional_stop,additional_stop_2,additional_stop_3,additional_stop_4);
    perform set_config('transfers.location_rename',coalesce(prior_context,''),true);
  end if;
  return to_jsonb(saved);
end $$;

create function public.save_transfer_location(
  p_original text,p_name text,p_address text,p_city text,p_state text,p_contact_name text,p_contact_number text
) returns jsonb language sql security invoker set search_path='' as $$
  select transfers_private.save_location(p_original,p_name,p_address,p_city,p_state,p_contact_name,p_contact_number)
$$;

revoke all on function transfers_private.save_location(text,text,text,text,text,text,text),
  public.save_transfer_location(text,text,text,text,text,text,text) from public,anon;
grant execute on function transfers_private.save_location(text,text,text,text,text,text,text),
  public.save_transfer_location(text,text,text,text,text,text,text) to authenticated;
