import { createServer } from 'node:http'
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { quotes, calendar, history, minutes, stamp, period, active, codes } from './market.mjs'
import { createWatchlist } from './watchlist.mjs'
import { createClose } from './close.mjs'
import { createSecurities } from './security.mjs'
import { createVolume } from './volume.mjs'
import { createFlow } from './flow.mjs'
import { createDividends, dividendPool } from './dividends.mjs'
import { createAccess,sendHtml } from './access.mjs'
import { report, csv } from './analysis.mjs'
import { createAlerts,deviceId } from './alerts.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
for (const dir of ['data','reports']) mkdirSync(dir,{recursive:true})
const port=Number(process.env.ETF_PORT || 8765)
const once=process.argv.includes('--once')
const cloud=process.env.ETF_ORIGIN
const now=()=>stamp()
const today=()=>now().slice(0,10)
const load=k=>{
  const file='data/'+k+'.json'
  return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null
}
function atomic(file,s) {
  const tmp=file+'.'+process.pid+'.tmp'
  writeFileSync(tmp,s,{mode:0o600})
  renameSync(tmp,file)
}
const save=(k,v)=>atomic('data/'+k+'.json',JSON.stringify(v))
const access=cloud?createAccess({origin:cloud,load,save}):null
const watchlist=createWatchlist({load,save})
const closingReports=createClose({load,save})
const securities=createSecurities()
const volume=createVolume({load,save})
const flow=createFlow({load,save,tracked:()=>[...codes,...dividendPool.map(x=>x.code),...watchlist.items().map(x=>x.code)]})
const dividends=createDividends({load,save})
const modules=new Map([
  ['/charts.mjs','node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.mjs'],
  ['/indicators.mjs','web/indicators.mjs'],
  ['/charts-license.txt','node_modules/lightweight-charts/LICENSE']
])
const streams=new Map()
function sendToBrowser(id,events,now){
  for(const res of streams.get(id)??[]){
    if(res.sessionActive&&!res.sessionActive()){res.end();continue}
    if(!res.destroyed)res.write('data: '+JSON.stringify({events,now})+'\n\n')
  }
}
const alerts=createAlerts({load,save,origin:cloud,onEvents:sendToBrowser,watchItems:watchlist.items})
const watchView=()=>watchlist.view(alerts.metrics,now())
let cal=load('calendar'), q=load('quotes'), h=load('history'), m=load('minutes'), record=load('record')
let qError='', hError='', fetching, syncing, minuteFetch, calFetch
let lastAttempt=0,lastHistory=0,lastMinute=0,lastCal=0
const phase=()=>period(now(),cal)
const views=()=>[false,true].map(core=>{
  const v=report(q,h,m,record,core)
  return {...v,csv:csv(v,q.day)}
})
function snapshot(){
  if(!q) return null
  return {day:q.day,at:q.at,now:now(),phase:phase(),providers:q.providers,qError,
    histAt:h?.at,issues:[...h?.issues??[],hError].filter(Boolean),views:views()}
}
function html(model) {
  const read=file=>readFileSync(file,'utf8')
  return read('web/index.html').replace('/* STYLE */',()=>read('web/app.css'))
    .replace('<!-- SIGN OUT -->',()=>!model&&cloud?'<form action="./logout" method="post"><button type="submit">退出登录</button></form>':'')
    .replace('<!-- APP LINKS -->',()=>model?'':'<link rel="manifest" href="./manifest.webmanifest"><link rel="apple-touch-icon" href="./icon.png">')
    .replace('/* SNAPSHOT */',()=>JSON.stringify(model).replaceAll('<','\\u003c'))
    .replace('/* ALERTS */',()=>model?'':read('web/alerts.js'))
    .replace('/* WATCHLIST */',()=>model?'':read('web/watchlist.js'))
    .replace('/* CLOSE */',()=>model?'':read('web/close.js'))
    .replace('/* SECURITY */',()=>model?'':read('web/security.js'))
    .replace('/* VOLUME */',()=>model?'':read('web/volume.js'))
    .replace('/* FLOW */',()=>model?'':read('web/flow.js'))
    .replace('/* DIVIDENDS */',()=>model?'':read('web/dividends.js'))
    .replace('/* SCRIPT */',()=>read('web/app.js'))
}
function archive() {
  if (!q) return
  const s=snapshot(), base='reports/'+q.day
  atomic(base+'.html',html(s))
  atomic(base+'.csv',s.views[0].csv)
  console.log(now(),'报表',base,s.views[0].n,'只',s.views[0].amount/1e8,'亿元')
}
function capture() {
  if(!q || q.day!==today() || !active(phase())) return
  const key=now().slice(11,16).replace(':','')
  if(key<'0930') return
  if(record?.day!==q.day) record={day:q.day,values:{}}
  if(m?.day!==q.day) m={day:q.day,values:{}}
  const values={}
  for(const r of q.rows){
    const age=Date.now()-Date.parse(r.time.replace(' ','T')+'+08:00')
    const sourceKey=r.time.slice(11,16).replace(':','')
    if(age<=90000 && r.net!==null) values[r.code]=Math.round(r.net)
    if (age<=90000 && sourceKey>='0930' && sourceKey<='1500' && (sourceKey<='1130'||sourceKey>='1300')) {
      const ts=m.values[r.code]??={}
      ts[sourceKey]=Math.max(ts[sourceKey]??0,r.amount)
    }
  }
  record.values[key]=values
  save('record',record)
}
function refreshCalendar() {
  if(calFetch || (cal?.day===today() && cal.previous) || Date.now()-lastCal<15*60000) return calFetch
  lastCal=Date.now()
  calFetch=calendar().then(x=>{cal=x;save('calendar',x)}).catch(e=>console.warn('交易日历',e.message))
    .finally(()=>calFetch=null)
  return calFetch
}
function refreshHistory() {
  if(syncing) return syncing
  lastHistory=Date.now()
  syncing=history(h).then(x=>{
    h=x
    save('history',h)
    hError=''
  }).catch(e=>{hError='份额更新失败，保留已有数据';console.warn(now(),hError,e.message)})
    .finally(()=>{syncing=null})
  return syncing
}
function refreshMinutes() {
  if(minuteFetch || !q) return minuteFetch
  const day=q.day
  lastMinute=Date.now()
  minuteFetch=minutes(day).then(values=>{
    if(!Object.keys(values).length || day!==q.day) return
    const old=m?.day===day?m.values:{}
    for(const [code,ts] of Object.entries(values)) {
      const cached=old[code]??={}
      for (const [k,v] of Object.entries(ts)) cached[k]=active(phase())?Math.max(cached[k]??0,v):v
    }
    m={day,values:old}
    save('minutes',m)
  }).catch(e=>console.warn('分时',e.message)).finally(()=>minuteFetch=null)
  return minuteFetch
}
async function collectQuotes(){
  const finishWatch=watchlist.collect()
  let base=[]
  try{
    const x=await quotes(body=>flow.ingest(body,now()),flow.extraSymbols(now()))
    if(q && x.day<q.day) throw Error('行情日期回退')
    q=x
    base=x.rows
    save('quotes',x)
    qError=''
    capture()
  }catch(e){qError='宽基行情获取失败，正在显示上一次成功的数据';console.warn(now(),qError,e.message)}
  const rows=new Map(base.map(x=>[x.code,x]))
  try{
    for(const x of await finishWatch(base))rows.set(x.code,x)
  }catch(e){console.warn('自选采集失败',e.message)}
  try{
    alerts.check({day:today(),rows:[...rows.values()]},phase(),now())
  }catch(e){console.error('提醒处理失败',e.message)}
}
function refreshQuotes(){
  if(fetching) return fetching
  lastAttempt=Date.now()
  fetching=collectQuotes().finally(()=>fetching=null)
  return fetching
}
async function initial(){
  const close=Promise.resolve(refreshCalendar()).then(()=>Promise.all([
    closingReports.tick(now(),cal),volume.tick(now(),cal),flow.tick(now(),cal),dividends.tick(now(),cal)
  ]))
  await Promise.all([once?close:null,refreshHistory(),refreshQuotes().then(refreshMinutes)])
  archive()
}
let lastPhase=''
async function tick(){
  refreshCalendar()
  closingReports.tick(now(),cal)
  volume.tick(now(),cal)
  flow.tick(now(),cal)
  dividends.tick(now(),cal)
  const p=phase(), changed=p!==lastPhase
  lastPhase=p
  const t=now().slice(11,16)
  const closing=p==='已收盘' && t<'16:20'
  const interval=active(p)?15000:closing?120000:15*60000
  const needsQuote = changed || Date.now()-lastAttempt>=interval
  const needsHistory = Date.now()-lastHistory>=(p==='已收盘' || p==='盘前' ? 30 : 60)*60000
  if (!needsQuote && !needsHistory) return
  const tasks=[]
  if(needsHistory) tasks.push(refreshHistory())
  if(needsQuote) {
    await refreshQuotes()
    if(changed || m?.day!==q?.day || ((active(p) || closing) && Date.now()-lastMinute>=(active(p)?5:30)*60000)) tasks.push(refreshMinutes())
  }
  await Promise.all(tasks)
  if(!active(p) || changed || needsHistory) archive()
}
const app=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host))return sendHtml(res,403,'<p>无效的访问地址。</p>')
  const id=req.headers['x-etf-device']
  function json(status,v){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(v))}
  try {
    // The proxy adds a prefix so releases predating the login form fail closed.
    const routed=cloud&&req.url.startsWith('/_site/')
    if(routed)req.url=req.url.slice(6)
    const path=req.url.split('?')[0]
    const health=!routed&&req.url==='/health'&&req.method==='GET'
    if(access&&!health&&!await access.allow(req,res,path))return
    if(['GET','HEAD'].includes(req.method)&&['/','/index.html'].includes(path)){
      sendHtml(res,200,html(null))
    }else if(req.method==='GET' && modules.has(req.url)){
      const type=req.url.endsWith('.mjs')?'text/javascript':'text/plain'
      res.writeHead(200,{'Content-Type':type+'; charset=utf-8'}).end(readFileSync(modules.get(req.url)))
    }else if(req.method==='GET' && /^\/api\/security\/(?:sh|sz)?\d{6}$/.test(req.url)){
      try{
        const result=await securities.view(req.url.split('/').at(-1),active(phase()))
        if(result)json(200,{...result,now:now(),phase:phase()})
        else json(404,{error:'不支持该证券代码'})
      }catch{json(503,{error:'暂时无法获取该证券的报价，请稍后刷新'})}
    }else if(req.method==='GET' && ['/sw.js','/manifest.webmanifest','/icon.png'].includes(req.url)){
      const type={'/sw.js':'text/javascript; charset=utf-8','/manifest.webmanifest':'application/manifest+json','/icon.png':'image/png'}
      res.writeHead(200,{'Content-Type':type[req.url]}).end(readFileSync('web'+req.url))
    }else if(req.method==='GET' && req.url==='/api/events' && deviceId(id)){
      // Keep the device identifier in a request header rather than the URL.
      const clients=streams.get(id)??new Set()
      if(clients.size>=8||(!streams.has(id)&&streams.size>=60))return res.writeHead(429).end()
      streams.set(id,clients)
      clients.add(res)
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'})
      res.write(': ready\n\n')
      const heartbeat=setInterval(()=>{
        if(res.sessionActive&&!res.sessionActive())res.end()
        else res.write(': ping\n\n')
      },20000)
      res.on('close',()=>{
        clearInterval(heartbeat)
        clients.delete(res)
        if(!clients.size)streams.delete(id)
      })
    }else if(req.method==='GET' && req.url==='/api/dividends'){
      json(200,dividends.view(now(),cal))
    }else if(req.method==='GET' && /^\/api\/flow(?:\?day=\d{4}-\d\d-\d\d|\/(?:sh|sz)?\d{6})?$/.test(req.url)){
      const result=await flow.view(now(),cal,path.split('/')[3],req.url.split('=')[1])
      json(result?200:404,result??{error:'不支持该证券代码'})
    }else if(req.method==='GET' && /^\/api\/volume(?:\?day=\d{4}-\d\d-\d\d)?$/.test(req.url)){
      json(200,volume.view(now(),cal,req.url.split('=')[1]))
    }else if(req.method==='GET' && /^\/api\/close(?:\?day=\d{4}-\d\d-\d\d)?$/.test(req.url)){
      const day=req.url.split('=')[1]
      const result=closingReports.view(now(),cal,day)
      json(day&&!result.report?404:200,result)
    }else if(req.method==='GET' && req.url==='/api/state'){
      const s=snapshot()
      if(s && deviceId(id)){s.alerts=alerts.view(id);s.watchlist=watchView()}
      json(200,s)
    }else if(req.method==='POST' && ['/api/alerts','/api/watchlist'].includes(req.url) && deviceId(id) && req.headers['x-etf-watch']==='1'){
      if(cloud && req.headers.origin!==new URL(cloud).origin) return res.writeHead(403).end()
      let body=''
      for await(const chunk of req){body+=chunk;if(body.length>6000) return res.writeHead(413).end()}
      try{
        const input=JSON.parse(body)
        if(req.url==='/api/alerts')json(200,await alerts.update(id,input))
        else if(input.action==='search'){
          if(typeof input.query!=='string') throw Error('请输入证券代码或名称')
          json(200,{hits:await watchlist.lookup(input.query)})
        }else{
          await watchlist.change(input)
          if(input.action==='remove')alerts.forget(input.code,codes.includes(input.code))
          json(200,watchView())
        }
      }
      catch(e){json(400,{error:e.message})}
    }else if(health){
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({app:'etf-watch',day:q?.day,at:q?.at}))
    }else if(!cloud && req.method==='POST' && req.url==='/api/stop' && req.headers['x-etf-watch']==='1'){
      archive()
      res.writeHead(200).end('stopped',()=>process.exit(0))
    }else if(!cloud && req.method==='POST' && req.url==='/api/refresh' && req.headers['x-etf-watch']==='1'){
      if(Date.now()-lastAttempt>=12000) await refreshQuotes()
      if(Date.now()-lastHistory>=5*60000) refreshHistory().then(archive)
      if(Date.now()-lastMinute>=60000) refreshMinutes().then(archive)
      archive()
      const s=snapshot()
      if(s && deviceId(id)){s.alerts=alerts.view(id);s.watchlist=watchView()}
      json(200,s)
    }else sendHtml(res,404,'<p>页面不存在，请返回看板首页。</p>')
  }catch(e){
    console.error('请求处理失败',e.code||e.name)
    if(!res.headersSent)sendHtml(res,500,'<p>请求失败，请稍后重新打开看板。</p>')
    else res.end()
  }
})
if(once){
  await initial()
  if(!q || qError) process.exitCode=1
}else{
  app.on('error',e=>{console.error(e.message);process.exitCode=1})
  app.listen(port,'127.0.0.1',async()=>{
    console.log('http://127.0.0.1:'+port)
    await initial()
    lastPhase=phase()
    setInterval(()=>tick().catch(console.error),1000)
  })
}
