create table transfers_private.driver_team_messages (
 id bigint generated always as identity primary key,
 driver_name text not null,
 message text not null check (char_length(message) between 1 and 400),
 created_at timestamptz not null default clock_timestamp()
);
alter table transfers_private.driver_team_messages enable row level security;
revoke all on transfers_private.driver_team_messages from public,anon,authenticated;

create function transfers_private.driver_team_chat(p_message text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare slot text;
begin
 select a.driver_slot into slot
 from transfers_private.user_access a
 join public.transfer_drivers d on d.name=a.driver_slot and d.is_active
 where a.user_id=auth.uid() and a.role='Driver';
 if slot is null then raise exception 'Active Driver account required' using errcode='42501'; end if;
 if p_message is not null then
   if char_length(btrim(p_message)) not between 1 and 400 then
     raise exception 'Enter a message between 1 and 400 characters'; end if;
   insert into transfers_private.driver_team_messages(driver_name,message)
   values(slot,btrim(p_message));
 end if;
 return (
   select coalesce(jsonb_agg(jsonb_build_object('id',m.id::text,'driver',m.driver_name,
      'message',m.message,'created_at',m.created_at) order by m.id),'[]'::jsonb)
   from (select * from transfers_private.driver_team_messages order by id desc limit 100) m
 );
end $$;

create function public.driver_team_chat(p_message text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select transfers_private.driver_team_chat(p_message)
$$;
revoke all on function transfers_private.driver_team_chat(text),public.driver_team_chat(text) from public,anon;
grant execute on function transfers_private.driver_team_chat(text),public.driver_team_chat(text) to authenticated;
