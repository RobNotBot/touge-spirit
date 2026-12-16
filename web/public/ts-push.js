self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
 let msg={};
 try{msg=event.data?.json()||{}}catch{}
 const link=/^#[a-z0-9-]+$/i.test(msg.link||'')?msg.link:'#perfil';
 event.waitUntil(self.registration.showNotification(msg.title||'Touge Spirit',{
  body:msg.body||'Abre la campana para ver tus novedades.',
  tag:msg.id||'touge-spirit',icon:'/img/apple-touch-icon.png',data:{link}
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil((async()=>{
  const url=new URL('/'+event.notification.data.link,self.location.origin).href;
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const win of windows){
   if(new URL(win.url).origin!==self.location.origin)continue;
   try{await win.focus();await win.navigate(url);return}catch{}
  }
  await self.clients.openWindow(url);
 })());
});