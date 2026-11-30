alter table public.transfers
  add column eta_departed_at timestamptz,
  add column departure_eta timestamptz;

create table transfers_private.departure_eta_queue (
  transfer_id uuid primary key references public.transfers(id) on delete cascade,
  departed_at timestamptz not null
);
alter table transfers_private.departure_eta_queue enable row level security;
revoke all on transfers_private.departure_eta_queue from public, anon, authenticated;

create function transfers_private.capture_eta_departure() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.departure_eta := null;
    new.eta_departed_at := case when new.order_status='In Transit' then statement_timestamp() end;
  elsif new.order_status is distinct from old.order_status then
    new.departure_eta := null;
    new.eta_departed_at := case when new.order_status='In Transit' then statement_timestamp() end;
  elsif (new.origin,new.destination,new.driver,new.scheduled_date)
      is distinct from (old.origin,old.destination,old.driver,old.scheduled_date) then
    new.departure_eta := null;
    new.eta_departed_at := null;
  else
    new.eta_departed_at := old.eta_departed_at;
    if current_user <> 'postgres' then new.departure_eta := old.departure_eta; end if;
  end if;
  return new;
end $$;

create trigger capture_eta_departure before insert or update on public.transfers
for each row execute function transfers_private.capture_eta_departure();

create function transfers_private.queue_eta_departure() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if new.eta_departed_at is not distinct from old.eta_departed_at then return new; end if;
  end if;
  if new.eta_departed_at is null then
    delete from transfers_private.departure_eta_queue where transfer_id=new.id;
  else
    insert into transfers_private.departure_eta_queue(transfer_id,departed_at)
    values(new.id,new.eta_departed_at)
    on conflict(transfer_id) do update set departed_at=excluded.departed_at;
  end if;
  return new;
end $$;

create trigger queue_eta_departure after insert or update on public.transfers
for each row execute function transfers_private.queue_eta_departure();

create function public.claim_departure_eta_jobs()
returns table(id uuid,departed_at timestamptz,origin text,destination text)
language sql security definer set search_path='' as $$
  with picked as (
    select transfer_id from transfers_private.departure_eta_queue
    order by departed_at,transfer_id limit 20 for update skip locked
  ), claimed as (
    delete from transfers_private.departure_eta_queue q using picked
    where q.transfer_id=picked.transfer_id returning q.transfer_id,q.departed_at
  )
  select t.id,c.departed_at,
    concat_ws(', ',a.address,nullif(btrim(a.city),''),nullif(btrim(a.state),'')),
    concat_ws(', ',b.address,nullif(btrim(b.city),''),nullif(btrim(b.state),''))
  from claimed c join public.transfers t on t.id=c.transfer_id and t.eta_departed_at=c.departed_at
  join public.transfer_locations a on a.name=case t.origin when 'Building 100' then 'Sunnyvale 100' when 'Building 200' then 'Sunnyvale 200' else t.origin end
  join public.transfer_locations b on b.name=case t.destination when 'Building 100' then 'Sunnyvale 100' when 'Building 200' then 'Sunnyvale 200' else t.destination end
  where t.order_status='In Transit' and c.departed_at>=now()-interval '5 minutes'
    and nullif(btrim(a.address),'') is not null and nullif(btrim(b.address),'') is not null;
$$;

create function public.finish_departure_eta(p_id uuid,p_departed_at timestamptz,p_seconds integer)
returns void language sql security definer set search_path='' as $$
  update public.transfers set departure_eta=p_departed_at+make_interval(secs=>p_seconds)
  where id=p_id and order_status='In Transit' and eta_departed_at=p_departed_at
    and departure_eta is null and p_seconds between 1 and 86400;
$$;

revoke all on function transfers_private.capture_eta_departure(),transfers_private.queue_eta_departure(),
  public.claim_departure_eta_jobs(),public.finish_departure_eta(uuid,timestamptz,integer)
  from public,anon,authenticated;
grant execute on function public.claim_departure_eta_jobs(),public.finish_departure_eta(uuid,timestamptz,integer) to service_role;

create function public.authorize_departure_eta_worker(p_hash text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from vault.decrypted_secrets
    where name='transfers_departure_eta_worker'
      and encode(sha256(convert_to(decrypted_secret,'UTF8')),'hex')=p_hash
  );
$$;
revoke all on function public.authorize_departure_eta_worker(text) from public,anon,authenticated;
grant execute on function public.authorize_departure_eta_worker(text) to service_role;

create extension if not exists http with schema extensions;
do $$
declare member regprocedure;
begin
  for member in
    select p.oid::regprocedure from pg_catalog.pg_proc p
    join pg_catalog.pg_depend d on d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e'
    join pg_catalog.pg_extension e on e.oid=d.refobjid and d.refclassid='pg_extension'::regclass
    where e.extname='http'
  loop
    execute format('revoke execute on function %s from public,anon,authenticated,service_role',member);
  end loop;
end $$;

create function transfers_private.run_departure_eta_worker() returns void
language plpgsql security definer set search_path='' as $$
declare
  token text;
  result_status integer;
begin
  if not exists(select 1 from transfers_private.departure_eta_queue) then return; end if;
  select decrypted_secret into strict token from vault.decrypted_secrets where name='transfers_departure_eta_worker';
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS','25000');
  select status into result_status from extensions.http((
    'POST','https://nqdadzlvtmsybcnntkny.supabase.co/functions/v1/transfer-departure-eta',
    array[extensions.http_header('x-eta-worker',token)],'application/json','{}'
  )::extensions.http_request);
  if result_status<>200 then raise exception 'ETA worker HTTP %',result_status; end if;
end $$;
revoke all on function transfers_private.run_departure_eta_worker() from public,anon,authenticated,service_role;
