/* Staff notification worker: no cache, no booking information. */
const ROOT='/';
function stateDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open('mbNoticeState',1);req.onupgradeneeded=()=>req.result.createObjectStore('state');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
async function apply(s,fromPush=false){
 const db=await stateDB();
 let accepted=false, next, previousCount=0;
 await new Promise((resolve,reject)=>{const tx=db.transaction('state','readwrite'),st=tx.objectStore('state'),q=st.get('current');
 q.onsuccess=()=>{const old=q.result;previousCount=Number(old?.count)||0;if(fromPush&&(!old?.enabled||old.role!==s.role))return;
 if(old&&s.stamp<old.stamp){if(fromPush&&s.test===true)accepted=true;return;}
 if(!fromPush&&s.enabled===false&&old?.role!==s.role)return;
 next={role:s.role,enabled:fromPush?true:s.enabled===true,count:Math.max(0,Math.min(9999,Number(s.count)||0)),stamp:s.stamp};st.put(next,'current');accepted=true};
 tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error)});
 db.close();
 if(accepted){try{const count=fromPush&&s.test===true?Math.max(1,next?.count??previousCount):next?.enabled?next.count:0;if(count&&self.navigator.setAppBadge)await self.navigator.setAppBadge(count);else if(self.navigator.clearAppBadge)await self.navigator.clearAppBadge()}catch{}}
 return accepted;
}
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('message',e=>{const s=e.data;if(s?.kind==='mbBadge'&&['owner','admin'].includes(s.role)&&Number.isFinite(s.stamp))e.waitUntil(apply(s).catch(()=>{}))});
self.addEventListener('push',e=>{e.waitUntil((async()=>{
 let p;try{p=e.data.json()}catch{return}
 if(!p||!['owner','admin'].includes(p.role)||!Number.isInteger(p.count)||p.count<0||!Number.isFinite(p.stamp))return;
 if(!await apply(p,true))return;
 const en=p.lang==='en';
 const body=p.test===true?(en?'Test notification — sample badge; no booking changed.':'テスト通知（バッジの数字はテスト表示です）'):p.count?(en?'Unread online bookings: '+p.count:'未確認のネット予約：'+p.count+'件'):(en?'Booking status updated.':'予約状況が更新されました。');
 await self.registration.showNotification('Matariya Bakery',{body,icon:'/icons/mb-rose-192.png',tag:'mb-booking-notice',data:{role:p.role},renotify:p.test===true||p.count>0});
})().catch(()=>{}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const role=e.notification.data?.role;if(!['owner','admin'].includes(role))return;e.waitUntil(self.clients.openWindow(ROOT+'?desk='+role))});
