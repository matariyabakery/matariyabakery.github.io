CREATE OR REPLACE FUNCTION mb_bookings.notice_unread(d uuid)
 RETURNS bigint[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(array_agg(o.num order by o.num),'{}'::bigint[])
 from mb_bookings.orders o
 where o.trashed_at is null and o.status='pending'
 and exists(select from mb_bookings.notice_devices n join mb_bookings.devices v on v.id=n.device and v.approved is not null where n.device=d);
$function$;
CREATE OR REPLACE FUNCTION public.mb_notice(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Compatibility for old clients: opening details never changes the pending count.
  null;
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
end $function$;
