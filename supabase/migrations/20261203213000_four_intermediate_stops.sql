alter table public.transfers
  add column additional_stop_3 text,
  add column additional_stop_4 text,
  add column stop_type_3 text check (stop_type_3 is null or (stop_type_3 in ('Pickup','Drop') and nullif(btrim(additional_stop_3),'') is not null)),
  add column stop_type_4 text check (stop_type_4 is null or (stop_type_4 in ('Pickup','Drop') and nullif(btrim(additional_stop_4),'') is not null)),
  drop constraint transfers_driver_stops_delivered_check,
  add constraint transfers_driver_stops_delivered_check check (driver_stops_delivered between 0 and 4);

CREATE OR REPLACE FUNCTION transfers_private.build_vendor_transfer(p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_actor uuid:=auth.uid();v_name text;v_move bigint;
 v_date date;v_time time;v_duration integer;v_pallets integer;
 v_driver text;v_origin text;v_destination text;v_job text;v_status text;
begin
 if v_actor is null or not transfers_private.has_permission('create_load') then raise exception 'Build transfer access required' using errcode='42501';end if;
 if p_data is null or jsonb_typeof(p_data)<>'object' then raise exception 'Complete all fields';end if;
 v_date:=(p_data->>'scheduled_date')::date;
 v_time:=(p_data->>'scheduled_time')::time;
 v_duration:=(p_data->>'duration_minutes')::integer;
 v_pallets:=(p_data->>'pallet_count')::integer;
 v_driver:=trim(p_data->>'driver');v_origin:=trim(p_data->>'origin');v_destination:=trim(p_data->>'destination');
 v_job:=coalesce(trim(p_data->>'job_number'),'');v_status:=coalesce(nullif(p_data->>'order_status',''),'Planned');
 if v_date is null or v_time is null or v_driver is null or v_origin is null or v_destination is null then raise exception 'Complete all fields';end if;
 if v_time<'04:00'::time or v_time>'20:00'::time then raise exception 'Scheduled time must be between 4:00 AM and 8:00 PM';end if;
 if v_duration is null or v_duration<15 or v_duration>720 or v_duration%15<>0 then raise exception 'Choose a valid load duration';end if;
 if v_pallets is null or v_pallets<0 or v_pallets>999 then raise exception 'Choose a valid pallet count';end if;
 if lower(v_origin)=lower(v_destination) and nullif(trim(p_data->>'additional_stop'),'') is null and nullif(trim(p_data->>'additional_stop_2'),'') is null and nullif(trim(p_data->>'additional_stop_3'),'') is null and nullif(trim(p_data->>'additional_stop_4'),'') is null then raise exception 'Origination and destination must be different';end if;
 if not exists(select 1 from public.transfer_drivers where name=v_driver) then raise exception 'Choose an existing driver';end if;
 if not exists(select 1 from public.transfer_locations where name=v_origin) or not exists(select 1 from public.transfer_locations where name=v_destination) then raise exception 'Choose existing locations';end if;
 if exists(select 1 from (values(nullif(trim(p_data->>'additional_stop'),'')),(nullif(trim(p_data->>'additional_stop_2'),'')),(nullif(trim(p_data->>'additional_stop_3'),'')),(nullif(trim(p_data->>'additional_stop_4'),''))) stops(name) where name is not null and not exists(select 1 from public.transfer_locations l where l.name=stops.name)) then raise exception 'Choose existing additional stop locations';end if;
 if v_status not in ('Planned','Waiting','Loading','Loaded','In Transit','On Site','Delivered') then raise exception 'Choose a valid status';end if;
 select display_name into v_name from public.profiles where id=v_actor;
 insert into public.transfers(scheduled_date,scheduled_time,duration_minutes,driver,origin,destination,additional_stop,additional_stop_2,additional_stop_3,additional_stop_4,stop_type,stop_type_2,stop_type_3,stop_type_4,dock_number,destination_dock_number,pallet_count,packing_slip,job_number,order_status,urgent,pickup_by_date,pickup_by_time,deliver_by_date,deliver_by_time,created_by,created_by_name)
 values(v_date,v_time,v_duration,v_driver,v_origin,v_destination,nullif(trim(p_data->>'additional_stop'),''),nullif(trim(p_data->>'additional_stop_2'),''),nullif(trim(p_data->>'additional_stop_3'),''),nullif(trim(p_data->>'additional_stop_4'),''),nullif(p_data->>'stop_type',''),nullif(p_data->>'stop_type_2',''),nullif(p_data->>'stop_type_3',''),nullif(p_data->>'stop_type_4',''),nullif(p_data->>'dock_number','')::smallint,nullif(p_data->>'destination_dock_number','')::smallint,v_pallets,nullif(p_data->'packing_slip','null'::jsonb),v_job,v_status,coalesce((p_data->>'urgent')::boolean,false),nullif(p_data->>'pickup_by_date','')::date,nullif(p_data->>'pickup_by_time','')::time,nullif(p_data->>'deliver_by_date','')::date,nullif(p_data->>'deliver_by_time','')::time,v_actor,coalesce(nullif(v_name,''),'Vendor'))
 returning move_number into v_move;
 return jsonb_build_object('move_number',v_move,'scheduled_date',v_date);
end $function$;

CREATE OR REPLACE FUNCTION public.log_transfer_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_actor_id uuid;
  v_actor_name text;
  v_action text;
  v_details text;
  v_row public.transfers%rowtype;
begin
  v_actor_id := auth.uid();

  select display_name into v_actor_name
  from public.profiles
  where id = v_actor_id;

  if tg_op = 'DELETE' then
    v_row := old;
    v_action := 'Deleted';
    v_details := concat_ws(' → ',old.origin,nullif(old.additional_stop,''),nullif(old.additional_stop_2,''),nullif(old.additional_stop_3,''),nullif(old.additional_stop_4,''),old.destination);
  elsif tg_op = 'INSERT' then
    v_row := new;
    v_action := 'Created';
    v_details := concat_ws(' → ',new.origin,nullif(new.additional_stop,''),nullif(new.additional_stop_2,''),nullif(new.additional_stop_3,''),nullif(new.additional_stop_4,''),new.destination);
  else
    v_row := new;

    if old.order_status is distinct from new.order_status then
      v_action := 'Status changed';
      v_details := coalesce(old.order_status,'') || ' → ' || coalesce(new.order_status,'');
    elsif old.urgent is distinct from new.urgent then
      v_action := case when new.urgent then 'Marked urgent' else 'Urgency removed' end;
      v_details := concat_ws(' → ',new.origin,nullif(new.additional_stop,''),nullif(new.additional_stop_2,''),nullif(new.additional_stop_3,''),nullif(new.additional_stop_4,''),new.destination);
    elsif old.driver is distinct from new.driver
       or old.scheduled_date is distinct from new.scheduled_date
       or old.scheduled_time is distinct from new.scheduled_time then
      v_action := 'Rescheduled';
      v_details := coalesce(new.scheduled_date::text,'') || ' ' ||
                   coalesce(left(new.scheduled_time::text,5),'') ||
                   case when old.driver is distinct from new.driver
                        then ' · Driver: ' || coalesce(new.driver,'')
                        else '' end;
    elsif old.duration_minutes is distinct from new.duration_minutes
       or old.origin is distinct from new.origin
       or old.destination is distinct from new.destination
       or old.additional_stop is distinct from new.additional_stop
       or old.additional_stop_2 is distinct from new.additional_stop_2
       or old.additional_stop_3 is distinct from new.additional_stop_3
       or old.additional_stop_4 is distinct from new.additional_stop_4
       or old.pallet_count is distinct from new.pallet_count
       or old.job_number is distinct from new.job_number
       or old.pickup_by_date is distinct from new.pickup_by_date
       or old.pickup_by_time is distinct from new.pickup_by_time
       or old.deliver_by_date is distinct from new.deliver_by_date
       or old.deliver_by_time is distinct from new.deliver_by_time
       then
      v_action := 'Updated';
      v_details := concat_ws(' → ',new.origin,nullif(new.additional_stop,''),nullif(new.additional_stop_2,''),nullif(new.additional_stop_3,''),nullif(new.additional_stop_4,''),new.destination);
    else
      return new;
    end if;
  end if;

  v_actor_name := coalesce(
    nullif(v_actor_name,''),
    nullif(v_row.created_by_name,''),
    'User'
  );

  insert into public.transfer_activity(
    transfer_id, action, actor_id, actor_name,
    move_number, job_number, driver, details
  )
  values(
    v_row.id, v_action, v_actor_id, v_actor_name,
    v_row.move_number, v_row.job_number, v_row.driver, v_details
  );

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION transfers_private.guard_manual_eta()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op='INSERT' then
    new.manual_eta := null;
  elsif new.order_status is distinct from 'In Transit' or
    (new.order_status,new.driver,new.origin,new.destination,new.additional_stop,new.additional_stop_2,new.additional_stop_3,new.additional_stop_4,new.scheduled_date)
    is distinct from
    (old.order_status,old.driver,old.origin,old.destination,old.additional_stop,old.additional_stop_2,old.additional_stop_3,old.additional_stop_4,old.scheduled_date) then
    new.manual_eta := null;
  elsif new.manual_eta is distinct from old.manual_eta and auth.uid() is not null
    and not transfers_private.has_permission('edit_load') then
    raise exception 'Editing a transfer ETA requires edit access' using errcode='42501';
  end if;
  return new;
end $function$;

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
      and (to_jsonb(new)-'order_status'-'updated_at'-'driver_stops_delivered') = (to_jsonb(old)-'order_status'-'updated_at'-'driver_stops_delivered')
   then return new; end if;
 if new.id is distinct from old.id or new.created_by is distinct from old.created_by or new.created_by_name is distinct from old.created_by_name or new.move_number is distinct from old.move_number or new.created_at is distinct from old.created_at then raise exception 'Load identity and creator cannot be changed' using errcode='42501';end if;
 if (new.scheduled_date,new.scheduled_time,new.driver) is distinct from (old.scheduled_date,old.scheduled_time,old.driver) and not (transfers_private.has_any_permission(array['edit_load','move_load','summary_edit']) or (transfers_private.has_permission('resize_load') and new.scheduled_date=old.scheduled_date and new.driver=old.driver and new.duration_minutes is distinct from old.duration_minutes)) then raise exception 'Moving loads is not permitted' using errcode='42501';end if;
 if new.duration_minutes is distinct from old.duration_minutes and not transfers_private.has_any_permission(array['edit_load','resize_load','summary_edit']) then raise exception 'Resizing loads is not permitted' using errcode='42501';end if;
 if (new.origin,new.destination,new.additional_stop,new.additional_stop_2,new.additional_stop_3,new.additional_stop_4,new.stop_type,new.stop_type_2,new.stop_type_3,new.stop_type_4,new.driver_stops_delivered,new.dock_number,new.destination_dock_number,new.pallet_count,new.packing_slip,new.job_number,new.order_status) is distinct from (old.origin,old.destination,old.additional_stop,old.additional_stop_2,old.additional_stop_3,old.additional_stop_4,old.stop_type,old.stop_type_2,old.stop_type_3,old.stop_type_4,old.driver_stops_delivered,old.dock_number,old.destination_dock_number,old.pallet_count,old.packing_slip,old.job_number,old.order_status) and not transfers_private.has_any_permission(array['edit_load','summary_edit']) then raise exception 'Editing loads is not permitted' using errcode='42501';end if;
 if new.linked_next_id is distinct from old.linked_next_id and not transfers_private.has_permission('link_boxes') then raise exception 'Linking loads is not permitted' using errcode='42501';end if;
 if (new.urgent,new.pickup_by_date,new.pickup_by_time,new.deliver_by_date,new.deliver_by_time) is distinct from (old.urgent,old.pickup_by_date,old.pickup_by_time,old.deliver_by_date,old.deliver_by_time) and not transfers_private.has_permission('load_deadlines') then raise exception 'Urgency and deadline editing is not permitted' using errcode='42501';end if;
 else
 if not transfers_private.has_any_permission(array['create_load','duplicate_load','duplicate_day','restore_records']) then raise exception 'Creating loads is not permitted' using errcode='42501';end if;
 if (new.urgent or new.pickup_by_date is not null or new.pickup_by_time is not null or new.deliver_by_date is not null or new.deliver_by_time is not null) and not transfers_private.has_any_permission(array['load_deadlines','duplicate_load','duplicate_day','restore_records']) then raise exception 'Urgency and deadline access required' using errcode='42501';end if;
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.overwrite_transfer_day(p_source date, p_destination date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare source_rows jsonb; row_data public.transfers; copied integer:=0; removed integer:=0; creator text;
begin
 if auth.uid() is null or not transfers_private.has_permission('duplicate_day') or not transfers_private.has_permission('delete_load') then raise exception 'Duplicate Day and Delete Load permissions are required to overwrite a day.' using errcode='42501';end if;
 if p_source is null or p_destination is null or p_source=p_destination then raise exception 'Choose a different destination day.';end if;
 if p_source not between date '2020-01-01' and date '2100-12-31' or p_destination not between date '2020-01-01' and date '2100-12-31' then raise exception 'Choose a valid date.';end if;
 perform pg_advisory_xact_lock(7021,least(p_source,p_destination)-date '2000-01-01');
 perform pg_advisory_xact_lock(7021,greatest(p_source,p_destination)-date '2000-01-01');
 select jsonb_agg(to_jsonb(t) order by t.scheduled_time,t.move_number) into source_rows from (select * from public.transfers where scheduled_date=p_source for share) t;
 if coalesce(jsonb_array_length(source_rows),0)=0 then raise exception 'There are no transfers on the source day to duplicate.';end if;
 select coalesce(nullif(display_name,''),nullif(split_part(auth.jwt()->>'email','@',1),''),'User') into creator from public.profiles where id=auth.uid();
 creator:=coalesce(creator,'User');
 perform id from public.transfers where scheduled_date=p_destination order by id for update;
 delete from public.transfers where scheduled_date=p_destination;
 get diagnostics removed=row_count;
 if exists(select 1 from public.transfers where scheduled_date=p_destination) then raise exception 'Not all destination jobs could be replaced.';end if;
 for row_data in select * from jsonb_populate_recordset(null::public.transfers,source_rows) loop
  insert into public.transfers(scheduled_date,scheduled_time,duration_minutes,driver,origin,destination,additional_stop,additional_stop_2,additional_stop_3,additional_stop_4,stop_type,stop_type_2,stop_type_3,stop_type_4,dock_number,destination_dock_number,pallet_count,packing_slip,job_number,order_status,urgent,pickup_by_date,pickup_by_time,deliver_by_date,deliver_by_time,created_by,created_by_name)
  values(p_destination,row_data.scheduled_time,row_data.duration_minutes,row_data.driver,row_data.origin,row_data.destination,row_data.additional_stop,row_data.additional_stop_2,row_data.additional_stop_3,row_data.additional_stop_4,row_data.stop_type,row_data.stop_type_2,row_data.stop_type_3,row_data.stop_type_4,row_data.dock_number,row_data.destination_dock_number,row_data.pallet_count,row_data.packing_slip,row_data.job_number,'Planned',row_data.urgent,row_data.pickup_by_date+(p_destination-p_source),row_data.pickup_by_time,row_data.deliver_by_date+(p_destination-p_source),row_data.deliver_by_time,auth.uid(),creator);
  copied:=copied+1;
 end loop;
 return jsonb_build_object('copied',copied,'removed',removed);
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
        'notes',job_number,'urgent',urgent,'stops_delivered',driver_stops_delivered,'revision',edit_revision)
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
  update public.transfers set driver_stops_delivered=p_stop,updated_at=now() where id=job.id;
end $function$;

CREATE OR REPLACE FUNCTION transfers_private.driver_update_dispatch(p_id uuid, p_status text, p_expected_status text, p_message text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  slot text;
  job public.transfers%rowtype;
  sent public.transfer_chat_messages%rowtype;
  stages constant text[] := array['Planned','Waiting','Loading','Loaded','In Transit','On Site','Delivered'];
begin
  -- Hold the account assignment through the write, then lock the load before using its assignment or status.
  select a.driver_slot into slot from transfers_private.user_access a
  where a.user_id=auth.uid() and a.role='Driver' for share;
  if slot is null then raise exception 'Driver column required' using errcode='42501'; end if;

  select * into job from public.transfers where id=p_id and driver=slot
    and scheduled_date=(now() at time zone 'America/Chicago')::date for update;
  if not found then raise exception 'This dispatch is no longer assigned to you today' using errcode='42501'; end if;

  if p_message is not null then
    if p_status is not null or char_length(btrim(p_message)) not between 1 and 400 then
      raise exception 'Enter a message between 1 and 400 characters';
    end if;
    insert into public.transfer_chat_messages(user_id,user_name,message)
    values(auth.uid(),slot,'Move #'||coalesce(job.move_number::text,'—')||' · '||btrim(p_message)) returning * into sent;
    insert into transfers_private.driver_dispatch_messages(id,user_id,message,created_at)
    values(sent.id,sent.user_id,sent.message,sent.created_at);
    return;
  end if;

  if p_status not in ('Waiting','Loading','Loaded','In Transit','On Site','Delivered') or p_status is null then
    raise exception 'Choose a driver status';
  end if;
  if job.order_status=p_status then return; end if;
  if job.order_status is distinct from p_expected_status then
    raise exception 'Dispatch changed the status. Review the latest status and try again.';
  end if;
  if array_position(stages,job.order_status) is null
      or array_position(stages,p_status)<=array_position(stages,job.order_status) then
    raise exception 'Ask dispatch to correct the current status';
  end if;

  if p_status='Delivered' and job.driver_stops_delivered <
      num_nonnulls(nullif(btrim(job.additional_stop),''),nullif(btrim(job.additional_stop_2),''),
                   nullif(btrim(job.additional_stop_3),''),nullif(btrim(job.additional_stop_4),'')) then
    raise exception 'Complete all intermediate stops first';
  end if;

  update public.transfers set order_status=p_status,updated_at=now() where id=job.id;
end $function$;

CREATE OR REPLACE FUNCTION transfers_private.validate_packing_slip()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare line jsonb;part jsonb;n integer;total integer:=0; field record;
begin
 if new.packing_slip is null then return new;end if;
 if jsonb_typeof(new.packing_slip)<>'array' or jsonb_array_length(new.packing_slip) not between 1 and 100 then raise exception 'Invalid packing slip lines';end if;
 for line in select value from jsonb_array_elements(new.packing_slip) loop
  if coalesce(line->>'pallets','') !~ '^[0-9]{1,3}$' then raise exception 'Invalid pallet count on packing slip';end if;
  if line ? 'stop' and coalesce(line->>'stop','') !~ '^[0-4]$' then raise exception 'Invalid packing slip stop';end if;
  n:=(line->>'pallets')::int;
  if jsonb_typeof(line->'parts') is distinct from 'array' or jsonb_array_length(line->'parts')>30 or length(coalesce(line->>'notes',''))>500 then raise exception 'Invalid packing slip line';end if;
  if n=0 then
   if jsonb_array_length(line->'parts')<>0 or jsonb_typeof(line->'bol') is distinct from 'object' then raise exception 'A zero pallet entry must contain only BOL fields';end if;
  elsif jsonb_array_length(line->'parts')=0 then raise exception 'Enter a part number for each pallet line';end if;
  if line ? 'bol' then
   if jsonb_typeof(line->'bol') is distinct from 'object' then raise exception 'Invalid BOL fields';end if;
   if (select count(*) from jsonb_object_keys(line->'bol'))>60 then raise exception 'Too many BOL fields';end if;
   for field in select key,value from jsonb_each(line->'bol') loop
    if field.key !~ '^f[0-9]{1,2}$' or jsonb_typeof(field.value) not in ('string','boolean') or length(field.value#>>'{}')>2000 then raise exception 'Invalid BOL field';end if;
   end loop;
  end if;
  for part in select value from jsonb_array_elements(line->'parts') loop
   if length(trim(coalesce(part->>'number',''))) not between 1 and 120 or (part->>'pieces' is not null and part->>'pieces' !~ '^[1-9][0-9]{0,5}(-[1-9][0-9]{0,5})?$') then raise exception 'Invalid packing slip part';end if;
   if position('-' in coalesce(part->>'pieces',''))>0 and split_part(part->>'pieces','-',1)::integer>split_part(part->>'pieces','-',2)::integer then raise exception 'Pieces range must run from lower to higher';end if;
   if part ? 'description' and (jsonb_typeof(part->'description') is distinct from 'string' or length(part->>'description')>2000) then raise exception 'BOL descriptions must be under 2000 characters';end if;
   if length(coalesce(part->>'un',''))>80 or length(coalesce(part->>'weight',''))>80 or length(coalesce(part->>'rate',''))>80 or (part ? 'hm' and jsonb_typeof(part->'hm') is distinct from 'boolean') then raise exception 'Invalid freight details';end if;
  end loop;
  total:=total+n;
 end loop;
 if total>999 or total is distinct from new.pallet_count then raise exception 'Pallet total must match the packing slip';end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION transfers_private.reset_driver_stop_progress()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if (new.origin,new.additional_stop,new.additional_stop_2,new.additional_stop_3,new.additional_stop_4,new.stop_type,new.stop_type_2,new.stop_type_3,new.stop_type_4,new.destination)
      is distinct from (old.origin,old.additional_stop,old.additional_stop_2,old.additional_stop_3,old.additional_stop_4,old.stop_type,old.stop_type_2,old.stop_type_3,old.stop_type_4,old.destination) then
    new.driver_stops_delivered:=0;
  end if;
  return new;
end $function$;

create or replace trigger reset_driver_stop_progress
before update of origin,additional_stop,additional_stop_2,additional_stop_3,additional_stop_4,
  stop_type,stop_type_2,stop_type_3,stop_type_4,destination
on public.transfers for each row execute function transfers_private.reset_driver_stop_progress();

CREATE OR REPLACE FUNCTION visitor_private.read_visitor_board(p_token text, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if p_token is null or length(p_token)<>64 or not exists(select 1 from visitor_private.board_visitor_links where active and token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')) then raise exception 'This visitor link is invalid or has been disabled.' using errcode='42501';end if;
 if p_date is null or p_date not between date '2020-01-01' and date '2100-12-31' then raise exception 'Choose a valid date';end if;
 return jsonb_build_object(
 'date',p_date,
 'inactive_drivers',(select coalesce(jsonb_agg(name),'[]') from public.transfer_drivers where exists(select 1 from jsonb_array_elements(inactive_periods) p where p_date>=(p->>'from')::date and (p->>'to' is null or p_date<(p->>'to')::date))),
 'drivers',(select coalesce(jsonb_agg(name order by sort_order nulls last,name),'[]') from public.transfer_drivers),
 'transfers',(select coalesce(jsonb_agg(to_jsonb(t) order by scheduled_time,move_number),'[]') from (
 select id,scheduled_date,scheduled_time,duration_minutes,driver,origin,destination,additional_stop,additional_stop_2,additional_stop_3,additional_stop_4,pallet_count,job_number,order_status,move_number,urgent,dock_number,pickup_by_date,pickup_by_time,deliver_by_date,deliver_by_time from public.transfers where scheduled_date=p_date)t),
 'schedules',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from(select driver_name,schedule_date,start_time,end_time from public.driver_schedules where schedule_date between p_date-1 and p_date)s),
 'statuses',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from(select id,scheduled_date,driver,start_minutes,end_minutes,status,custom_title,notes from public.transfer_slot_statuses where scheduled_date=p_date)s)
 );
end $function$;
