create table transfers_private.user_access_groups (
  user_id uuid primary key references auth.users(id) on delete cascade,
  company text not null default '' check (char_length(company)<=80),
  department text not null default '' check (char_length(department)<=80)
);
alter table transfers_private.user_access_groups enable row level security;
revoke all on transfers_private.user_access_groups from public,anon,authenticated;

create function public.get_transfer_user_groups()
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
  if auth.uid() is null or not public.is_latest_board_session()
     or transfers_private.current_access_role() not in ('Admin','Owner')
     or not transfers_private.has_permission('manage_users') then
    raise exception 'User management access required' using errcode='42501';
  end if;
  return coalesce((select jsonb_object_agg(user_id,jsonb_build_object('company',company,'department',department))
    from transfers_private.user_access_groups),'{}'::jsonb);
end;
$$;

create function public.set_transfer_user_group(p_user_id uuid,p_kind text,p_name text)
returns void language plpgsql security definer set search_path=''
as $$
declare
  target_role text;
  group_name text:=btrim(coalesce(p_name,''));
begin
  if auth.uid() is null or not public.is_latest_board_session()
     or transfers_private.current_access_role() not in ('Admin','Owner')
     or not transfers_private.has_permission('manage_users') then
    raise exception 'User management access required' using errcode='42501';
  end if;
  select coalesce(a.role,'Vendor') into target_role from auth.users u
  left join transfers_private.user_access a on a.user_id=u.id where u.id=p_user_id;
  if not found or p_kind is null or p_kind not in ('company','department')
     or (p_kind='company' and target_role not in ('Driver','Vendor'))
     or (p_kind='department' and target_role not in ('Admin','User'))
     or char_length(group_name)>80 then
     raise exception 'Invalid company or department for this account';
  end if;
  if p_kind='company' then
    insert into transfers_private.user_access_groups(user_id,company) values(p_user_id,group_name)
    on conflict(user_id) do update set company=excluded.company;
  else
    insert into transfers_private.user_access_groups(user_id,department) values(p_user_id,group_name)
    on conflict(user_id) do update set department=excluded.department;
  end if;
end;
$$;
revoke execute on function public.get_transfer_user_groups(),public.set_transfer_user_group(uuid,text,text) from public,anon;
grant execute on function public.get_transfer_user_groups(),public.set_transfer_user_group(uuid,text,text) to authenticated;
