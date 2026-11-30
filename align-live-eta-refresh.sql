create or replace function public.claim_transfer_eta_jobs()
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
    set due_at=case when p.vehicle is not null and p.eligible then date_trunc('minute',now())+interval '10 minutes' end
    from picked p where q.transfer_id=p.transfer_id
    returning q.transfer_id,q.departed_at,q.destination_lat,q.destination_lng,
      p.vehicle,p.origin_address,p.destination_address,p.eligible
  )
  select transfer_id,departed_at,origin_address,destination_address,vehicle,destination_lat,destination_lng
  from claimed where eligible and (vehicle is not null or departed_at>=now()-interval '5 minutes');
$$;
