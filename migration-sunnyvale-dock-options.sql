alter table public.transfers
  drop constraint transfers_dock_number_check,
  drop constraint transfers_destination_dock_number_check,
  add constraint transfers_dock_number_check check (
    dock_number between 1 and 54
    or (lower(btrim(origin))='sunnyvale 200' and dock_number between 55 and 58)
  ),
  add constraint transfers_destination_dock_number_check check (
    destination_dock_number between 1 and 54
    or (lower(btrim(destination))='sunnyvale 200' and destination_dock_number between 55 and 58)
  );
