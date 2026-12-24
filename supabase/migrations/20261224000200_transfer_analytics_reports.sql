create function public.get_transfer_analytics(
 p_metric text,p_start date,p_end date,p_driver text default null,p_origin text default null,
 p_destination text default null,p_offset integer default 0
)
returns table (
 record_id text,started_at timestamptz,ended_at timestamptz,driver text,
 origin text,destination text,category text,detail text,username text,
 move_number bigint,scheduled_date date,measure double precision
)
language plpgsql stable security definer set search_path to ''
as $analytics$
declare
 first_at timestamptz := p_start::timestamp at time zone 'America/Chicago';
 last_at timestamptz := (p_end+1)::timestamp at time zone 'America/Chicago';
begin
 if auth.uid() is null or not public.is_latest_board_session()
   or not transfers_private.has_permission('summary_reports') then
  raise exception 'Analytics access required' using errcode='42501';
 end if;
 if p_start is null or p_end is null or p_end<p_start or p_end-p_start>365 then
  raise exception 'Choose a date range of up to 366 days';
 end if;
 if p_metric in ('status-changes','transit-time') and not transfers_private.has_any_permission(array['status_history','edit_status_history']) then
  raise exception 'Status history access required' using errcode='42501';
 end if;
 if p_metric in ('jobs','pallets','booked-hours') then
  return query
  select t.id::text,
   (t.scheduled_date+coalesce(t.scheduled_time,'00:00'::time)) at time zone 'America/Chicago',
   case when p_metric='booked-hours' then
    ((t.scheduled_date+coalesce(t.scheduled_time,'00:00'::time)) at time zone 'America/Chicago')
    +make_interval(mins=>greatest(0,coalesce(t.duration_minutes,0))) end,
   t.driver,t.origin,t.destination,t.order_status,t.job_number,t.created_by_name,t.move_number,t.scheduled_date,
   case p_metric when 'jobs' then 1::double precision when 'pallets' then coalesce(t.pallet_count,0)::double precision
    else greatest(0,coalesce(t.duration_minutes,0))/60.0::double precision end
  from public.transfers t
  where t.scheduled_date between p_start-(case when p_metric='booked-hours' then 1 else 0 end) and p_end
   and (p_metric<>'booked-hours' or
    ((t.scheduled_date+coalesce(t.scheduled_time,'00:00'::time)) at time zone 'America/Chicago')
      +make_interval(mins=>greatest(0,coalesce(t.duration_minutes,0)))>first_at)
   and (p_driver is null or lower(t.driver)=lower(p_driver))
   and (p_origin is null or lower(t.origin)=lower(p_origin))
   and (p_destination is null or lower(t.destination)=lower(p_destination))
  order by 2 desc,t.id offset greatest(p_offset,0) limit 500;

 elsif p_metric='slot-hours' then
  return query
  select s.id::text,
   (s.scheduled_date::timestamp+make_interval(mins=>s.start_minutes)) at time zone 'America/Chicago',
   (s.scheduled_date::timestamp+make_interval(mins=>s.end_minutes
    +case when s.end_minutes<s.start_minutes then 1440 else 0 end)) at time zone 'America/Chicago',
   s.driver,null::text,null::text,s.status,coalesce(nullif(s.custom_title,''),s.notes),
   split_part(u.email,'@',1),null::bigint,s.scheduled_date,null::double precision
  from public.transfer_slot_statuses s left join auth.users u on u.id=s.created_by
  where s.scheduled_date between p_start-1 and p_end
   and (s.scheduled_date::timestamp+make_interval(mins=>s.end_minutes
       +case when s.end_minutes<s.start_minutes then 1440 else 0 end)) at time zone 'America/Chicago'>first_at
   and (p_driver is null or lower(s.driver)=lower(p_driver))
  order by 2 desc,s.id offset greatest(p_offset,0) limit 500;

 elsif p_metric in ('status-changes','transit-time') then
  return query
  select h.id::text,h.created_at,null::timestamptz,coalesce(nullif(h.driver,''),t.driver),
   t.origin,t.destination,
   case when p_metric='transit-time' then 'Delivered' else btrim(split_part(h.details,'→',2)) end,
   h.details,h.actor_name,coalesce(h.move_number,t.move_number),t.scheduled_date,
   case when p_metric='transit-time' then extract(epoch from h.created_at-depart.at)::double precision/60 else 1::double precision end
  from public.transfer_activity h left join public.transfers t on t.id=h.transfer_id
  left join lateral (
   select a.created_at as at, btrim(split_part(a.details,'→',2)) as status
   from public.transfer_activity a
   where p_metric='transit-time' and a.transfer_id=h.transfer_id and a.action='Status changed'
    and (a.created_at,a.id)<(h.created_at,h.id)
    and btrim(split_part(a.details,'→',2)) in ('In Transit','Delivered','Cancelled')
   order by a.created_at desc,a.id desc limit 1
  ) depart on true
  where h.action='Status changed' and strpos(h.details,'→')>0 and h.created_at>=first_at and h.created_at<last_at
   and (p_metric='status-changes' or (btrim(split_part(h.details,'→',2))='Delivered' and depart.status='In Transit'))
   and (p_driver is null or lower(coalesce(nullif(h.driver,''),t.driver))=lower(p_driver))
   and (p_origin is null or lower(t.origin)=lower(p_origin))
   and (p_destination is null or lower(t.destination)=lower(p_destination))
  order by h.created_at desc,h.id desc offset greatest(p_offset,0) limit 500;
 else
  raise exception 'Unknown Analytics metric';
 end if;
end
$analytics$;
revoke all on function public.get_transfer_analytics(text,date,date,text,text,text,integer) from public,anon;
grant execute on function public.get_transfer_analytics(text,date,date,text,text,text,integer) to authenticated;
