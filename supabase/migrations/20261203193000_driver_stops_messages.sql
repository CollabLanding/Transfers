alter table public.transfers add column driver_stops_delivered smallint not null default 0
  check (driver_stops_delivered between 0 and 2);

create function transfers_private.reset_driver_stop_progress() returns trigger
language plpgsql set search_path='' as $$
begin
  if (new.origin,new.additional_stop,new.additional_stop_2,new.destination)
      is distinct from (old.origin,old.additional_stop,old.additional_stop_2,old.destination) then
    new.driver_stops_delivered:=0;
  end if;
  return new;
end $$;
revoke all on function transfers_private.reset_driver_stop_progress() from public,anon,authenticated;
create trigger reset_driver_stop_progress before update of origin,additional_stop,additional_stop_2,destination
on public.transfers for each row execute function transfers_private.reset_driver_stop_progress();

create table transfers_private.driver_dispatch_messages (
  id bigint primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  message text not null,
  created_at timestamptz not null
);
alter table transfers_private.driver_dispatch_messages enable row level security;
revoke all on transfers_private.driver_dispatch_messages from public,anon,authenticated;
create index driver_dispatch_messages_user_recent on transfers_private.driver_dispatch_messages(user_id,id desc);

insert into transfers_private.driver_dispatch_messages(id,user_id,message,created_at)
select m.id,m.user_id,m.message,m.created_at from public.transfer_chat_messages m
join transfers_private.user_access a on a.user_id=m.user_id and a.role='Driver'
where m.message ~ '^Move #(—|[0-9]+) · ';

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
        'origin',origin,'origin_dock',dock_number,'stop1',additional_stop,'stop2',additional_stop_2,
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
      ((nullif(btrim(job.additional_stop),'') is not null)::integer+(nullif(btrim(job.additional_stop_2),'') is not null)::integer) then
    raise exception 'Mark all intermediate stops delivered first';
  end if;

  update public.transfers set order_status=p_status,updated_at=now() where id=job.id;
end $function$;

create function transfers_private.driver_deliver_stop(p_id uuid,p_stop smallint,p_expected_revision bigint)
returns void language plpgsql security definer set search_path='' as $$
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
      ((nullif(btrim(job.additional_stop),'') is not null)::integer+(nullif(btrim(job.additional_stop_2),'') is not null)::integer) then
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
end $$;

create function public.deliver_my_driver_stop(p_id uuid,p_stop smallint,p_expected_revision bigint)
returns void language sql security invoker set search_path='' as $$
  select transfers_private.driver_deliver_stop(p_id,p_stop,p_expected_revision);
$$;

create function transfers_private.driver_message_history(p_before bigint,p_move_number bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from transfers_private.user_access where user_id=auth.uid() and role='Driver') then
    raise exception 'Driver account required' using errcode='42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id',m.id::text,'message',m.message,'created_at',m.created_at)
      order by m.id desc),'[]'::jsonb)
    from (
      select id,message,created_at from transfers_private.driver_dispatch_messages
      where user_id=auth.uid() and (p_before is null or id<p_before)
        and (p_move_number is null or starts_with(message,'Move #'||p_move_number::text||' · '))
      order by id desc limit 51
    ) m
  );
end $$;

create function public.get_my_driver_messages(p_before bigint default null,p_move_number bigint default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select transfers_private.driver_message_history(p_before,p_move_number);
$$;

revoke all on function transfers_private.driver_deliver_stop(uuid,smallint,bigint),
  public.deliver_my_driver_stop(uuid,smallint,bigint),transfers_private.driver_message_history(bigint,bigint),
  public.get_my_driver_messages(bigint,bigint) from public,anon;
grant execute on function transfers_private.driver_deliver_stop(uuid,smallint,bigint),
  public.deliver_my_driver_stop(uuid,smallint,bigint),transfers_private.driver_message_history(bigint,bigint),
  public.get_my_driver_messages(bigint,bigint) to authenticated;
