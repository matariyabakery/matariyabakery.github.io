/* Only invoked inside an authenticated staff workspace. */
window.mbPushSetup=function(auth){
 const button=document.getElementById('mbPushButton'),label=document.getElementById('mbPushLabel'),testButton=document.getElementById('mbPushTest');
 const role=auth.role;
 let snapshot=null, disposed=false, chain=Promise.resolve(), workerChecked=false;
 const lang=()=>document.documentElement.lang==='en'?'en':'ja';
 const t=(ja,en)=>lang()==='en'?en:ja;
 const supported=()=>('serviceWorker' in navigator)&&('PushManager' in window)&&('Notification' in window);
 function status(msg){if(!disposed&&label.isConnected)label.textContent=msg}
 function draw(){
  if(disposed||!button.isConnected)return;
  button.textContent=snapshot?.enabled?t('通知を停止','Disable push'):t('通知を有効にする','Enable push');
  button.disabled=!snapshot?.enabled&&(!snapshot?.key||!supported());
  testButton.hidden=!snapshot?.enabled;testButton.textContent=t('通知を試す','Test push');
  status(!supported()?t('対応端末でホーム画面から起動してください','Open the installed app on a supported device'):snapshot?.enabled?t('未確認 '+snapshot.count+'件','Unread: '+snapshot.count):snapshot?.key?t('新着ネット予約の通知（この端末）','New online booking alerts (this device)'):t('通知準備中','Push not ready'));
 }
 async function rpc(action,fields={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{const res=await fetch('https://reaiafryaxuhdvuoqezn.supabase.co/rest/v1/rpc/mb_notice',{method:'POST',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',headers:{apikey:'sb_publishable_hE5GmxTrSVFB_UCbMrHqiA_1XhJBp-t','Content-Type':'application/json'},body:JSON.stringify({p:{role,session:auth.session,action,lang:lang(),...fields}}),signal:controller.signal});
   if(!res.ok)throw Error('connection');
   const r=await res.json();if(r.error)throw Error(r.error);return r;
  }finally{clearTimeout(timer)}
 }
 async function badge(r,force=false){
  if(!r.enabled&&!force)return;
  const reg=await navigator.serviceWorker.getRegistration().catch(()=>null);
  if(reg&&!workerChecked){workerChecked=true;reg.update().catch(()=>{})}
  if(reg?.active){reg.active.postMessage({kind:'mbBadge',role,enabled:r.enabled,count:r.count,stamp:r.stamp});return}
  // Foreground badge update also works on platforms exposing the API here.
  try{if(r.enabled&&r.count&&navigator.setAppBadge)await navigator.setAppBadge(r.count);else if(navigator.clearAppBadge)await navigator.clearAppBadge()}catch{}
 }
 async function accept(r,force=false){snapshot=r;draw();if(supported())await badge(r,force)}
 function enqueue(fn){chain=chain.catch(()=>{}).then(async()=>{if(!disposed)await fn()}).catch(()=>{status(t('通知情報を更新できません。再試行してください','Unable to update push alerts. Please retry.'))});return chain}
 function update(){return enqueue(async()=>accept(await rpc('status')))}
 function read(num){if(snapshot&&!snapshot.enabled)return;return enqueue(async()=>accept(await rpc('read',{num:String(num)})))}
 async function applicationKey(key){const raw=atob(key.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(key.length/4)*4,'='));return Uint8Array.from(raw,c=>c.charCodeAt(0))}
 button.onclick=()=>{
  if(disposed||button.disabled)return;
  if(snapshot?.enabled){
   button.disabled=true;enqueue(async()=>{
    try{const r=await rpc('disable');const reg=await navigator.serviceWorker.getRegistration();const sub=await reg?.pushManager.getSubscription();if(sub)await sub.unsubscribe().catch(()=>{});await accept(r,true)}
    finally{draw()}
   });return;
  }
  if(!supported()||!snapshot?.key)return;
  button.disabled=true;
  // Permission must be requested immediately inside the user's click.
  const permission=Notification.requestPermission();
  enqueue(async()=>{
   let made=null;
   try{
    if(await permission!=='granted')throw Error('permission');
    const reg=await navigator.serviceWorker.register('/mb-push-sw.js',{scope:'/',updateViaCache:'none'});
    const ready=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('worker')),15000))]);
    if(ready.scope!==reg.scope)throw Error('scope');
    let sub=await ready.pushManager.getSubscription();
    if(!sub){sub=await ready.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:await applicationKey(snapshot.key)});made=sub}
    const r=await rpc('enable',{subscription:sub.toJSON()});await accept(r);
   }catch(e){if(made)await made.unsubscribe().catch(()=>{});draw();status(e.message==='endpoint_in_use'?t('このブラウザは別の役割で登録済みです','This browser is already enrolled for another staff role'):e.message==='permission'?t('通知の許可が必要です','Notification permission is required'):t('通知を有効にできません。再試行してください','Could not enable alerts. Please retry.'))}
  });
 };
 testButton.onclick=()=>{testButton.disabled=true;enqueue(async()=>{try{await accept(await rpc('test'));status(t('テスト送信待ち（バッジ1）','Test queued (sample badge)'))}catch(e){status(e.message==='rate_limited'?t('2分後にもう一度お試しください','Try again after two minutes'):t('テスト通知を予約できません','Could not queue test alert'))}finally{testButton.disabled=false}})};
 const observer=new MutationObserver(draw);observer.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 draw();update();
 return {update,read,dispose(){disposed=true;observer.disconnect()}};
};
