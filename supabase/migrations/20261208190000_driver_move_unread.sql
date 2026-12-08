create table transfers_private.driver_move_reads (
 user_id uuid not null references auth.users(id) on delete cascade,
 move_number bigint not null,
 last_read_id bigint not null,
 primary key(user_id,move_number)
);
alter table transfers_private.driver_move_reads enable row level security;
revoke all on transfers_private.driver_move_reads from public,anon,authenticated;

create function transfers_private.driver_move_unread(p_slot text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare account uuid;
begin
 if p_slot is null then
   select user_id into account from transfers_private.user_access where user_id=auth.uid() and role='Driver';
 else
   if not exists(select from transfers_private.user_access where user_id=auth.uid() and
     (role='Owner' or (role='Admin' and transfers_private.has_permission('view_board')
       and transfers_private.has_permission('manage_users'))))
   then raise exception 'Driver preview access required' using errcode='42501'; end if;
   select user_id into account from transfers_private.user_access where role='Driver' and driver_slot=p_slot;
 end if;
 return (
   select coalesce(jsonb_object_agg(move_number::text,total),'{}'::jsonb) from (
     select incoming.move_number,count(*) as total
     from (
       select id,substring(message from '^Move #([0-9]+) · ')::bigint as move_number
       from transfers_private.driver_dispatch_messages where user_id=account and dispatch_sender is not null
     ) incoming
     left join transfers_private.driver_move_reads r on r.user_id=account and r.move_number=incoming.move_number
     where incoming.move_number is not null and incoming.id>coalesce(r.last_read_id,0)
     group by incoming.move_number
   ) unread
 );
end $$;

create function transfers_private.mark_driver_move_read(p_move_number bigint,p_message_id bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from transfers_private.user_access where user_id=auth.uid() and role='Driver')
 then raise exception 'Driver account required' using errcode='42501'; end if;
 if not exists(select from transfers_private.driver_dispatch_messages
   where user_id=auth.uid() and id=p_message_id and dispatch_sender is not null
     and starts_with(message,'Move #'||p_move_number::text||' · '))
 then return; end if;
 insert into transfers_private.driver_move_reads(user_id,move_number,last_read_id)
 values(auth.uid(),p_move_number,p_message_id)
 on conflict(user_id,move_number) do update set last_read_id=greatest(driver_move_reads.last_read_id,excluded.last_read_id);
end $$;

create function public.get_driver_move_unread(p_slot text default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 select transfers_private.driver_move_unread(p_slot)
$$;
create function public.mark_driver_move_read(p_move_number bigint,p_message_id bigint)
returns void language sql security invoker set search_path='' as $$
 select transfers_private.mark_driver_move_read(p_move_number,p_message_id)
$$;
revoke all on function transfers_private.driver_move_unread(text),transfers_private.mark_driver_move_read(bigint,bigint),
 public.get_driver_move_unread(text),public.mark_driver_move_read(bigint,bigint) from public,anon;
grant execute on function transfers_private.driver_move_unread(text),transfers_private.mark_driver_move_read(bigint,bigint),
 public.get_driver_move_unread(text),public.mark_driver_move_read(bigint,bigint) to authenticated;

create or replace function transfers_private.latest_driver_team_chat_id()
returns text language sql stable security definer set search_path='' as $$
 select coalesce((select max(id) from transfers_private.driver_dispatch_messages
   where user_id=auth.uid() and dispatch_sender is not null),0)::text
 where exists(select from transfers_private.user_access where user_id=auth.uid()
   and role='Driver' and driver_slot is not null)
$$;

-- General Team Chat stays on the desktop; only job messages notify the driver app.
create or replace trigger driver_team_chat_push after insert on public.transfer_chat_messages
for each row when (new.driver_reply_to is not null)
execute function transfers_private.notify_driver_team_chat();
