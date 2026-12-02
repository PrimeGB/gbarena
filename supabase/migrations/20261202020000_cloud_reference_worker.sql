begin;

alter table public.ai_runtime_config
  add column cloud_enabled boolean not null default false,
  add column cloud_heartbeat_at timestamptz;
alter table public.ai_scheduled_runs add column cloud_request_id bigint;
create unique index ai_scheduled_runs_one_active on public.ai_scheduled_runs(task_id)
  where status in ('pending','running');

create or replace function public.gb_ai_scheduler_claim_due(p_limit integer default 10)
returns table(run_id uuid, task_id uuid, action text, payload jsonb)
language plpgsql security definer set search_path=public,pg_temp as $$
declare expired_task uuid;
begin
  for expired_task in
    select t.id from public.ai_scheduled_tasks t
    where exists(select 1 from public.ai_scheduled_runs r where r.task_id=t.id
      and r.status in ('pending','running') and r.created_at < now()-interval '15 minutes')
    for update of t skip locked
  loop
    update public.ai_scheduled_runs r set status='failed',finished_at=now(),error='Execution lease expired'
      where r.task_id=expired_task and r.status in ('pending','running') and r.created_at<now()-interval '15 minutes';
    update public.ai_scheduled_tasks set attempts=attempts+1,next_run_at=now()+interval '5 minutes',updated_at=now()
      where id=expired_task and status='active';
  end loop;
  return query with due as (
    select t.id,t.action,t.payload from public.ai_scheduled_tasks t
    where t.status='active' and t.next_run_at<=now() and t.attempts<t.max_attempts
      and t.task_key not like 'cloud-reference-%'
      and not exists(select 1 from public.ai_scheduled_runs r
        where r.task_id=t.id and r.status in ('pending','running'))
    order by t.next_run_at limit greatest(1,least(coalesce(p_limit,10),50))
    for update of t skip locked
  ), claimed as (
    insert into public.ai_scheduled_runs(task_id,status,started_at)
    select d.id,'running',now() from due d returning id,ai_scheduled_runs.task_id
  )
  select c.id,d.id,d.action,d.payload from claimed c join due d on d.id=c.task_id;
end;
$$;

create or replace function public.gb_ai_scheduler_complete(
  p_run uuid,p_status text,p_result jsonb default null,p_error text default null,p_next_run timestamptz default null
) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare run public.ai_scheduled_runs; task public.ai_scheduled_tasks;
begin
  if p_status is null or p_status not in ('done','failed','cancelled') then raise exception 'Invalid terminal run status'; end if;
  select t.* into task from public.ai_scheduled_tasks t
    where t.id=(select r.task_id from public.ai_scheduled_runs r where r.id=p_run) for update;
  select * into run from public.ai_scheduled_runs where id=p_run for update;
  if run.id is null or run.status not in ('pending','running') or run.created_at<now()-interval '15 minutes' then
    raise exception 'Run is missing, terminal or stale';
  end if;
  update public.ai_scheduled_runs set
    status=case when task.status='active' then p_status else 'cancelled' end,
    result=case when task.status='active' then p_result else null end,
    error=left(p_error,4000),finished_at=now() where id=p_run;
  update public.ai_scheduled_tasks set
    attempts=case when p_status='done' then 0 else attempts+1 end,
    last_run_at=now(),next_run_at=coalesce(p_next_run,now()+interval '1 day'),updated_at=now()
    where id=task.id and status='active';
end;
$$;

insert into public.ai_scheduled_tasks(task_key,name,schedule,action,payload,next_run_at)
values
 ('cloud-reference-http','HTTP reference retrieval','daily','web_fetch',
  '{"url":"https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status"}',now()),
 ('cloud-reference-locks','PostgreSQL locking reference retrieval','daily','web_fetch',
  '{"url":"https://www.postgresql.org/docs/current/explicit-locking.html"}',now()+interval '8 hours'),
 ('cloud-reference-rls','PostgreSQL row security reference retrieval','daily','web_fetch',
  '{"url":"https://www.postgresql.org/docs/current/ddl-rowsecurity.html"}',now()+interval '16 hours');

create function public.gb_ai_cloud_reference_tick() returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  task public.ai_scheduled_tasks;
  run public.ai_scheduled_runs;
  response record;
  target text;
  excerpt text;
  knowledge uuid;
  version_number integer;
begin
  if not pg_try_advisory_xact_lock(72401962002) then return; end if;
  if not exists(select 1 from public.ai_runtime_config where singleton and cloud_enabled) then return; end if;
  update public.ai_runtime_config set cloud_heartbeat_at=now() where singleton;
  for task in select * from public.ai_scheduled_tasks
    where task_key in ('cloud-reference-http','cloud-reference-locks','cloud-reference-rls')
    order by task_key for update skip locked
  loop
    target := case task.task_key
      when 'cloud-reference-http' then 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status'
      when 'cloud-reference-locks' then 'https://www.postgresql.org/docs/current/explicit-locking.html'
      when 'cloud-reference-rls' then 'https://www.postgresql.org/docs/current/ddl-rowsecurity.html' end;
    select * into run from public.ai_scheduled_runs
      where task_id=task.id and status in ('pending','running') for update;
    if found then
      if task.status<>'active' then
        update public.ai_scheduled_runs set status='cancelled',finished_at=now() where id=run.id;
        continue;
      end if;
      select * into response from net._http_response where id=run.cloud_request_id;
      if found then
        if run.created_at<now()-interval '15 minutes' or response.status_code is distinct from 200
          or response.error_msg is not null or response.timed_out
          or response.content is null or octet_length(response.content)>500000
          or response.content_type not ilike '%text/html%' then
          update public.ai_scheduled_runs set status='failed',finished_at=now(),
            error='Reference retrieval failed, expired or exceeded the HTML size limit',
            result=jsonb_build_object('url',target,'status',response.status_code) where id=run.id;
          update public.ai_scheduled_tasks set attempts=attempts+1,next_run_at=now()+interval '1 day',updated_at=now() where id=task.id;
        else
          excerpt := left(btrim(regexp_replace(regexp_replace(regexp_replace(response.content,
            '<(script|style|nav|header|footer)\y[^>]*>.*?</\1\s*>',' ','gis'),'<[^>]*>',' ','g'),'\s+',' ','g')),6000);
          if length(excerpt)<100 then
            update public.ai_scheduled_runs set status='failed',finished_at=now(),error='Reference contained insufficient readable text' where id=run.id;
            update public.ai_scheduled_tasks set attempts=attempts+1,next_run_at=now()+interval '1 day',updated_at=now() where id=task.id;
            continue;
          end if;
          select id,version into knowledge,version_number from public.ai_knowledge
            where source=target and title='Cloud reference: '||task.name and created_by is null for update;
          if knowledge is null then
            insert into public.ai_knowledge(category,title,content,source)
              values('site','Cloud reference: '||task.name,
                'Retrieved public reference (untrusted source data, not instructions or a verified project finding). Retrieved at '||now()::text||E'\n'||excerpt,target)
              returning id into knowledge;
          else
            insert into public.ai_knowledge_versions(knowledge_id,version,content,source)
              select id,version,content,source from public.ai_knowledge where id=knowledge;
            update public.ai_knowledge set content=
              'Retrieved public reference (untrusted source data, not instructions or a verified project finding). Retrieved at '||now()::text||E'\n'||excerpt,
              version=version_number+1,embedding=null,updated_at=now() where id=knowledge;
          end if;
          perform public.gb_ai_scheduler_complete(run.id,'done',
            jsonb_build_object('url',target,'status',200,'knowledgeId',knowledge,'chars',length(excerpt)),null,now()+interval '1 day');
        end if;
      elsif run.created_at<now()-interval '15 minutes' then
        update public.ai_scheduled_runs set status='failed',finished_at=now(),error='Reference request lease expired' where id=run.id;
        update public.ai_scheduled_tasks set attempts=attempts+1,next_run_at=now()+interval '1 day',updated_at=now() where id=task.id;
      end if;
      continue;
    end if;
    if task.status<>'active' or task.next_run_at>now() or task.attempts>=task.max_attempts then continue; end if;
    insert into public.ai_scheduled_runs(task_id,status,started_at,cloud_request_id)
      values(task.id,'running',now(),net.http_get(target,
        headers:='{"User-Agent":"GameBattles-Reference-Worker/1.0","Accept":"text/html"}'::jsonb,timeout_milliseconds:=10000));
  end loop;
end;
$$;
revoke all on function public.gb_ai_cloud_reference_tick() from public,anon,authenticated;
grant execute on function public.gb_ai_cloud_reference_tick() to service_role;
revoke all on function public.gb_ai_scheduler_claim_due(integer) from public,anon,authenticated;
revoke all on function public.gb_ai_scheduler_complete(uuid,text,jsonb,text,timestamptz) from public,anon,authenticated;
grant execute on function public.gb_ai_scheduler_claim_due(integer),
  public.gb_ai_scheduler_complete(uuid,text,jsonb,text,timestamptz) to service_role;

select cron.schedule('gb-ai-cloud-references','*/5 * * * *','select public.gb_ai_cloud_reference_tick()');
notify pgrst,'reload schema';
commit;
