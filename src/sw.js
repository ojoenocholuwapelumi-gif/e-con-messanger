const CACHE_NAME='econ-app-shell-v18';
const APP_SHELL=[
  '/','/index.html','/premium.css','/ui.js','/manifest.webmanifest',
  '/social.js','/push.js','/app-install.js','/logo.png',
  '/icon-192.png','/icon-512.png','/icon-maskable-512.png','/apple-touch-icon.png'
];

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE_NAME);
    await Promise.allSettled(APP_SHELL.map(path=>cache.add(path)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys
      .filter(key=>key.startsWith('econ-app-shell-')&&key!==CACHE_NAME)
      .map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET')return;
  const url=new URL(request.url);
  if(url.origin!==self.location.origin)return;

  if(request.mode==='navigate'){
    event.respondWith((async()=>{
      try{
        const fresh=await fetch(request,{cache:'no-store'});
        const cache=await caches.open(CACHE_NAME);
        cache.put('/index.html',fresh.clone());
        cache.put('/',fresh.clone());
        return fresh;
      }catch(_){
        return (await caches.match('/index.html'))||
          (await caches.match('/'))||
          new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>E-CON</title><body style="margin:0;font-family:system-ui;background:#0a0f16;color:#eaf0fa;display:grid;place-items:center;min-height:100vh;padding:24px"><div style="text-align:center;max-width:360px"><img src="/logo.png" alt="" style="width:64px;height:64px;border-radius:20px;margin:0 auto 18px"><h2 style="margin:0 0 8px">You are offline</h2><p style="color:#9aa9c0;margin:0 0 20px">E-CON keeps your chats available. Reconnect to load new messages and media.</p><button onclick="location.reload()" style="background:#6d8cff;color:#081020;border:0;border-radius:12px;padding:12px 20px;font-weight:800">Retry connection</button></div></body>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
      }
    })());
    return;
  }

  if(['script','style','image','font','manifest'].includes(request.destination)||
     /\.(js|css|svg|webmanifest|png|jpg|webp)$/.test(url.pathname)){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE_NAME);
      const cached=await cache.match(request);
      try{
        const response=await fetch(request);
        if(response&&response.ok)cache.put(request,response.clone());
        return response;
      }catch(_){return cached||Response.error();}
    })());
  }
});

self.addEventListener('push',event=>{
  let payload={};
  try{payload=event.data?event.data.json():{};}
  catch(_){payload={title:'E-CON',body:event.data?event.data.text():'You have a new notification.'};}
  event.waitUntil(self.registration.showNotification(
    String(payload.title||'E-CON').slice(0,100),
    {
      body:String(payload.body||'You have a new notification.').slice(0,220),
      icon:'/logo.png',
      badge:'/logo.png',
      tag:String(payload.tag||'econ-notification'),
      renotify:true,
      vibrate:payload.type==='incoming_call'?[250,100,250,100,250]:undefined,
      requireInteraction:payload.type==='incoming_call',
      data:{
        url:typeof payload.url==='string'&&payload.url.startsWith('/')?payload.url:'/',
        type:payload.type||'notification',
        callId:payload.callId||null
      }
    }
  ));
});

self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const target=new URL(event.notification.data?.url||'/',self.location.origin).href;
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const window of windows){
      if(new URL(window.url).origin===self.location.origin){
        await window.focus();
        if('navigate'in window)await window.navigate(target);
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
