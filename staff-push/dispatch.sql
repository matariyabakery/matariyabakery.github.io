select cron.schedule('mb-staff-notice-dispatch','* * * * *',$job$
select net.http_post(url:='https://reaiafryaxuhdvuoqezn.supabase.co/functions/v1/mb-staff-notice',headers:=jsonb_build_object('x-mb-notice-token',c.token::text),body:='{}'::jsonb,timeout_milliseconds:=120000)
from mb_bookings.notice_config c where c.singleton and exists(
 select from mb_bookings.notice_devices n join mb_bookings.devices d on d.id=n.device and d.approved is not null
 where (n.attempted is null or n.attempted<now()-interval '3 minutes') and (n.test_pending or n.last_sent<>mb_bookings.notice_unread(n.device))
);
$job$);