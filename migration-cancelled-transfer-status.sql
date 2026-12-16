do $migration$
declare
  target regprocedure;
  definition text;
  old_statuses constant text := $statuses$'Planned','Waiting','Loading','Loaded','In Transit','On Site','Delivered'$statuses$;
begin
  foreach target in array array[
    'public.save_summary_record(text,uuid,boolean,date,text,text,time,integer,integer)'::regprocedure,
    'transfers_private.build_vendor_transfer(jsonb)'::regprocedure
  ] loop
    definition := pg_get_functiondef(target);
    if position(old_statuses || ',''Cancelled''' in definition) > 0 then
      continue;
    end if;
    if strpos(definition, old_statuses) = 0 then
      raise exception 'Job status list changed in %', target;
    end if;
    execute replace(definition, old_statuses, old_statuses || ',''Cancelled''');
  end loop;
end
$migration$;
