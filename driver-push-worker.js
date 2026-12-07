const driverPage=new URL("driver-dispatch.html",self.registration.scope).href;

function isDriverPage(client){
  const url=new URL(client.url);
  return url.origin+url.pathname===driverPage&&!url.searchParams.has("preview");
}

self.addEventListener("push",event=>{
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const appVisible=windows.some(client=>isDriverPage(client)&&client.visibilityState==="visible");
    const messageId=event.data?.json()?.messageId;
    await self.registration.showNotification("Driver Transfers",{
      body:"New message in Team Chat",
      silent:appVisible,
      icon:"driver-transfers-192.png",
      tag:messageId?"team-chat-"+messageId:"team-chat"
    });
  })());
});

self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const app=windows.find(isDriverPage);
    if(app)await app.focus();
    else await self.clients.openWindow(driverPage);
  })());
});
