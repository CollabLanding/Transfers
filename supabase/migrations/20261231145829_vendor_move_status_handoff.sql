create table transfers_private.vendor_status_handoffs (
  transfer_id uuid primary key
);
alter table transfers_private.vendor_status_handoffs enable row level security;
revoke all on transfers_private.vendor_status_handoffs from public, anon, authenticated;

create function transfers_private.record_vendor_status_handoff()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.order_status is distinct from old.order_status
     and (auth.uid() is null or transfers_private.current_access_role() <> 'Vendor') then
    insert into transfers_private.vendor_status_handoffs(transfer_id)
    values(new.id) on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function transfers_private.record_vendor_status_handoff() from public, anon, authenticated;
create trigger record_vendor_status_handoff
after update on public.transfers for each row
execute function transfers_private.record_vendor_status_handoff();

-- Vendor status editing did not exist before this migration.
insert into transfers_private.vendor_status_handoffs(transfer_id)
select distinct transfer_id from public.transfer_activity
where action='Status changed' and transfer_id is not null
on conflict do nothing;

CREATE OR REPLACE FUNCTION transfers_private.enforce_transfer_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null then return new;end if;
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

create function public.update_vendor_move_status(p_id uuid, p_expected text, p_status text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_latest_board_session()
     or transfers_private.current_access_role() <> 'Vendor' then
    raise exception 'Active Vendor session required' using errcode='42501';
  end if;
  update public.transfers t
     set order_status=p_status, updated_at=now()
   where t.id=p_id and t.created_by=auth.uid() and t.order_status=p_expected
     and ((t.order_status='Planned' and p_status in ('Loading','Loaded'))
          or (t.order_status='Loading' and p_status='Loaded'))
     and not exists (select 1 from transfers_private.vendor_status_handoffs h where h.transfer_id=t.id);
  if not found then
    raise exception 'Status changed or is now managed by dispatch. Refresh My Moves and try again.' using errcode='42501';
  end if;
end;
$$;
revoke execute on function public.update_vendor_move_status(uuid,text,text) from public, anon;
grant execute on function public.update_vendor_move_status(uuid,text,text) to authenticated;

CREATE OR REPLACE FUNCTION public.get_vendor_moves(p_offset integer DEFAULT 0)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'id', t.id,
    'move_number', t.move_number,
    'vendor_can_update', t.order_status in ('Planned','Loading') and not exists (
      select 1 from transfers_private.vendor_status_handoffs h where h.transfer_id=t.id
    ),
    'scheduled_date', t.scheduled_date,
    'scheduled_time', t.scheduled_time,
    'order_status', t.order_status,
    'departure_eta', t.departure_eta,
    'manual_eta', t.manual_eta,
    'stops', (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'location', s.location, 'dock', s.dock, 'type', s.kind
      ) order by s.position)
      from (values
        (1,t.origin,t.dock_number,'Pickup'),
        (2,t.additional_stop,null,t.stop_type),
        (3,t.additional_stop_2,null,t.stop_type_2),
        (4,t.additional_stop_3,null,t.stop_type_3),
        (5,t.additional_stop_4,null,t.stop_type_4),
        (6,t.destination,t.destination_dock_number,'Drop')
      ) s(position,location,dock,kind)
      where nullif(s.location,'') is not null
    )
  )
  from public.transfers t
  where t.created_by = (select auth.uid())
    and (select transfers_private.current_access_role()) = 'Vendor'
    and (select public.is_latest_board_session())
  order by t.scheduled_date desc, t.scheduled_time desc, t.id desc
  limit 51 offset greatest(p_offset,0);
$function$;
