CREATE OR REPLACE FUNCTION transfers_private.inbound_dock_event(job transfers)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object(
  'event_type',case when building is not null and job.destination_dock_number is not null
    and job.order_status not in ('Cancelled','Delivered') then 'inbound_plan' else 'inbound_remove' end,
  'arrival_confirmed',building is not null and job.destination_dock_number is not null
    and (job.order_status='Delivered' or (job.order_status='On Site' and coalesce(job.driver_stops_delivered,0)>=stop_count)),
  'load_number',nullif(btrim(job.job_number),''),
  'transfer_id',job.id,'building',building,'dock_number',job.destination_dock_number,
  'move_number',job.move_number,'driver',job.driver,'origin',job.origin,'destination',job.destination,
  'scheduled_date',job.scheduled_date,'transfer_status',
  case when job.order_status='On Site' and coalesce(job.driver_stops_delivered,0)<stop_count
    then 'Multi-stop in progress' else job.order_status end)
 from (select case lower(btrim(job.destination)) when 'sunnyvale 100' then 100
         when 'sunnyvale 200' then 200 when 'sunnyvale 300' then 300 end as building,
         num_nonnulls(nullif(btrim(job.additional_stop),''),nullif(btrim(job.additional_stop_2),''),
           nullif(btrim(job.additional_stop_3),''),nullif(btrim(job.additional_stop_4),'')) as stop_count) site;
$function$;

CREATE OR REPLACE FUNCTION transfers_private.enqueue_inbound_dock_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare previous_event jsonb; next_event jsonb;
begin
 if tg_op<>'INSERT' then previous_event:=transfers_private.inbound_dock_event(old); end if;
 if tg_op='DELETE' then
   next_event:=previous_event||'{"event_type":"inbound_remove","arrival_confirmed":false}'::jsonb;
 else
   next_event:=transfers_private.inbound_dock_event(new);
 end if;
 if next_event is distinct from previous_event and
    (next_event->>'event_type'='inbound_plan' or previous_event->>'event_type'='inbound_plan'
      or next_event->>'arrival_confirmed'='true') then
   insert into transfers_private.yard_transfer_outbox(payload) values(next_event||jsonb_build_object('occurred',clock_timestamp()));
 end if;
 return null;
end
$function$;
