alter table public.transfer_drivers add column schedule_sort_order integer;

update public.transfer_drivers set schedule_sort_order=sort_order;

-- Keep the requested swap on Drivers and restore the original Transfers columns.
update public.transfer_drivers
set sort_order=case name when 'Tony Vargas' then 1 else 4 end
where name in ('Tony Vargas','Anthony Wanguku')
  and exists(select 1 from public.transfer_drivers where name='Tony Vargas' and sort_order=4)
  and exists(select 1 from public.transfer_drivers where name='Anthony Wanguku' and sort_order=1);

create function transfers_private.guard_schedule_sort_order() returns trigger
language plpgsql set search_path='' as $$
begin
  if auth.uid() is not null and not coalesce(transfers_private.has_permission('reorder_drivers'),false) then
    raise exception 'Driver ordering access required' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function transfers_private.guard_schedule_sort_order() from public,anon,authenticated;

create trigger guard_schedule_sort_order before update of schedule_sort_order on public.transfer_drivers
for each row when (old.schedule_sort_order is distinct from new.schedule_sort_order)
execute function transfers_private.guard_schedule_sort_order();

create function transfers_private.reorder_driver_schedule(p_source text,p_target text,p_after boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(transfers_private.has_permission('reorder_drivers'),false) then
    raise exception 'Driver ordering access required' using errcode='42501';
  end if;
  if p_source is null or p_target is null or p_after is null or
     p_source=p_target or 'Planning' in (p_source,p_target) then
    raise exception 'Choose two different driver rows.';
  end if;

  perform pg_advisory_xact_lock(70428121);
  if (select count(*) from public.transfer_drivers where name in (p_source,p_target) and is_active)<>2 then
    raise exception 'One of these drivers is no longer active. Refresh and try again.';
  end if;

  with ordered as (
    select name,row_number() over(order by schedule_sort_order nulls last,name) as position
    from public.transfer_drivers where name<>'Planning' and name<>p_source
  ), moved as (
    select name,position*2 as placement from ordered
    union all
    select p_source,position*2+case when p_after then 1 else -1 end from ordered where name=p_target
  ), ranked as (
    select name,row_number() over(order by placement)::integer as position from moved
  )
  update public.transfer_drivers d set schedule_sort_order=r.position from ranked r
  where d.name=r.name and d.schedule_sort_order is distinct from r.position;
end $$;

create function public.reorder_driver_schedule(p_source text,p_target text,p_after boolean)
returns void language sql security invoker set search_path='' as $$
  select transfers_private.reorder_driver_schedule(p_source,p_target,p_after)
$$;

revoke all on function transfers_private.reorder_driver_schedule(text,text,boolean),
  public.reorder_driver_schedule(text,text,boolean) from public,anon;
grant execute on function transfers_private.reorder_driver_schedule(text,text,boolean),
  public.reorder_driver_schedule(text,text,boolean) to authenticated;
