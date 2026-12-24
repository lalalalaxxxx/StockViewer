const etfAlerts=(()=>{
  const el=id=>document.getElementById(id)
  const panel=el('alertPanel'), toast=el('alertToast'), status=el('ruleStatus')
  const read=(k)=>{try{return localStorage.getItem('etf.watch.'+k)}catch{return null}}
  const store=(k,v)=>{try{localStorage.setItem('etf.watch.'+k,v)}catch{}}
  const device=read('device')||Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
  store('device',device)
  const headers={'X-ETF-Watch':'1','X-ETF-Device':device}
  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)
  const home=matchMedia('(display-mode: standalone)').matches||navigator.standalone
  const capable=window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
  let state,auto=false,timeout,localPush=read('localPush')==='1',lastSeen=read('seen')
  const seen=new Set(lastSeen?[lastSeen]:[])
  function popup(title,body) {
    clearTimeout(timeout)
    toast.querySelector('strong').textContent=title
    toast.querySelector('div').textContent=body
    toast.hidden=false
    timeout=setTimeout(()=>toast.hidden=true,18000)
  }
  function pushText(){
    const on=state.publicKey?state.subscribed:localPush
    const can=state.publicKey?capable:('Notification' in window && window.isSecureContext && !ios)
    el('pushOn').hidden=!can||(!home&&ios)
    el('pushOn').textContent=on?'关闭系统推送':'开启系统推送'
    el('tryPush').hidden=!on||!can
    let text='页面打开时可弹窗。'
    if(ios&&!home) text+='iPhone 请用 Safari 分享 → 添加到主屏幕，从主屏幕打开后开启系统推送。'
    else if(!can) text+='当前浏览器不支持系统推送。'
    else if(Notification.permission==='denied') text+='通知权限被拒绝，请在浏览器或系统设置中允许。'
    else if(!state.publicKey) text+='此服务仅支持页面打开时的通知。'
    else text+=on?'本设备已订阅系统推送，离开页面后也可接收。':'开启系统推送后，关掉网页也可接收。需要设备授权和浏览器推送服务可用。'
    el('pushNote').textContent=text+(state.issue?' '+state.issue:'')
  }
  function render(fill){
    if(fill){
      el('watchQuick').value=state.config.quick??0.8
      el('watchDay').value=state.config.daily
      el('watchFast').value=state.config.fast
      el('watchScope').value=state.config.scope
      el('watchOn').checked=state.config.enabled
    }
    el('bell').title=state.config.enabled?'已开启网页提醒':'提醒已暂停'
    pushText()
    const past=el('pastAlerts')
    past.replaceChildren()
    if(!state.events.length)past.textContent='尚无触发记录'
    for(const e of state.events){
      const p=document.createElement('p')
      p.textContent=e.time.slice(11)+'　'+e.name+'（'+e.code+'） '+e.text
      past.append(p)
    }
  }
  async function post(data){
    const r=await fetch('./api/alerts',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(15000)})
    const v=await r.json()
    if(!r.ok)throw Error(v.error||'暂时无法保存')
    state=v
    render(true)
    window.dispatchEvent(new CustomEvent('etf-rules',{detail:state}))
  }
  const guard=fn=>async e=>{
    e?.preventDefault()
    status.textContent='处理中…'
    try {await fn()}catch(err){status.textContent=err.message||'无法完成，请稍后再试'}
  }
  function receive(s) {
    if(!s.alerts) return
    const first=!state
    state=s.alerts
    el('bell').hidden=false
    if(!state.registered&&!auto){
      auto=true
      post({config:state.config}).catch(()=>{auto=false;el('pushNote').textContent='暂时无法注册提醒，正在重试。'})
    }
    if(first||panel.open)render(first)
    if(first&&state.subscribed&&capable)navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>{})
    if(s.phase==='交易时段')display(state.events,s.now)
  }
  function display(list,now){
    const newest=list[0]
    if(!newest||seen.has(newest.id)||!state?.config.enabled)return
    const from=list.findIndex(e=>e.id===lastSeen)
    lastSeen=newest.id;store('seen',lastSeen)
    const events=list.slice(0,from<0?60:from).filter(e=>!seen.has(e.id)&&Date.parse(now.replace(' ','T')+'+08:00')-Date.parse(e.time.replace(' ','T')+'+08:00')<=120000)
    for(const event of list)seen.add(event.id)
    if(!events.length)return
    const title='宽基雷达 · '+events.length+' 只证券异动'
    const body=events.slice(0,4).map(e=>e.name+' '+e.code+'　'+e.text+' · '+e.price+' 元').join('\n')
    if(!document.hidden)popup(title,body)
    if(localPush&&!state.publicKey&&'Notification' in window&&Notification.permission==='granted'){
      try{new Notification(title,{body,tag:'etf-'+newest.id})}catch{}
    }
  }
  let channel, retry
  function connection(up){
    const node=el('streamStatus')
    node.textContent=up?'提醒已连接':'提醒轮询中'
    node.classList.toggle('online',up)
  }
  async function listen(){
    if(channel)return
    const ctl=channel=new AbortController()
    let timeout
    try{
      const arm=()=>{clearTimeout(timeout);timeout=setTimeout(()=>ctl.abort(),45000)}
      arm()
      const r=await fetch('./api/events',{headers,signal:ctl.signal,cache:'no-store'})
      if(!r.ok||!r.headers.get('Content-Type')?.startsWith('text/event-stream'))throw Error('stream')
      const reader=r.body.getReader(), decoder=new TextDecoder()
      let tail=''
      while(true){
        const {done,value}=await reader.read()
        if(done)break
        arm();connection(true)
        tail+=decoder.decode(value,{stream:true})
        let pos
        while((pos=tail.indexOf('\n\n'))>=0){
          const frame=tail.slice(0,pos)
          tail=tail.slice(pos+2)
          if(frame.startsWith('data: ')){
            const payload=JSON.parse(frame.slice(6))
            display(payload.events,payload.now)
            window.dispatchEvent(new Event('etf-alert'))
          }
        }
      }
    }catch{}finally{
      clearTimeout(timeout);ctl.abort();channel=null;connection(false)
      clearTimeout(retry)
      retry=setTimeout(listen,8000)
    }
  }
  window.addEventListener('pagehide',()=>{channel?.abort();clearTimeout(retry)})
  window.addEventListener('pageshow',listen)
  window.addEventListener('online',listen)
  el('bell').onclick=()=>{status.textContent='';render(true);panel.showModal()}
  el('dismissPanel').onclick=()=>panel.close()
  el('hideToast').onclick=()=>toast.hidden=true
  el('tryToast').onclick=()=>{panel.close();popup('宽基雷达 · 测试弹窗','提醒功能正常。这是一条测试消息。')}
  const config=()=>({enabled:el('watchOn').checked,scope:el('watchScope').value,daily:+el('watchDay').value,fast:+el('watchFast').value,quick:+el('watchQuick').value})
  el('rules').onsubmit=guard(async()=>{
    await post({config:config()})
    status.textContent=state.config.enabled?'已保存。盘中将按当前阈值提醒。':'已暂停本设备的网页和系统提醒。'
  })
  el('pushOn').onclick=guard(async()=>{
    if(!el('rules').reportValidity())return
    const on=state.publicKey?state.subscribed:localPush
    if(!on && Notification.permission!=='granted' && await Notification.requestPermission()!=='granted') throw Error('未取得通知权限，网页弹窗仍可使用。')
    if(!state.publicKey){
      localPush=!on;store('localPush',localPush?'1':'0')
    }else if(on){
      await post({config:config(),unsubscribe:true})
      const reg=await navigator.serviceWorker.getRegistration('./')
      if(reg?.scope===new URL('./',location.href).href) await (await reg.pushManager.getSubscription())?.unsubscribe()
    }else{
      const reg=await navigator.serviceWorker.register('./sw.js',{scope:'./'})
      await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('推送组件启动超时，请重试')),12000))])
      const key=state.publicKey.replace(/-/g,'+').replace(/_/g,'/')
      const bytes=Uint8Array.from(atob(key+'='.repeat((4-key.length%4)%4)),c=>c.charCodeAt(0))
      let sub=await reg.pushManager.getSubscription()
      if(sub&&String(new Uint8Array(sub.options.applicationServerKey))!==String(bytes)){await sub.unsubscribe();sub=null}
      sub??=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes})
      await post({config:{...config(),enabled:true},subscription:sub.toJSON()})
    }
    pushText()
    status.textContent=on?'已关闭系统推送。':'已开启，请点击「测试推送」确认设备收得到。'
  })
  el('tryPush').onclick=guard(async()=>{
    if(!state.publicKey)new Notification('宽基雷达 · 测试通知',{body:'测试消息'})
    else await post({action:'test'})
    status.textContent='已提交测试通知，请检查设备通知栏。'
  })
  return {headers,receive,background:()=>localPush&&!state?.publicKey}
})()
