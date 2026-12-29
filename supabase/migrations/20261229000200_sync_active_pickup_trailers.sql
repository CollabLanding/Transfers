create function transfers_private.yard_current_driver_load(p_driver text,p_date date)
returns uuid language sql stable set search_path to ''
as $driver$
 select t.id from public.transfers t
     where lower(btrim(t.driver))=p_driver and t.scheduled_date=p_date
       and t.order_status in ('Waiting','Loading','Loaded','In Transit','On Site')
     order by case
       when t.order_status in ('In Transit','On Site') then 0
       when t.order_status in ('Loading','Loaded') then 1
       else 2 end,
       t.scheduled_time nulls last,t.move_number nulls last,t.id
     limit 1;
$driver$;
revoke all on function transfers_private.yard_current_driver_load(text,date) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION transfers_private.enqueue_driver_active_load(p_driver text, p_date date)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 insert into transfers_private.yard_transfer_outbox(payload)
 select jsonb_build_object('event_type','driver_active_load','driver',p_driver,'scheduled_date',p_date,
   'transfer_id',transfers_private.yard_current_driver_load(p_driver,p_date),'occurred',clock_timestamp())
 where p_date is not null and coalesce(p_driver,'') not in ('','planning');
$function$;

create table transfers_private.yard_pickup_trailer_sync (
 singleton boolean primary key default true check (singleton),
 observed_at timestamptz not null
);
create table transfers_private.yard_pickup_auto_trailers (
 transfer_id uuid primary key references public.transfers(id) on delete cascade,
 trailer_number text not null
);
alter table transfers_private.yard_pickup_trailer_sync enable row level security;
alter table transfers_private.yard_pickup_auto_trailers enable row level security;
revoke all on transfers_private.yard_pickup_trailer_sync,transfers_private.yard_pickup_auto_trailers from public,anon,authenticated;

create function public.receive_yard_pickup_trailers(p_snapshot jsonb,p_signature text)
returns integer language plpgsql security definer set search_path to ''
as $sync$
declare secret text; observed timestamptz; candidate record; job public.transfers%rowtype; auto_trailer text;
 board_date date:=(now() at time zone 'America/Chicago')::date; changed integer:=0; trailer text;
begin
 select decrypted_secret into secret from vault.decrypted_secrets where name='transfer_trailer_bridge';
 if secret is null or p_signature is distinct from pg_catalog.encode(extensions.hmac(p_snapshot::text,secret,'sha256'),'hex') then
  raise exception 'Invalid yard sync signature' using errcode='42501';
 end if;
 if p_snapshot->>'kind' is distinct from 'yard_pickup_trailers'
  or jsonb_typeof(p_snapshot->'docks') is distinct from 'array' or jsonb_array_length(p_snapshot->'docks')>200 then
  raise exception 'Invalid yard trailer snapshot';
 end if;
 observed:=(p_snapshot->>'observed_at')::timestamptz;
 if observed is null or observed>now()+interval '30 seconds' or observed<now()-interval '2 minutes' then return 0;end if;
 perform pg_advisory_xact_lock(67359823);
 insert into transfers_private.yard_pickup_trailer_sync as sync(singleton,observed_at) values(true,observed)
 on conflict(singleton) do update set observed_at=excluded.observed_at where excluded.observed_at>sync.observed_at;
 if not found then return 0;end if;

 for candidate in
  select transfers_private.yard_current_driver_load(drivers.driver,board_date) as id
  from (select distinct lower(btrim(t.driver)) driver from public.transfers t
    where t.scheduled_date=board_date and t.order_status in ('Waiting','Loading','Loaded')
     and coalesce(lower(btrim(t.driver)),'') not in ('','planning')) drivers
  order by 1
 loop
  if candidate.id is null then continue;end if;
  select * into job from public.transfers where id=candidate.id for update;
  if not found or job.scheduled_date<>board_date or job.order_status not in ('Waiting','Loading','Loaded')
    or coalesce(job.driver_stops_delivered,0)<>0 or job.dock_number is null
    or transfers_private.yard_current_driver_load(lower(btrim(job.driver)),board_date) is distinct from job.id then continue;end if;

  select nullif(upper(btrim(d.trailer_number)),'') into trailer
  from jsonb_to_recordset(p_snapshot->'docks') as d(building integer,dock_number integer,trailer_number text)
  where d.dock_number=job.dock_number and d.building=case lower(btrim(job.origin))
   when 'sunnyvale 100' then 100 when 'sunnyvale 200' then 200 when 'sunnyvale 300' then 300 end
  limit 1;
  if trailer is null or trailer !~ '^[A-Z0-9-]{1,30}$' or job.trailer_number is not distinct from trailer then continue;end if;

  select a.trailer_number into auto_trailer from transfers_private.yard_pickup_auto_trailers a where a.transfer_id=job.id;
  if nullif(btrim(job.trailer_number),'') is not null and job.trailer_number is distinct from auto_trailer then continue;end if;

  update public.transfers set trailer_number=trailer where id=job.id;
  insert into transfers_private.yard_pickup_auto_trailers(transfer_id,trailer_number) values(job.id,trailer)
  on conflict(transfer_id) do update set trailer_number=excluded.trailer_number;
  changed:=changed+1;
 end loop;
 return changed;
end
$sync$;
revoke all on function public.receive_yard_pickup_trailers(jsonb,text) from public,anon,authenticated;
grant execute on function public.receive_yard_pickup_trailers(jsonb,text) to anon;
