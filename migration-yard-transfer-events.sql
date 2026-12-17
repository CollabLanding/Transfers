create table transfers_private.yard_transfer_outbox (
 id bigint generated always as identity primary key,
 payload jsonb not null,
 queued_at timestamptz not null default now()
);
alter table transfers_private.yard_transfer_outbox enable row level security;
create table transfers_private.yard_transfer_delivery (
 singleton boolean primary key default true check(singleton),
 request_id bigint not null,
 event_ids bigint[] not null,
 sent_at timestamptz not null default now()
);
alter table transfers_private.yard_transfer_delivery enable row level security;

create function transfers_private.enqueue_yard_transfer() returns trigger
language plpgsql security definer set search_path='' as $fn$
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
 elsif job.order_status in ('Planned','Waiting','Loading','Loaded') then
   if tg_op='INSERT' or (job.origin,job.dock_number,job.destination,job.driver,job.scheduled_date,job.order_status)
      is distinct from (old.origin,old.dock_number,old.destination,old.driver,old.scheduled_date,old.order_status)
     then event_type:='plan'; end if;
 end if;
 if event_type is not null then
   insert into transfers_private.yard_transfer_outbox(payload) values (jsonb_build_object(
     'event_type',event_type,'transfer_id',job.id,'building',yard,'dock_number',job.dock_number,
     'move_number',job.move_number,'driver',job.driver,'destination',job.destination,
     'scheduled_date',job.scheduled_date,'occurred',clock_timestamp()));
 end if;
 return null;
end
$fn$;

create function transfers_private.deliver_yard_transfers() returns void
language plpgsql security definer set search_path='' as $fn$
declare
 delivery transfers_private.yard_transfer_delivery%rowtype;
 response_status int; events jsonb; event_ids bigint[]; request bigint; secret text; api_key text;
begin
 if not pg_try_advisory_xact_lock(67359821) then return; end if;
 select * into delivery from transfers_private.yard_transfer_delivery;
 if found then
   select status_code into response_status from net._http_response where id=delivery.request_id;
   if response_status between 200 and 299 then
     delete from transfers_private.yard_transfer_outbox where id=any(delivery.event_ids);
   elsif delivery.sent_at>now()-interval '30 seconds' then return;
   end if;
   delete from transfers_private.yard_transfer_delivery;
 end if;
 select jsonb_agg(payload||jsonb_build_object('event_id',id) order by id),array_agg(id) into events,event_ids
 from (select id,payload from transfers_private.yard_transfer_outbox order by id limit 50) batch;
 if event_ids is null then return; end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='transfer_trailer_bridge';
 select decrypted_secret into api_key from vault.decrypted_secrets where name='transfer_trailer_yard_api_key';
 if secret is null or api_key is null then raise exception 'Transfer trailer bridge credentials missing'; end if;
 select net.http_post(
  url:='https://wcbmyrtpmrwstbmkeqjt.supabase.co/rest/v1/rpc/receive_transfer_trailer_events',
  headers:=jsonb_build_object('Content-Type','application/json','apikey',api_key),
  body:=jsonb_build_object('p_events',events,'p_signature',
    encode(extensions.hmac(events::text,secret,'sha256'),'hex')),
  timeout_milliseconds:=8000) into request;
 insert into transfers_private.yard_transfer_delivery(request_id,event_ids) values(request,event_ids);
end
$fn$;
revoke all on function transfers_private.enqueue_yard_transfer(),transfers_private.deliver_yard_transfers() from public,anon,authenticated;

create trigger enqueue_yard_transfer after insert or update or delete on public.transfers
 for each row execute function transfers_private.enqueue_yard_transfer();

insert into transfers_private.yard_transfer_outbox(payload)
select jsonb_build_object('event_type','plan','transfer_id',t.id,'building',y.building,
  'dock_number',t.dock_number,'move_number',t.move_number,'driver',t.driver,'destination',t.destination,
  'scheduled_date',t.scheduled_date,'occurred',clock_timestamp())
from public.transfers t
join (values ('sunnyvale 100',100),('sunnyvale 200',200),('sunnyvale 300',300)) y(origin,building)
  on y.origin=lower(btrim(t.origin))
where t.scheduled_date >= (now() at time zone 'America/Chicago')::date
  and t.order_status in ('Planned','Waiting','Loading','Loaded') and t.dock_number is not null
  and lower(btrim(coalesce(nullif(btrim(t.additional_stop),''),t.destination,''))) !~ '^sunnyvale( |$)';

select cron.schedule('deliver-yard-transfers','5 seconds',
 $job$select transfers_private.deliver_yard_transfers();$job$);
