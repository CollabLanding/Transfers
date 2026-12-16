do $migration$
declare
  definition text := pg_get_functiondef('transfers_private.enforce_transfer_permissions()'::regprocedure);
  anchor constant text := 'if auth.uid() is null then return new;end if;';
  guard constant text := $guard$
 if new.order_status = 'Cancelled' then
   if tg_op = 'INSERT' or new.order_status is distinct from old.order_status then
     if transfers_private.current_access_role() = 'Driver' then
       raise exception 'Driver accounts cannot cancel transfers' using errcode = '42501';
     end if;
   end if;
 end if;
$guard$;
begin
  if strpos(definition, guard) > 0 then return; end if;
  if strpos(definition, anchor) = 0 then
    raise exception 'Transfer permission trigger changed';
  end if;
  execute replace(definition, anchor, anchor || guard);
end
$migration$;
