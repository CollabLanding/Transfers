create or replace function public.get_vendor_moves(p_offset integer default 0)
returns setof jsonb
language sql stable security definer set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'move_number', t.move_number,
    'scheduled_date', t.scheduled_date,
    'scheduled_time', t.scheduled_time,
    'order_status', t.order_status,
    'departure_eta', t.departure_eta,
    'manual_eta', t.manual_eta,
    'stops', (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'location', s.location, 'dock', s.dock, 'type', s.kind
      ) order by s.position)
      from (values
        (1,t.origin,t.dock_number,'Pickup'),
        (2,t.additional_stop,null,t.stop_type),
        (3,t.additional_stop_2,null,t.stop_type_2),
        (4,t.additional_stop_3,null,t.stop_type_3),
        (5,t.additional_stop_4,null,t.stop_type_4),
        (6,t.destination,t.destination_dock_number,'Drop')
      ) s(position,location,dock,kind)
      where nullif(s.location,'') is not null
    )
  )
  from public.transfers t
  where t.created_by = (select auth.uid())
    and (select transfers_private.current_access_role()) = 'Vendor'
    and (select public.is_latest_board_session())
  order by t.scheduled_date desc, t.scheduled_time desc, t.id desc
  limit 51 offset greatest(p_offset,0);
$$;
revoke execute on function public.get_vendor_moves(integer) from public, anon;
grant execute on function public.get_vendor_moves(integer) to authenticated;
