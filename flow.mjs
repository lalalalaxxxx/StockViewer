import { request, stamp, period, codes } from './market.mjs'
import { securitySymbol } from './security.mjs'

const market=['1.000001','0.399001']
const ref='https://data.eastmoney.com/zjlx/dpzjlx.html'
const base='https://push2.eastmoney.com/api/qt/'
const groups=['main','small','medium','large','super']
const dateMs=s=>Date.parse(s.replace(' ','T')+'+08:00')
const num=v=>Number.isFinite(v)||typeof v==='string'&&/^-?\d+(\.\d+)?$/.test(v)&&Number.isFinite(+v)?+v:null
const gross=v=>{
  const n=num(v)
  return n!=null&&n>=0?n:null
}
const sum=values=>values.every(Number.isFinite)?values.reduce((a,b)=>a+b,0):null
const fields='f12,f13,f14,f62,f66,f72,f78,f84,f64,f65,f70,f71,f76,f77,f82,f83,f124,f6'
const snapshotUrl=ids=>base+'ulist.np/get?fltt=2&secids='+ids.join(',')+'&fields='+fields
const complete=r=>['main','small'].every(k=>Number.isFinite(r?.buy?.[k])&&Number.isFinite(r?.sell?.[k]))
const newer=(a,b)=>!b||a.day>b.day||a.day===b.day&&a.time>=b.time&&(complete(a)||!complete(b))

export function flowIds(code){
  if(!code)return market
  const symbol=securitySymbol(code)
  return symbol?[(symbol.startsWith('sh')?'1.':'0.')+symbol.slice(2)]:null
}

// Eastmoney's two quote endpoints number the same order-size fields differently.
// Keep all amounts in yuan. A missing component invalidates its sum, not other sizes.
export function readSnapshot(body,ids,now){
  const single=body?.data?.f57!=null
  const rows=single?[body.data]:body?.data?.diff
  if(!Array.isArray(rows)||single&&ids.length!==1)return null
  const parts=ids.map(id=>{
    const r=rows.find(r=>single?r.f57===id.slice(2):r.f13+'.'+r.f12===id)
    const time=num(single?r?.f86:r?.f124)
    if(!time||time<1e9||time*1000>dateMs(now)+60000)return null
    const at=stamp(time*1000)
    if(at.slice(11,16)<'09:30')return null
    const part={at}
    const starts=single?[138,141,144,147]:[64,70,76,82]
    for(const [i,k] of ['super','large','medium','small'].entries()){
      const n=starts[i],buy=gross(r['f'+n]),sell=gross(r['f'+(n+1)]),net=num(r['f'+(n+2)])
      part[k]={buy,sell,net:net??(ids.length===1&&buy!=null&&sell!=null?buy-sell:null)}
    }
    part.main={buy:sum([part.super.buy,part.large.buy])??(single?gross(r.f135):null),
      sell:sum([part.super.sell,part.large.sell])??(single?gross(r.f136):null),
      net:num(single?r.f137:r.f62)??sum([part.super.net,part.large.net])}
    if(part.main.buy!=null&&part.main.sell!=null)part.main.net??=part.main.buy-part.main.sell
    return part
  })
  if(!parts.every(Boolean))return null
  const times=parts.map(p=>p.at).sort()
  if(times[0].slice(0,10)!==times.at(-1).slice(0,10)||dateMs(times.at(-1))-dateMs(times[0])>90000)return null
  const row={day:times[0].slice(0,10),time:times[0].slice(11),buy:{},sell:{}}
  for(const k of groups){
    row[k]=sum(parts.map(p=>p[k].net))
    for(const side of ['buy','sell'])row[side][k]=sum(parts.map(p=>p[k][side]))
  }
  return row.main==null||row.small==null?null:row
}

export function readFlows(body,id,now,daily){
  const data=body?.data
  if(!Array.isArray(data?.klines)||data.market+'.'+data.code!==id)return []
  const result=new Map()
  for(const line of data.klines){
    if(typeof line!=='string')continue
    const [key,...values]=line.split(',')
    if(!(daily?/^\d{4}-\d\d-\d\d$/:/^\d{4}-\d\d-\d\d \d\d:\d\d$/).test(key))continue
    const day=key.slice(0,10),time=key.slice(11)
    if(!Number.isFinite(Date.parse(day))||day>now.slice(0,10))continue
    if(daily){
      if(day===now.slice(0,10)&&now.slice(11,16)<'15:01')continue
    }else{
      if(!(time>='09:30'&&time<='11:30'||time>='13:00'&&time<='15:00'))continue
      // Intraday times label the end of each minute. Values are cumulative.
      if(!(dateMs(key+':00')<=dateMs(now)+60000))continue
    }
    const r={day}
    if(!daily)r.time=time+':00'
    groups.forEach((k,i)=>r[k]=num(values[i]))
    if(r.main!=null&&r.small!=null)result.set(key,r)
  }
  return [...result.keys()].sort().map(k=>result.get(k))
}

function seriesURL(ids,daily){
  const endpoint=daily?'https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=60&klt=101':
    base+'stock/fflow/kline/get?lmt=0&klt=1'
  const extra=daily?',f57,f58,f59,f60,f61,f62,f63,f64,f65':''
  return endpoint+'&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56'+extra+'&secid='+ids.join('&secid2=')
}
async function snapshot(get,ids,now){
  const read=async url=>readSnapshot(await get(url,ref,'json',4000),ids,now)
  const data=await read(snapshotUrl(ids)).catch(()=>null)
  if(complete(data)||ids.length!==1)return data
  const fallback=await read(base+'stock/get?secid='+ids[0]+'&fields=f57,f86,f135,f136,f137,f138,f139,f140,f141,f142,f143,f144,f145,f146,f147,f148,f149').catch(()=>null)
  return fallback&&(!data||fallback.day>data.day||fallback.day===data.day&&complete(fallback))?fallback:data
}

function merge(data,quote,minutes,history){
  const days=new Map(data.days.map(r=>[r.day,r]))
  for(const row of history){
    if(!days.get(row.day)?.buy)days.set(row.day,row)
  }
  if(quote&&newer(quote,data.quote)){
    data.quote=quote
    if(quote.time>='15:00:00')days.set(quote.day,quote)
  }
  const end=minutes.at(-1),previous=data.minutes.at(-1)
  if(end&&(!previous||end.day+end.time>=previous.day+previous.time)){
    data.minutes=minutes.filter(r=>r.day===end.day)
  }
  data.days=[...days.keys()].sort().slice(-250).map(k=>days.get(k))
}

export function flowView(data,now,cal,day){
  const days=data.days.filter(r=>r.day<=(day||now.slice(0,10))).slice(-60)
  let current=days.at(-1)??null
  if(day&&current?.day!==day)current=null
  if(!day){
    const m=data.minutes.at(-1),q=data.quote
    // Prefer the last same-day two-sided quote. Newer minute totals are
    // shown separately, never combined with gross legs from an older time.
    const latest=!q||m&&m.day>q.day?m:q
    if(latest&&(!current||latest.day>current.day))current=latest
  }
  const closed=!!current&&current===days.at(-1)
  const minutes=!day&&current&&data.minutes.at(-1)?.day===current.day?data.minutes:[]
  const phase=period(now,cal),today=now.slice(0,10)
  const beforeOpen=['休市','盘前','开盘竞价'].includes(phase)
  const target=beforeOpen?(cal?.day===today?cal.previous:null):today
  const delayed=!day&&!!current&&(
    target&&current.day<target||!closed&&(
      current.day<today||phase==='已收盘'||phase==='午间休市'&&current.time<'11:28:00'||
      phase==='交易时段'&&dateMs(now)-dateMs(current.day+' '+current.time)>180000))
  return {current,closed,delayed,minutes,days}
}

export function createFlow({load,save,get=request,tracked=()=>[]}){
  const empty=()=>({days:[],minutes:[],quote:null})
  const marketState={data:load('market-flow')??empty()}
  const securities=new Map()
  // Keep the last complete two-sided snapshot for the tracked pool. A failed
  // or partial batch must never turn one instrument into another or zero it out.
  const cached=load('security-flows')??{}
  let batchTask,nextBatch=0,batchPhase=''
  function keep(code,quote){
    if(!complete(quote)||!newer(quote,cached[code])||cached[code]?.day===quote.day&&cached[code].time===quote.time)return false
    cached[code]=quote
    return true
  }
  function persist(){
    try{save('security-flows',cached)}catch(e){console.warn('证券资金存档',e.message)}
  }
  // Use spare space in the regular ETF quote batch for the least recently
  // updated stocks. Leave room for both market indices and avoid duplicates.
  let offset=0
  function extraSymbols(now){
    const ms=dateMs(now),limit=50-codes.length-market.length
    const pool=[...new Set(tracked())].filter(c=>!codes.includes(c))
    if(!pool.length||limit<=0)return []
    const order=pool.slice(offset).concat(pool.slice(0,offset))
    offset=(offset+limit)%pool.length
    return order.filter(c=>{
      const r=cached[c]
      return !r||ms-dateMs(r.day+' '+r.time)>=60000
    }).slice(0,limit).flatMap(c=>flowIds(c)??[])
  }
  function ingestSecurities(body,now,targets){
    const diff=body?.data?.diff
    if(!Array.isArray(diff))return
    let changed=false
    for(const r of diff){
      const code=r?.f12
      if(!targets.has(code)&&!securities.has(code))continue
      const ids=flowIds(code)
      if(!ids||ids[0]!==r.f13+'.'+code)continue
      const quote=readSnapshot({data:{diff:[r]}},ids,now)
      if(!complete(quote))continue
      const entry=securities.get(code)
      if(entry)merge(entry.data,quote,[],[])
      if(targets.has(code)&&keep(code,quote))changed=true
    }
    if(changed)persist()
  }
  function batch(now,cal){
    const phase=period(now,cal),ms=dateMs(now),key=now.slice(0,10)+phase
    if(batchTask||key===batchPhase&&ms<nextBatch)return batchTask
    batchPhase=key
    const closing=phase==='已收盘'&&now.slice(11,16)<'16:00'
    nextBatch=ms+(phase==='交易时段'?60000:closing?120000:900000)
    const targets=new Set(tracked())
    let removed=false
    for(const code of Object.keys(cached)){
      if(!targets.has(code)){delete cached[code];removed=true}
    }
    if(removed)persist()
    const ids=[...targets].filter(code=>{
      const q=cached[code]
      return !q||ms-dateMs(q.day+' '+q.time)>=30000
    }).flatMap(code=>flowIds(code)??[])
    if(!ids.length)return
    const chunks=[]
    for(let i=0;i<ids.length;i+=50)chunks.push(ids.slice(i,i+50))
    batchTask=Promise.allSettled(chunks.map(async part=>{
      const body=await get(snapshotUrl(part),'https://quote.eastmoney.com/','json',5000)
      ingestSecurities(body,now,targets)
    })).finally(()=>{
      batchTask=null
      if(phase==='交易时段'&&[...targets].some(c=>!cached[c]||cached[c].day<now.slice(0,10)))
        nextBatch=ms+30000
    })
    return batchTask
  }
  function ingest(body,now){
    ingestSecurities(body,now,new Set(tracked()))
    const quote=readSnapshot(body,market,now)
    if(!quote)return
    const data=marketState.data
    if(data.quote&&quote.day+quote.time<=data.quote.day+data.quote.time)return
    merge(data,quote,[],[])
    try{save('market-flow',data)}catch(e){console.warn('资金流向存档',e.message)}
  }
  async function collect(state,ids,now,cal,ms){
    const daily=ms>=(state.nextDaily??0)
    const minute=ms>=(state.nextMinute??0)
    if(minute)state.nextMinute=ms+60000
    const series=async daily=>readFlows(await get(seriesURL(ids,daily),ref,'json',5000),ids[0],now,daily)
    const previous=state.data.quote
    const fresh=complete(previous)&&ms-dateMs(previous.day+' '+previous.time)<30000
    const [quote,minutes,history]=await Promise.all([
      fresh?null:snapshot(get,ids,now).catch(()=>null),minute?series(false).catch(()=>[]):[],daily?series(true).catch(()=>[]):[]
    ])
    const data=state.data
    if(state!==marketState){
      const last=quote??previous
      if(period(now,cal)==='交易时段'&&(!complete(last)||ms-dateMs(last.day+' '+last.time)>180000))
        state.next=ms+15000
      if(quote&&tracked().includes(state.code)&&keep(state.code,quote))persist()
    }
    if(daily){
      const expected=period(now,cal)==='已收盘'?now.slice(0,10):cal?.previous
      state.nextDaily=ms+(history.length&&(!expected||history.at(-1).day>=expected)?3600000:120000)
    }
    if(!quote&&!minutes.length&&!history.length)return
    const before=state===marketState?JSON.stringify(data):''
    merge(data,quote,minutes,history)
    if(state===marketState&&before!==JSON.stringify(data))save('market-flow',data)
  }
  function refresh(state,ids,now,cal){
    if(state.pending)return state.pending
    const phase=period(now,cal),key=now.slice(0,10)+phase
    const ms=dateMs(now)
    if(state.key===key&&ms<state.next)return
    if(state.key!==key)state.nextDaily=state.nextMinute=0
    state.key=key
    const closing=phase==='已收盘'&&now.slice(11,16)<'16:00'
    const warming=!state.data.days.length||!state.data.quote
    state.next=ms+(phase==='交易时段'?60000:closing||warming?120000:900000)
    state.pending=collect(state,ids,now,cal,ms).catch(e=>console.warn('资金流向',e.message)).finally(()=>{state.pending=null})
    return state.pending
  }
  function tick(now,cal){
    const overall=refresh(marketState,market,now,cal),detail=batch(now,cal)
    if(overall||detail)return Promise.all([overall,detail])
  }
  async function view(now,cal,code,day){
    if(!code)return flowView(marketState.data,now,cal,day)
    const ids=flowIds(code)
    if(!ids)return null
    const state=securities.get(code)??{code,data:empty()}
    if(cached[code])merge(state.data,cached[code],[],[])
    securities.delete(code)
    securities.set(code,state)
    if(securities.size>64)securities.delete(securities.keys().next().value)
    await refresh(state,ids,now,cal)
    return flowView(state.data,now,cal)
  }
  return {tick,view,ingest,extraSymbols}
}
