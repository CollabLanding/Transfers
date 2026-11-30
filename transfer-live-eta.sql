alter table transfers_private.departure_eta_queue
  add column due_at timestamptz default now(),
  add column destination_lat double precision,
  add column destination_lng double precision;

-- Clear route coordinates when a job begins a new transit leg.
create or replace function transfers_private.queue_eta_departure() returns trigger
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
    on conflict(transfer_id) do update set departed_at=excluded.departed_at,
      due_at=now(),destination_lat=null,destination_lng=null;
  end if;
  return new;
end $$;

create function public.claim_transfer_eta_jobs()
returns table(id uuid,departed_at timestamptz,origin text,destination text,
  vehicle_number text,destination_lat double precision,destination_lng double precision)
language sql security definer set search_path='' as $$
  with picked as (
    select q.transfer_id,
      case when t.driver='Mike Peterson' then '0051GPSMP' end as vehicle,
      concat_ws(', ',a.address,nullif(btrim(a.city),''),nullif(btrim(a.state),'')) as origin_address,
      concat_ws(', ',b.address,nullif(btrim(b.city),''),nullif(btrim(b.state),'')) as destination_address,
      (t.driver='Mike Peterson' or nullif(btrim(a.address),'') is not null)
        and nullif(btrim(b.address),'') is not null as eligible
    from transfers_private.departure_eta_queue q
    join public.transfers t on t.id=q.transfer_id and t.eta_departed_at=q.departed_at
    left join public.transfer_locations a on a.name=case t.origin when 'Building 100' then 'Sunnyvale 100' when 'Building 200' then 'Sunnyvale 200' else t.origin end
    left join public.transfer_locations b on b.name=case t.destination when 'Building 100' then 'Sunnyvale 100' when 'Building 200' then 'Sunnyvale 200' else t.destination end
    where t.order_status='In Transit' and q.due_at<=now()
    order by q.due_at,q.transfer_id limit 20 for update of q skip locked
  ), claimed as (
    update transfers_private.departure_eta_queue q
    set due_at=case when p.vehicle is not null and p.eligible then now()+interval '10 minutes' end
    from picked p where q.transfer_id=p.transfer_id
    returning q.transfer_id,q.departed_at,q.destination_lat,q.destination_lng,
      p.vehicle,p.origin_address,p.destination_address,p.eligible
  )
  select transfer_id,departed_at,origin_address,destination_address,vehicle,destination_lat,destination_lng
  from claimed where eligible and (vehicle is not null or departed_at>=now()-interval '5 minutes');
$$;

create function public.finish_live_transfer_eta(p_id uuid,p_departed_at timestamptz,p_eta timestamptz,
  p_lat double precision,p_lng double precision,p_arrived boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.transfers
  where id=p_id and order_status='In Transit' and eta_departed_at=p_departed_at for update;
  if not found then return; end if;
  update transfers_private.departure_eta_queue
  set due_at=case when p_arrived then null else due_at end,
      destination_lat=case when p_arrived then null else coalesce(p_lat,destination_lat) end,
      destination_lng=case when p_arrived then null else coalesce(p_lng,destination_lng) end
  where transfer_id=p_id and departed_at=p_departed_at;
  if not found then return; end if;
  if p_eta is not null then
    update public.transfers set departure_eta=p_eta where id=p_id and departure_eta is distinct from p_eta;
  end if;
end $$;

create or replace function transfers_private.run_departure_eta_worker() returns void
language plpgsql security definer set search_path='' as $$
declare token text; result_status integer;
begin
  if not exists(select 1 from transfers_private.departure_eta_queue where due_at<=now()) then return; end if;
  select decrypted_secret into strict token from vault.decrypted_secrets where name='transfers_departure_eta_worker';
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS','45000');
  select status into result_status from extensions.http((
    'POST','https://nqdadzlvtmsybcnntkny.supabase.co/functions/v1/transfer-departure-eta',
    array[extensions.http_header('x-eta-worker',token)],'application/json','{}'
  )::extensions.http_request);
  if result_status<>200 then raise exception 'ETA worker HTTP %',result_status; end if;
end $$;

revoke all on function public.claim_transfer_eta_jobs(),
  public.finish_live_transfer_eta(uuid,timestamptz,timestamptz,double precision,double precision,boolean)
  from public,anon,authenticated;
grant execute on function public.claim_transfer_eta_jobs(),
  public.finish_live_transfer_eta(uuid,timestamptz,timestamptz,double precision,double precision,boolean)
  to service_role;


create function public.live_transfer_eta_is_current(p_id uuid,p_departed_at timestamptz)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.transfers where id=p_id and order_status='In Transit' and eta_departed_at=p_departed_at);
$$;
revoke all on function public.live_transfer_eta_is_current(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.live_transfer_eta_is_current(uuid,timestamptz) to service_role;
