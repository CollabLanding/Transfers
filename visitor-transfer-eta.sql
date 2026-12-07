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
 select id,scheduled_date,scheduled_time,duration_minutes,driver,origin,destination,additional_stop,additional_stop_2,additional_stop_3,additional_stop_4,pallet_count,job_number,order_status,move_number,urgent,dock_number,pickup_by_date,pickup_by_time,deliver_by_date,deliver_by_time,
 case when order_status='In Transit' then departure_eta end as departure_eta
 from public.transfers where scheduled_date=p_date)t),
 'schedules',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from(select driver_name,schedule_date,start_time,end_time from public.driver_schedules where schedule_date between p_date-1 and p_date)s),
 'statuses',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from(select id,scheduled_date,driver,start_minutes,end_minutes,status,custom_title,notes from public.transfer_slot_statuses where scheduled_date=p_date)s)
 );
end $function$
;
