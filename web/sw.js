self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('push',event=>{
  const {title,body,tag,watched}=event.data?.json()||{}
  event.waitUntil(self.registration.showNotification(title||'宽基雷达',{body,tag,data:{watched},icon:new URL('icon.png',self.registration.scope).href}))
})
self.addEventListener('notificationclick',event=>{
  event.notification.close()
  event.waitUntil((async()=>{
    const list=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const existing=list.find(c=>c.url.startsWith(self.registration.scope))
    const watched=event.notification.data?.watched
    if(existing){
      if(watched)existing.postMessage('open-watchlist')
      return existing.focus()
    }
    return self.clients.openWindow(self.registration.scope+(watched?'#watchlist':''))
  })())
})
