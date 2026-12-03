alter table public.transfers
  add column eta_leg_index smallint check (eta_leg_index between 0 and 4);

create or replace function transfers_private.capture_eta_departure() returns trigger
language plpgsql set search_path='' as $$
begin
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
end $$;

CREATE OR REPLACE FUNCTION public.claim_transfer_eta_jobs()
 RETURNS TABLE(id uuid, departed_at timestamp with time zone, origin text, destination text, vehicle_number text, destination_lat double precision, destination_lng double precision)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with picked as (
    select q.transfer_id,
      gps.vehicle,
      cardinality(route.points)>2 and q.due_at<=q.departed_at
        and nullif(btrim(a.address),'') is not null as first_leg_estimate,
      concat_ws(', ',a.address,nullif(btrim(a.city),''),nullif(btrim(a.state),'')) as origin_address,
      concat_ws(', ',b.address,nullif(btrim(b.city),''),nullif(btrim(b.state),'')) as destination_address,
      (gps.vehicle is not null or nullif(btrim(a.address),'') is not null)
        and nullif(btrim(b.address),'') is not null as eligible
    from transfers_private.departure_eta_queue q
    join public.transfers t on t.id=q.transfer_id and t.eta_departed_at=q.departed_at
    left join (values ('Mike Peterson','0051GPSMP'),('Tony Vargas','404195')) gps(driver,vehicle) on gps.driver=t.driver
    cross join lateral (
      select array_remove(array[t.origin,nullif(btrim(t.additional_stop),''),
        nullif(btrim(t.additional_stop_2),''),nullif(btrim(t.additional_stop_3),''),
        nullif(btrim(t.additional_stop_4),''),t.destination],null) as points
    ) route
    cross join lateral (
      select route.points[coalesce(t.eta_leg_index,0)+1] as origin_name,
             route.points[coalesce(t.eta_leg_index,0)+2] as destination_name
    ) leg
    left join public.transfer_locations a on a.name=case leg.origin_name when 'Building 100' then 'Sunnyvale 100' when 'Building 200' then 'Sunnyvale 200' else leg.origin_name end
    left join public.transfer_locations b on b.name=case leg.destination_name when 'Building 100' then 'Sunnyvale 100' when 'Building 200' then 'Sunnyvale 200' else leg.destination_name end
    where t.order_status='In Transit' and q.due_at<=now()
    order by q.due_at,q.transfer_id limit 20 for update of q skip locked
  ), claimed as (
    update transfers_private.departure_eta_queue q
    set due_at=case when p.vehicle is not null and p.eligible then date_trunc('minute',now())+interval '10 minutes' end
    from picked p where q.transfer_id=p.transfer_id
    returning q.transfer_id,q.departed_at,q.destination_lat,q.destination_lng,
      p.vehicle,p.first_leg_estimate,p.origin_address,p.destination_address,p.eligible
  )
  select transfer_id,departed_at,origin_address,destination_address,
    case when not first_leg_estimate then vehicle end,destination_lat,destination_lng
  from claimed where eligible and (vehicle is not null or departed_at>=now()-interval '5 minutes');
$function$;

CREATE OR REPLACE FUNCTION transfers_private.enforce_transfer_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null then return new;end if;
 if tg_op='UPDATE' then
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
end $function$;

CREATE OR REPLACE FUNCTION transfers_private.guard_manual_eta()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op='INSERT' then
    new.manual_eta := null;
  elsif new.order_status is distinct from 'In Transit' or
    (new.order_status,new.eta_leg_index,new.driver,new.origin,new.destination,new.additional_stop,new.additional_stop_2,new.additional_stop_3,new.additional_stop_4,new.scheduled_date)
    is distinct from
    (old.order_status,old.eta_leg_index,old.driver,old.origin,old.destination,old.additional_stop,old.additional_stop_2,old.additional_stop_3,old.additional_stop_4,old.scheduled_date) then
    new.manual_eta := null;
  elsif new.manual_eta is distinct from old.manual_eta and auth.uid() is not null
    and not transfers_private.has_permission('edit_load') then
    raise exception 'Editing a transfer ETA requires edit access' using errcode='42501';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION transfers_private.driver_dispatches()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  slot text;
  board_date date := (now() at time zone 'America/Chicago')::date;
begin
  select a.driver_slot into slot from transfers_private.user_access a
  where a.user_id=auth.uid() and a.role='Driver';
  if not found then raise exception 'Driver account required' using errcode='42501'; end if;
  return jsonb_build_object('driver',slot,'date',board_date,'jobs',(
    select coalesce(jsonb_agg(
      jsonb_build_object('id',id,'move_number',move_number,'time',scheduled_time,'status',order_status,
        'origin',origin,'origin_dock',dock_number,'stop1',additional_stop,'stop2',additional_stop_2,'stop_type',stop_type,'stop_type_2',stop_type_2,
        'stop3',additional_stop_3,'stop4',additional_stop_4,'stop_type_3',stop_type_3,'stop_type_4',stop_type_4,
        'destination',destination,'destination_dock',destination_dock_number,'pallets',pallet_count,
        'notes',job_number,'urgent',urgent,'stops_delivered',driver_stops_delivered,'revision',edit_revision,'eta_leg_index',eta_leg_index)
      order by scheduled_time,move_number,id),'[]')
    from public.transfers where driver=slot and scheduled_date=board_date
  ), 'status_boxes', (
    select coalesce(jsonb_agg(
      jsonb_build_object('start_minutes',start_minutes,'end_minutes',end_minutes,
        'title',case when status='Custom' then coalesce(nullif(btrim(custom_title),''),'Custom') else status end,
        'notes',notes)
      order by start_minutes,end_minutes,id),'[]')
    from public.transfer_slot_statuses where driver=slot and scheduled_date=board_date
  ));
end $function$;

CREATE OR REPLACE FUNCTION transfers_private.driver_deliver_stop(p_id uuid, p_stop smallint, p_expected_revision bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare slot text; job public.transfers%rowtype;
begin
  select driver_slot into slot from transfers_private.user_access
  where user_id=auth.uid() and role='Driver' for share;
  if slot is null then raise exception 'Driver column required' using errcode='42501'; end if;

  select * into job from public.transfers where id=p_id and driver=slot
    and scheduled_date=(now() at time zone 'America/Chicago')::date for update;
  if not found then raise exception 'This dispatch is no longer assigned to you today' using errcode='42501'; end if;
  if job.order_status not in ('Planned','Waiting','Loading','Loaded','In Transit','On Site') then
    raise exception 'This dispatch no longer accepts stop updates';
  end if;
  if p_stop is null or p_stop not between 1 and
      num_nonnulls(nullif(btrim(job.additional_stop),''),nullif(btrim(job.additional_stop_2),''),
                   nullif(btrim(job.additional_stop_3),''),nullif(btrim(job.additional_stop_4),'')) then
    raise exception 'Choose an intermediate stop on this dispatch';
  end if;
  if p_stop<=job.driver_stops_delivered then return; end if;
  if job.edit_revision is distinct from p_expected_revision then
    raise exception 'Dispatch changed this move. Review the latest details and try again.';
  end if;
  if p_stop<>job.driver_stops_delivered+1 then
    raise exception 'Complete the preceding stop first';
  end if;
  update public.transfers set driver_stops_delivered=p_stop,
    order_status=case when order_status='In Transit' then 'On Site' else order_status end,updated_at=now() where id=job.id;
end $function$;

create function transfers_private.depart_driver_leg(p_id uuid,p_completed smallint,p_expected_status text,p_expected_revision bigint)
returns void language plpgsql security definer set search_path='' as $$
declare slot text; job public.transfers%rowtype;
begin
  select driver_slot into slot from transfers_private.user_access
  where user_id=auth.uid() and role='Driver' for share;
  if slot is null then raise exception 'Driver column required' using errcode='42501'; end if;
  select * into job from public.transfers where id=p_id and driver=slot
    and scheduled_date=(now() at time zone 'America/Chicago')::date for update;
  if not found then raise exception 'This dispatch is no longer assigned to you today' using errcode='42501'; end if;
  if job.driver_stops_delivered is distinct from p_completed then
    raise exception 'The route progress changed. Review the latest stop before departing.';
  end if;
  if job.order_status='In Transit' and job.eta_leg_index=p_completed then return; end if;
  if job.order_status is distinct from p_expected_status or job.edit_revision is distinct from p_expected_revision then
    raise exception 'The dispatch changed. Review the latest stop before departing.';
  end if;
  if job.order_status not in ('Planned','Waiting','Loading','Loaded','In Transit')
     and not (job.order_status='On Site' and p_completed>0 and job.eta_leg_index is distinct from p_completed) then
    raise exception 'This dispatch cannot start the next leg yet.';
  end if;
  update public.transfers set order_status='In Transit',eta_leg_index=p_completed,updated_at=now() where id=job.id;
end $$;

create function public.depart_my_driver_leg(p_id uuid,p_completed smallint,p_expected_status text,p_expected_revision bigint)
returns void language sql security invoker set search_path='' as $$
  select transfers_private.depart_driver_leg(p_id,p_completed,p_expected_status,p_expected_revision);
$$;
revoke all on function transfers_private.depart_driver_leg(uuid,smallint,text,bigint),
  public.depart_my_driver_leg(uuid,smallint,text,bigint) from public,anon;
grant execute on function transfers_private.depart_driver_leg(uuid,smallint,text,bigint),
  public.depart_my_driver_leg(uuid,smallint,text,bigint) to authenticated;
