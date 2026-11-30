create or replace function transfers_private.driver_dispatches() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  slot text;
  board_date date := (now() at time zone 'America/Chicago')::date;
begin
  select a.driver_slot into slot from transfers_private.user_access a
  where a.user_id=auth.uid() and a.role='Driver';
  if not found then raise exception 'Driver account required' using errcode='42501'; end if;
  return jsonb_build_object('driver',slot,'date',board_date,'jobs',(
    select coalesce(jsonb_agg(
      jsonb_build_object('id',id,'move_number',move_number,'time',scheduled_time,'status',order_status,
        'origin',origin,'origin_dock',dock_number,'stop1',additional_stop,'stop2',additional_stop_2,
        'destination',destination,'destination_dock',destination_dock_number,'pallets',pallet_count,
        'notes',job_number,'urgent',urgent)
      order by scheduled_time,move_number,id),'[]')
    from public.transfers where driver=slot and scheduled_date=board_date
  ), 'status_boxes', (
    select coalesce(jsonb_agg(
      jsonb_build_object('start_minutes',start_minutes,'end_minutes',end_minutes,
        'title',case when status='Custom' then coalesce(nullif(btrim(custom_title),''),'Custom') else status end,
        'notes',notes)
      order by start_minutes,end_minutes,id),'[]')
    from public.transfer_slot_statuses where driver=slot and scheduled_date=board_date
  ));
end $$;
