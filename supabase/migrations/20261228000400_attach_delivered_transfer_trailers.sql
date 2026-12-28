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
  'trailer_number',nullif(upper(btrim(job.trailer_number)),''),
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
