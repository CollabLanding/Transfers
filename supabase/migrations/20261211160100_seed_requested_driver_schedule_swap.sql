-- Ensure the requested Drivers-only swap even if Transfers was already restored.
update public.transfer_drivers
set schedule_sort_order=case name when 'Anthony Wanguku' then 1 else 4 end
where name in ('Anthony Wanguku','Tony Vargas')
  and exists(select 1 from public.transfer_drivers where name='Tony Vargas' and schedule_sort_order=1)
  and exists(select 1 from public.transfer_drivers where name='Anthony Wanguku' and schedule_sort_order=4);
