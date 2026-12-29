lock table public.transfers in share row exclusive mode;

CREATE OR REPLACE FUNCTION transfers_private.enqueue_yard_transfer()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 job public.transfers%rowtype;
 yard int; old_yard int; event_type text;
begin
 if tg_op='DELETE' then job:=old; else job:=new; end if;
 yard:=case lower(btrim(job.origin)) when 'sunnyvale 100' then 100 when 'sunnyvale 200' then 200
   when 'sunnyvale 300' then 300 end;
 if lower(btrim(coalesce(nullif(btrim(job.additional_stop),''),job.destination,''))) ~ '^sunnyvale( |$)' then
   yard:=null;
 end if;
 if tg_op='UPDATE' then
   old_yard:=case lower(btrim(old.origin)) when 'sunnyvale 100' then 100 when 'sunnyvale 200' then 200
     when 'sunnyvale 300' then 300 end;
 end if;
 if tg_op='DELETE' then
   if yard is not null and job.dock_number is not null then event_type:='remove'; end if;
 elsif yard is null or job.dock_number is null then
   if old_yard is not null and old.dock_number is not null then event_type:='remove'; end if;
 elsif job.order_status='Cancelled' then
   if tg_op='UPDATE' and old.order_status is distinct from job.order_status then event_type:='cancel'; end if;
 elsif job.order_status='In Transit' then
   if tg_op='UPDATE' and old.order_status is distinct from job.order_status
     and coalesce(job.driver_stops_delivered,0)=0 then event_type:='depart'; end if;
 elsif job.order_status='Delivered' or (job.order_status='On Site' and
    coalesce(job.driver_stops_delivered,0)>=num_nonnulls(nullif(btrim(job.additional_stop),''),
      nullif(btrim(job.additional_stop_2),''),nullif(btrim(job.additional_stop_3),''),nullif(btrim(job.additional_stop_4),''))) then
   if tg_op='UPDATE' and old.order_status is distinct from job.order_status then event_type:='arrive'; end if;
 elsif job.order_status in ('Planned','Waiting','Loading','Loaded','Job Pushed') then
   if tg_op='INSERT' or (job.origin,job.dock_number,job.destination,job.driver,job.scheduled_date,job.order_status)
      is distinct from (old.origin,old.dock_number,old.destination,old.driver,old.scheduled_date,old.order_status)
     then event_type:='plan'; end if;
 end if;
 if event_type is not null then
   insert into transfers_private.yard_transfer_outbox(payload) values (jsonb_build_object(
     'event_type',event_type,'transfer_id',job.id,'building',yard,'dock_number',job.dock_number,
     'move_number',job.move_number,'driver',job.driver,'destination',job.destination,
     'scheduled_date',job.scheduled_date,'transfer_status',job.order_status,'occurred',clock_timestamp()));
 end if;
 return null;
end
$function$;

-- Populate current yard markers without rebuilding the dock attachment snapshot.
insert into transfers_private.yard_transfer_outbox(payload)
select jsonb_build_object('event_type','outbound_status','transfer_id',t.id,'transfer_status',t.order_status,'occurred',clock_timestamp())
from public.transfers t
where t.scheduled_date >= (now() at time zone 'America/Chicago')::date
 and t.dock_number is not null and lower(btrim(t.origin)) in ('sunnyvale 100','sunnyvale 200','sunnyvale 300');

create function transfers_private.enqueue_driver_active_load(p_driver text,p_date date)
returns void language sql security definer set search_path to ''
as $active$
 insert into transfers_private.yard_transfer_outbox(payload)
 select jsonb_build_object('event_type','driver_active_load','driver',p_driver,'scheduled_date',p_date,
   'transfer_id',(
     select t.id from public.transfers t
     where lower(btrim(t.driver))=p_driver and t.scheduled_date=p_date
       and t.order_status in ('Waiting','Loading','Loaded','In Transit','On Site')
     order by case
       when t.order_status in ('In Transit','On Site') then 0
       when t.order_status in ('Loading','Loaded') then 1
       else 2 end,
       t.scheduled_time nulls last,t.move_number nulls last,t.id
     limit 1
   ),'occurred',clock_timestamp())
 where p_date is not null and coalesce(p_driver,'') not in ('','planning');
$active$;
revoke all on function transfers_private.enqueue_driver_active_load(text,date) from public,anon,authenticated;

create function transfers_private.refresh_driver_active_load()
returns trigger language plpgsql security definer set search_path to ''
as $active$
declare old_driver text; new_driver text; old_date date; new_date date;
begin
 if tg_op='UPDATE' and (old.driver,old.scheduled_date,old.scheduled_time,old.order_status)
   is not distinct from (new.driver,new.scheduled_date,new.scheduled_time,new.order_status) then return null;end if;
 if tg_op<>'INSERT' then old_driver:=lower(btrim(old.driver));old_date:=old.scheduled_date;end if;
 if tg_op<>'DELETE' then new_driver:=lower(btrim(new.driver));new_date:=new.scheduled_date;end if;
 perform pg_advisory_xact_lock(67359822);
 if (old_driver,old_date) is distinct from (new_driver,new_date) then
  perform transfers_private.enqueue_driver_active_load(old_driver,old_date);
 end if;
 perform transfers_private.enqueue_driver_active_load(new_driver,new_date);
 return null;
end
$active$;
revoke all on function transfers_private.refresh_driver_active_load() from public,anon,authenticated;
create trigger refresh_driver_active_load
after insert or update or delete on public.transfers
for each row execute function transfers_private.refresh_driver_active_load();

select transfers_private.enqueue_driver_active_load(d.driver,d.scheduled_date)
from (
 select distinct lower(btrim(t.driver)) as driver,t.scheduled_date
 from public.transfers t
 where t.scheduled_date >= (now() at time zone 'America/Chicago')::date
) d;
