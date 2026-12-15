create function public.save_driver_schedule_changes(p_changes jsonb)
returns setof public.driver_schedules
language plpgsql security invoker set search_path='' as $$
declare
  change record;
  saved public.driver_schedules;
begin
  if auth.uid() is null or not coalesce(transfers_private.has_permission('driver_schedules'),false) then
    raise exception 'Driver schedule editing access required' using errcode='42501';
  end if;

  for change in
    select * from jsonb_to_recordset(p_changes) as c(
      driver_name text,schedule_date date,start_time time,end_time time,
      expected_id uuid,expected_updated_at timestamptz,updated_by_name text
    )
    order by driver_name,schedule_date
  loop
    if change.expected_id is null then
      insert into public.driver_schedules(driver_name,schedule_date,start_time,end_time,updated_by,updated_by_name,updated_at)
      values(change.driver_name,change.schedule_date,change.start_time,change.end_time,auth.uid(),change.updated_by_name,clock_timestamp())
      on conflict (driver_name,schedule_date) do nothing
      returning * into saved;
    else
      update public.driver_schedules
      set start_time=change.start_time,end_time=change.end_time,
          updated_by=auth.uid(),updated_by_name=change.updated_by_name,updated_at=clock_timestamp()
      where id=change.expected_id and driver_name=change.driver_name and schedule_date=change.schedule_date
        and updated_at=change.expected_updated_at
      returning * into saved;
    end if;
    if not found then
      raise exception 'The schedule for % on % changed while you were editing. Copy your changes, then reload the week and try again.',
        change.driver_name,change.schedule_date using errcode='40001';
    end if;
    return next saved;
  end loop;
end $$;

revoke all on function public.save_driver_schedule_changes(jsonb) from public,anon;
grant execute on function public.save_driver_schedule_changes(jsonb) to authenticated;
