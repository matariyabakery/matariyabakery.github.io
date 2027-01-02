alter table mb_bookings.notice_devices add column test_pending boolean not null default false, add column test_requested timestamptz;
create or replace function public.mb_notice(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare d uuid; h text; a text:=p->>'action'; k text:=p->>'role'; n mb_bookings.notice_devices%rowtype; sub jsonb:=p->'subscription'; ep text; result bigint[];
begin
 if length(coalesce(p->>'session','')) not between 32 and 256 or k not in ('admin','owner') or k is null then return '{"error":"denied"}';end if;
 h:=encode(sha256(convert_to(p->>'session','UTF8')),'hex');
 if k='admin' then select device_id into d from mb_bookings.admin_sessions where digest=h and expires>now();
 else select device_id into d from mb_bookings.tablet_sessions where digest=h and expires>now();end if;
 if d is null or not exists(select from mb_bookings.devices where id=d and kind=k and approved is not null) then return '{"error":"denied"}';end if;
 select * into n from mb_bookings.notice_devices where device=d for update;
 if a='enable' then
  ep:=sub->>'endpoint';
  if ep is null or length(ep)>2048 or ep !~ '^https://(web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/[^[:space:]#]+$'
  or coalesce(sub->'keys'->>'p256dh','') !~ '^[A-Za-z0-9_-]{87}$'
  or coalesce(sub->'keys'->>'auth','') !~ '^[A-Za-z0-9_-]{22}$'
  or coalesce(p->>'lang','') not in ('ja','en') then return '{"error":"invalid"}';end if;
  if not exists(select from mb_bookings.notice_config where singleton and public_key is not null) then return '{"error":"not_ready"}';end if;
  if exists(select from mb_bookings.notice_devices where device<>d and subscription->>'endpoint'=ep) then return '{"error":"endpoint_in_use"}';end if;
  insert into mb_bookings.notice_devices(device,subscription,lang) values(d,jsonb_build_object('endpoint',ep,'keys',jsonb_build_object('p256dh',sub->'keys'->>'p256dh','auth',sub->'keys'->>'auth')),p->>'lang')
  on conflict(device) do update set subscription=excluded.subscription,lang=excluded.lang,instance=gen_random_uuid(),attempted=null;
 elsif a='disable' then delete from mb_bookings.notice_devices where device=d;
 elsif a='read' then
  if n.device is not null and coalesce(p->>'num','') ~ '^[0-9]{1,15}$' then
   insert into mb_bookings.notice_reads(device,booking) select d,id from mb_bookings.orders where num=(p->>'num')::bigint and placed>=n.since on conflict do nothing;
   update mb_bookings.notice_devices set last_sent=array_remove(last_sent,(p->>'num')::bigint) where device=d;
  end if;
 elsif a='test' then
  if n.device is null then return '{"error":"not_enabled"}';end if;
  if n.test_requested is not null and n.test_requested>now()-interval '2 minutes' then return '{"error":"rate_limited"}';end if;
  update mb_bookings.notice_devices set test_pending=true,test_requested=clock_timestamp(),attempted=null where device=d;
 elsif a='status' then
  if n.device is not null and coalesce(p->>'lang','') in ('ja','en') and n.lang<>p->>'lang' then update mb_bookings.notice_devices set lang=p->>'lang' where device=d;end if;
 else return '{"error":"invalid"}';end if;
 result:=mb_bookings.notice_unread(d);
 return jsonb_build_object('enabled',exists(select from mb_bookings.notice_devices where device=d),'count',cardinality(result),'stamp',floor(extract(epoch from clock_timestamp())*1000),'key',(select public_key from mb_bookings.notice_config where singleton));
exception when unique_violation then return '{"error":"endpoint_in_use"}';
end $$;

create or replace function public.mb_notice_server(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare c mb_bookings.notice_config%rowtype; jobs jsonb;
begin
 select * into c from mb_bookings.notice_config where singleton for update;
 if p->>'token' is distinct from c.token::text then return '{"error":"denied"}';end if;
 if p->>'action'='keys' then
  if c.public_key is null and coalesce(p->>'publicKey','') ~ '^[A-Za-z0-9_-]{87}$' and coalesce(p->>'privateKey','') ~ '^[A-Za-z0-9_-]{43}$' then update mb_bookings.notice_config set public_key=p->>'publicKey',private_key=p->>'privateKey' where singleton;end if;
  return '{}';
 elsif p->>'action'='claim' then
  if c.public_key is null then return '{"bootstrap":true}';end if;
  with pick as (select n.device,d.kind,mb_bookings.notice_unread(n.device) ids from mb_bookings.notice_devices n join mb_bookings.devices d on d.id=n.device and d.approved is not null
  where (n.attempted is null or n.attempted<now()-interval '3 minutes') and (n.test_pending or n.last_sent<>mb_bookings.notice_unread(n.device)) order by n.attempted nulls first limit 20),
  claimed as (update mb_bookings.notice_devices n set attempted=clock_timestamp() from pick where n.device=pick.device returning n.device,n.instance,n.subscription,n.lang,pick.kind as role,n.test_pending as test,pick.ids)
  select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into jobs from claimed;
  return jsonb_build_object('publicKey',c.public_key,'privateKey',c.private_key,'jobs',jobs,'stamp',floor(extract(epoch from clock_timestamp())*1000));
 elsif p->>'action'='sent' then
  update mb_bookings.notice_devices set last_sent=array(select jsonb_array_elements_text(p->'ids')::bigint),attempted=null,test_pending=case when p->>'test'='true' then false else test_pending end where device=(p->>'device')::uuid and instance=(p->>'instance')::uuid;
 elsif p->>'action'='gone' then
  delete from mb_bookings.notice_devices where device=(p->>'device')::uuid and instance=(p->>'instance')::uuid;
 else return '{"error":"invalid"}';end if;
 return '{}';
end $$;
