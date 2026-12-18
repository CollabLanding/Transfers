create function transfers_private.inbound_dock_event(job public.transfers)
returns jsonb language sql stable set search_path='' as $fn$
 select jsonb_build_object(
  'event_type',case when building is not null and job.destination_dock_number is not null
    and job.order_status not in ('Cancelled','Delivered') then 'inbound_plan' else 'inbound_remove' end,
  'transfer_id',job.id,'building',building,'dock_number',job.destination_dock_number,
  'move_number',job.move_number,'driver',job.driver,'origin',job.origin,'destination',job.destination,
  'scheduled_date',job.scheduled_date,'transfer_status',
  case when job.order_status='On Site' and coalesce(job.driver_stops_delivered,0)<
    num_nonnulls(nullif(btrim(job.additional_stop),''),nullif(btrim(job.additional_stop_2),''),
      nullif(btrim(job.additional_stop_3),''),nullif(btrim(job.additional_stop_4),''))
    then 'Multi-stop in progress' else job.order_status end)
 from (select case lower(btrim(job.destination)) when 'sunnyvale 100' then 100
         when 'sunnyvale 200' then 200 when 'sunnyvale 300' then 300 end as building) site;
$fn$;

create function transfers_private.enqueue_inbound_dock_event() returns trigger
language plpgsql security definer set search_path='' as $fn$
declare previous_event jsonb; next_event jsonb;
begin
 if tg_op<>'INSERT' then previous_event:=transfers_private.inbound_dock_event(old); end if;
 if tg_op='DELETE' then
   next_event:=previous_event||'{"event_type":"inbound_remove"}'::jsonb;
 else
   next_event:=transfers_private.inbound_dock_event(new);
 end if;
 if next_event is distinct from previous_event and
    (next_event->>'event_type'='inbound_plan' or previous_event->>'event_type'='inbound_plan') then
   insert into transfers_private.yard_transfer_outbox(payload) values(next_event||jsonb_build_object('occurred',clock_timestamp()));
 end if;
 return null;
end
$fn$;
revoke all on function transfers_private.inbound_dock_event(public.transfers),
  transfers_private.enqueue_inbound_dock_event() from public,anon,authenticated;
create trigger enqueue_inbound_dock_event after insert or update or delete on public.transfers
 for each row execute function transfers_private.enqueue_inbound_dock_event();

insert into transfers_private.yard_transfer_outbox(payload)
select event||jsonb_build_object('occurred',clock_timestamp())
from public.transfers t cross join lateral (select transfers_private.inbound_dock_event(t) event) p
where t.scheduled_date >= (now() at time zone 'America/Chicago')::date and p.event->>'event_type'='inbound_plan';
