import webpush from "npm:web-push@3.6.7";
const url=Deno.env.get("SUPABASE_URL")!;
const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
async function rpc(name:string,args:unknown){
 const r=await fetch(url+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"content-type":"application/json"},body:JSON.stringify(args)});
 if(!r.ok)throw Error(name);
 return r.status===204?null:await r.json();
}
function request(endpoint:string,keys:object,payload:object,pair:any){
 return webpush.generateRequestDetails({endpoint,keys},JSON.stringify(payload),{TTL:3600,urgency:"high",vapidDetails:{subject:"https://touge-spirit.vercel.app/",...pair}});
}
Deno.serve(async req=>{
 if(req.method!=="POST")return new Response(null,{status:405});
 const ticket=(await req.json().catch(()=>null))?.ticket;
 if(typeof ticket!=="string"||!/^[a-f0-9-]{36}$/.test(ticket))return new Response(null,{status:403});
 try{
 const batch=await rpc("ts_push_batch",{p_ticket:ticket,p_pair:webpush.generateVAPIDKeys()});
 if(!batch)return new Response(null,{status:403});
 if(!batch.items.length){
 const check=request("https://fcm.googleapis.com/fcm/send/selftest",{p256dh:webpush.generateVAPIDKeys().publicKey,auth:"AAAAAAAAAAAAAAAAAAAAAA"},{test:true},batch.pair);
 if(!check.body.length)throw Error("encryption");
 }
 await Promise.all(batch.items.map(async (d:any)=>{
 let status=0;
 try{
 const dest=new URL(d.endpoint);
 if(dest.protocol!=="https:"||dest.username||dest.password||dest.port||!(/^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/.test(dest.hostname)))throw Error();
 const msg=request(d.endpoint,d.keys,d.pending,batch.pair);
 const out=await fetch(dest,{method:"POST",headers:msg.headers,body:msg.body,redirect:"error",signal:AbortSignal.timeout(9000)});
 status=out.status;await out.body?.cancel();
 }catch{}
 await rpc("ts_push_finish",{p_device:d.id,p_event:d.pending.id,p_status:status});
 }));
 return Response.json({processed:batch.items.length});
 }catch(e){return Response.json({error:e instanceof Error&&e.message.startsWith("ts_push_")?e.message:"dispatch"},{status:500})}
});