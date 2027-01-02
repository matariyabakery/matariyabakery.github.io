import webpush from "npm:web-push@3.6.7";
const URL_BASE=Deno.env.get("SUPABASE_URL")!;
const KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const reply=(status:number)=>new Response(null,{status,headers:{"Cache-Control":"no-store"}});
async function rpc(token:string,action:string,fields:Record<string,unknown>={}){
 const r=await fetch(URL_BASE+"/rest/v1/rpc/mb_notice_server",{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json"},body:JSON.stringify({p:{token,action,...fields}})});
 if(!r.ok)throw Error("rpc");
 const data=await r.json();if(data?.error)throw Error("denied");return data;
}
function endpointOK(endpoint:string){
 try{const u=new URL(endpoint);return u.protocol==="https:"&&!u.port&&!u.username&&!u.password&&!u.hash&&/^(web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(u.hostname)}catch{return false}
}
Deno.serve(async req=>{
 if(req.method!=="POST")return reply(405);
 const token=req.headers.get("x-mb-notice-token")||"";
 if(!/^[a-f0-9-]{36}$/.test(token))return reply(403);
 try{
 const state=await rpc(token,"claim");
 if(state.bootstrap){const keys=webpush.generateVAPIDKeys();await rpc(token,"keys",keys);return reply(204)}
 const jobs=state.jobs||[];
 for(const job of jobs){
  if(!endpointOK(job.subscription.endpoint))continue;
  try{
   await webpush.sendNotification(job.subscription,JSON.stringify({count:job.ids.length,role:job.role,lang:job.lang,test:job.test===true,stamp:state.stamp}),{vapidDetails:{subject:"https://matariyabakery.pages.dev/",publicKey:state.publicKey,privateKey:state.privateKey},TTL:120,urgency:"normal",topic:"mb-reservations",timeout:5000});
   await rpc(token,"sent",{device:job.device,instance:job.instance,ids:job.ids,test:job.test===true});
  }catch(e){if([404,410].includes(Number(e?.statusCode)))await rpc(token,"gone",{device:job.device,instance:job.instance});}
 }
 return reply(204);
 }catch{return reply(403)}
});
