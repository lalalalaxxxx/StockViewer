import {createRequire} from 'node:module'
import {holders} from './analysis.mjs'
const require=createRequire(import.meta.url)
export const defaults={daily:2,fast:1,quick:0.8,scope:'all',enabled:true}
export const deviceId=v=>typeof v==='string' && /^[a-f0-9]{32}$/.test(v)
const ms=t=>Date.parse(t.replace(' ','T')+'+08:00')
const pct=n=>(n>0?'+':'')+n.toFixed(2)+'%'
export function settings(input) {
  if(!['all','core','watch'].includes(input?.scope) || typeof input.enabled!=='boolean') throw Error('提醒范围有误')
  const quick=input.quick??defaults.quick
  for(const n of [input.daily,input.fast,quick]) if(!Number.isFinite(n)||n<0.1||n>20) throw Error('阈值应在 0.1% 至 20% 之间')
  return {daily:input.daily,fast:input.fast,quick,scope:input.scope,enabled:input.enabled}
}
export function parseSubscription(sub) {
  const url=new URL(sub?.endpoint)
  const ok=['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com','push.apple.com','notify.windows.com','push.services.mozilla.com'].some(host=>url.hostname===host || url.hostname.endsWith('.'+host))
  if(!ok || url.protocol!=='https:' || url.port || url.username || url.password || url.href.length>2048) throw Error('当前设备的推送服务暂不支持')
  const {auth,p256dh}=sub.keys??{}
  if(!/^[\w-]{22}={0,2}$/.test(auth)||!/^[\w-]{87}=?$/.test(p256dh)) throw Error('订阅格式无效')
  return {endpoint:url.href,keys:{auth,p256dh}}
}

// Use only measured prices. Never derive a move from the opening or previous close.
function change(history,at,price,seconds,tolerance){
  let best=tolerance*1000+1,base
  for(const [t,v] of history){
    const d=Math.abs(at-t-seconds*1000)
    if(d<best){best=d;base=v}
  }
  return base?+((price/base-1)*100).toFixed(6):null
}
function movements(history,at,price){
  return {quick:change(history,at,price,60,12),fast:change(history,at,price,300,20)}
}
export function sample(book,q,phase,now) {
  if(phase!=='交易时段'||q.day!==now.slice(0,10)) return []
  const out=[]
  for(const row of q.rows){
    const at=ms(row.time), age=ms(now)-at, hhmm=row.time.slice(11,16)
    if(!row.time.startsWith(q.day) || !(age>=-15000 && age<=90000) || row.amount<=0 ||
       !((hhmm>='09:30'&&hhmm<='11:30')||(hhmm>='13:00'&&hhmm<='15:00'))) continue
    const history=book[row.code]??=[]
    if(history.length && history.at(-1)[0]>=at) continue
    while(history.length && history[0][0]<at-325000) history.shift()
    history.push([at,row.price])
    out.push({at,code:row.code,name:row.name,time:row.time,price:row.price,daily:row.pct,...movements(history,at,row.price)})
  }
  return out
}

export function evaluate(profile,moves,watch=new Map()) {
  const {config}=profile, alerts=[]
  if(!config.enabled) return alerts
  for(const r of moves){
    const watched=watch.has(r.code)
    if(watch.get(r.code)?.muted)continue
    if(!watched && (config.scope==='watch' || (config.scope==='core' && !holders[r.code]?.investment && !holders[r.code]?.asset))) continue
    const reasons=[]
    for(const key of watched?['quick','fast','daily']:['fast','daily']){
      const change=r[key]
      if(!Number.isFinite(change)) continue
      const limit=config[key]??defaults[key]
      for(const sign of [1,-1]){
        const id=r.code+'-'+key+'-'+sign
        const flag=profile.latches[id]??={armed:true,last:0}
        const move=change*sign
        if(move<limit*0.8) flag.armed=true
        if(move<limit || !flag.armed || r.at-flag.last<900000) continue
        flag.last=r.at
        flag.armed=false
        const label=key==='daily'?'当日':(key==='quick'?'1 分钟':'5 分钟')+(sign>0?'急拉':'急跌')
        reasons.push(label+' '+pct(change))
      }
    }
    if(reasons.length) alerts.push({id:r.code+'-'+r.at,code:r.code,time:r.time,name:r.name,text:reasons.join(' · '),price:r.price,watched})
  }
  return alerts
}

export function createAlerts({load,save,origin,onEvents=()=>{},watchItems=()=>[]}) {
  const state=load('watch-alerts')??{profiles:{},book:{}}
  for(const p of Object.values(state.profiles)) p.config={...defaults,...p.config}
  let push,keys
  if(origin){
    push=require('web-push')
    keys=load('push-keys')
    if(!keys){keys=push.generateVAPIDKeys();save('push-keys',keys)}
    push.setVapidDetails(origin,keys.publicKey,keys.privateKey)
  }
  const persist=()=>save('watch-alerts',state)
  function view(id){
    const p=state.profiles[id]
    return {config:p?.config??defaults,registered:!!p,subscribed:!!p?.sub,publicKey:keys?.publicKey,
      issue:p?.issue,events:p?.events??[],day:state.day}
  }
  async function send(p,title,body,tag,watched=false){
    if(!p.sub||!push) return false
    const sub=p.sub
    try {
      await push.sendNotification(sub,JSON.stringify({title,body,tag,watched}),{TTL:120,urgency:'high',timeout:8500})
      if(p.sub===sub && p.issue){p.issue=null;persist()}
      return true
    } catch(e) {
      if(p.sub!==sub) return false
      if([404,410].includes(e.statusCode)) {delete p.sub;p.issue='订阅已失效，请重新开启系统通知'}
      else p.issue='推送服务暂时不可达，网页提醒仍可用'
      console.warn('Web Push',e.statusCode??e.code??'连接出错')
      persist()
      return false
    }
  }
  async function update(id,input){
    if(!deviceId(id)) throw Error('设备标识无效')
    let p=state.profiles[id]
    if(input.action==='test'){
      if(!p?.sub||!push) throw Error('请先开启系统推送')
      if(Date.now()-(p.tested??0)<30000) throw Error('请在 30 秒后重试')
      p.tested=Date.now()
      if(!await send(p,'宽基雷达 · 测试通知','通知通道已连接。这是一条测试消息。','etf-test')) throw Error(p.issue)
      return view(id)
    }
    if(!p && Object.keys(state.profiles).length>=50) throw Error('已达设备数量上限')
    const config=settings(input.config)
    const sub=input.subscription && push ? parseSubscription(input.subscription):null
    if(!p) p=state.profiles[id]={latches:{},events:[]}
    if(JSON.stringify(p.config)!==JSON.stringify(config)) p.latches={}
    p.config=config
    if(sub){
      for(const item of Object.values(state.profiles)) if(item.sub?.endpoint===sub.endpoint) delete item.sub
      p.sub=sub;p.issue=null
    }
    if(input.unsubscribe===true){delete p.sub;p.issue=null}
    persist()
    return view(id)
  }
  function check(q,phase,now){
    if(phase!=='交易时段'||q.day!==now.slice(0,10)) return
    if(state.day!==q.day){
      state.day=q.day;state.book={}
      for(const p of Object.values(state.profiles)){p.latches={};p.events=[]}
    }
    const moves=sample(state.book,q,phase,now)
    if(!moves.length)return
    const watch=new Map(watchItems().map(x=>[x.code,x]))
    for(const [id,p] of Object.entries(state.profiles)){
      const events=evaluate(p,moves,watch).sort((a,b)=>Number(b.watched)-Number(a.watched))
      if(!events.length) continue
      p.events=[...events,...p.events].slice(0,60)
      const title=events.length===1?'宽基雷达 · '+events[0].name:'宽基雷达 · '+events.length+' 只证券异动'
      const body=events.slice(0,3).map(e=>e.name+' '+e.code+' '+e.text).join('\n')
      if(p.sub) void send(p,title,body,'etf-'+events[0].id,events.some(e=>e.watched))
      onEvents(id,events,now)
    }
    persist()
  }
  function metrics(item,now){
    const history=state.book[item.code],at=ms(item.time)
    if(item.unavailable||!history?.length||history.at(-1)[0]!==at||Math.abs(ms(now)-at)>90000)return {}
    return movements(history,at,item.price)
  }
  function forget(code,keepBook){
    if(!keepBook) delete state.book[code]
    for(const p of Object.values(state.profiles))for(const key of Object.keys(p.latches)){
      if(key.startsWith(code+'-')&&(!keepBook||key.includes('-quick-')))delete p.latches[key]
    }
    persist()
  }
  return {view,update,check,metrics,forget}
}
