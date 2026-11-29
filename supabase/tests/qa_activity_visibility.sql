begin;

do $$
declare
  qa_user uuid;
  ordinary_user uuid;
  qa_team uuid;
begin
  if not public.gb_is_qa_account('QA.example', null)
     or public.gb_is_qa_account('ordinary', 'someone@mailinator.com')
     or public.gb_is_qa_account(null, null) then
    raise exception 'Only qa.* usernames should be treated as QA accounts';
  end if;

  select id into qa_user from public.profiles where username ilike 'qa.%' limit 1;
  select id into ordinary_user from public.profiles where username not ilike 'qa.%' limit 1;
  select t.id into qa_team from public.teams t join public.profiles p on p.id = t.owner_id
    where p.username ilike 'qa.%' limit 1;

  if qa_user is not null and not public.gb_is_qa_activity('example', 'award', null, qa_user, array[]::uuid[]) then
    raise exception 'QA player activity should be hidden';
  end if;
  if qa_user is not null and not public.gb_is_qa_activity('example', 'friend', null, ordinary_user, array[ordinary_user, qa_user]) then
    raise exception 'Activity involving a QA participant should be hidden';
  end if;
  if ordinary_user is not null and public.gb_is_qa_activity('example', 'award', null, ordinary_user, array[ordinary_user]) then
    raise exception 'Ordinary player activity should remain visible';
  end if;
  if qa_team is not null and not public.gb_is_qa_activity('example', 'tournament', qa_team, null, array[]::uuid[]) then
    raise exception 'QA-owned team activity should be hidden even without player IDs';
  end if;
  if has_function_privilege('authenticated', 'public.gb_is_qa_activity(text,text,uuid,uuid,uuid[])', 'execute')
     or has_function_privilege('anon', 'public.gb_is_qa_activity(text,text,uuid,uuid,uuid[])', 'execute') then
    raise exception 'Activity visibility helper must not be callable by clients';
  end if;
end;
$$;

rollback;
