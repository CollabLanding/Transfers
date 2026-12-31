create function transfers_private.enqueue_trailer_assignment_history()
returns trigger language plpgsql security definer set search_path=''
as $$
declare
  previous_trailer text;
  next_trailer text;
begin
  if tg_op<>'INSERT' then previous_trailer:=nullif(upper(btrim(old.trailer_number)),'');end if;
  if tg_op<>'DELETE' then next_trailer:=nullif(upper(btrim(new.trailer_number)),'');end if;
  if previous_trailer is not distinct from next_trailer then return null;end if;
  if previous_trailer is not null then
    insert into transfers_private.yard_transfer_outbox(payload) values (jsonb_build_object(
      'event_type','trailer_unassigned','transfer_id',old.id,'trailer_number',previous_trailer,
      'move_number',old.move_number,'driver',old.driver,'origin',old.origin,'destination',old.destination,
      'scheduled_date',old.scheduled_date,'occurred',clock_timestamp()));
  end if;
  if next_trailer is not null then
    insert into transfers_private.yard_transfer_outbox(payload) values (jsonb_build_object(
      'event_type','trailer_assigned','transfer_id',new.id,'trailer_number',next_trailer,
      'move_number',new.move_number,'driver',new.driver,'origin',new.origin,'destination',new.destination,
      'scheduled_date',new.scheduled_date,'occurred',clock_timestamp()));
  end if;
  return null;
end;
$$;
revoke execute on function transfers_private.enqueue_trailer_assignment_history() from public,anon,authenticated;

create trigger enqueue_trailer_assignment_history
after insert or update or delete on public.transfers
for each row execute function transfers_private.enqueue_trailer_assignment_history();
