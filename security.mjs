import { pool, request, stamp } from './market.mjs'
import { venue, tencentRows } from './watchlist.mjs'

const benchmarks={
  '沪深300':'sh000300','上证50':'sh000016','中证500':'sh000905','中证1000':'sh000852',
  '科创50':'sh000688','创业板指':'sz399006','中证A500':'sh000510','深证100':'sz399330'
}
const indices=new Set([...Object.values(benchmarks),'sh000001','sz399001','sh000985'])
const track=new Map(Object.entries(pool).flatMap(([name,codes])=>codes.map(c=>[c,benchmarks[name]])))
const ref='https://gu.qq.com/'
const api='https://web.ifzq.gtimg.cn/appstock/app/'
const num=x=>x!=null&&String(x).trim()!==''&&Number.isFinite(+x)?+x:null
const price=x=>num(x)>0?+x:null
const timestamp=s=>s.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/,'$1-$2-$3 $4:$5:$6')
export function securitySymbol(code){
  if(indices.has(code))return code
  const prefix=venue(code)
  return prefix?prefix+code:null
}

export function readQuote(body,code){
  const symbol=securitySymbol(code)
  if(!symbol)return null
  const lines=new Map(body.trim().split(/\r?\n/).map(line=>[line.match(/^v_(\w+)="/)?.[1],line]))
  function fields(key){
    const a=lines.get(key)?.split('~')
    if(a?.[2]!==key.slice(2)||!a[1]||!/^\d{14}$/.test(a[30])||!price(a[3]))return null
    return a
  }
  const a=fields(symbol)
  if(!a)return null
  const kind=indices.has(code)?(a[61]==='ZS'?'指数':null):tencentRows(lines.get(symbol))[0]?.kind
  if(!kind)return null
  let benchmark=null
  const key=track.get(code)
  if(key&&kind==='ETF'){
    const index=fields(key)
    if(index?.[61]==='ZS'&&index[30].slice(0,8)===a[30].slice(0,8)){
      benchmark={code:key,name:index[1],pe:num(index[39])||null,time:timestamp(index[30])}
    }
  }
  return {symbol,kind,name:a[1],time:timestamp(a[30]),price:+a[3],pre:price(a[4]),open:price(a[5]),
    high:price(a[33]),low:price(a[34]),pct:num(a[32]),volume:num(a[6]),amount:num(a[35]?.split('/')[2]),
    turnover:num(a[38]),amplitude:num(a[43]),pe:kind==='ETF'?null:num(a[39])||null,
    pb:kind==='A股'?num(a[46])||null:null,benchmark}
}

// Bars use [date, open, close, high, low, volume in lots] throughout.
export function normalizeBars(raw){
  const rows=new Map()
  for(const [date,o,c,h,l,v] of raw){
    if(!/^\d{4}-\d\d-\d\d$/.test(date)||![o,c,h,l].every(price))continue
    if(+h<Math.max(+o,+c)||+l>Math.min(+o,+c))continue
    rows.set(date,[date,+o,+c,+h,+l,num(v)!=null&&+v>=0?+v:null])
  }
  return [...rows.values()].sort((a,b)=>a[0].localeCompare(b[0]))
}

function key(date,period){
  if(period==='week'){
    const d=new Date(date)
    d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7)
    return d.toISOString().slice(0,10)
  }
  return date.slice(0,period==='month'?7:4)
}
export function aggregate(rows,period){
  const out=[]
  for(const row of rows){
    const last=out.at(-1)
    if(!last||key(row[0],period)!==key(last[0],period)){out.push([...row]);continue}
    last[0]=row[0]
    last[2]=row[2]
    last[3]=Math.max(last[3],row[3])
    last[4]=Math.min(last[4],row[4])
    last[5]=last[5]==null||row[5]==null?null:last[5]+row[5]
  }
  return out
}

export function buildFrames(history,q){
  const day=history.day.slice()
  const date=q.time.slice(0,10)
  const current=normalizeBars([[date,q.open,q.price,q.high,q.low,q.volume]])[0]
  if(current&&q.volume>0){
    if(day.at(-1)?.[0]===date)day.pop()
    if(!day.length||day.at(-1)[0]<date)day.push(current)
  }
  // Rebuild the unfinished period from daily bars instead of adding today's
  // turnover to a weekly or monthly bar that already includes it.
  function combine(period){
    const base=history[period]
    const tail=aggregate(day,period)
    if(!base?.length||!tail.length)return base?.length?base:tail
    const start=key(tail.at(-1)[0],period)
    return [...base.filter(r=>key(r[0],period)<start),tail.at(-1)]
  }
  const month=combine('month')
  return {day,week:combine('week'),month,year:aggregate(month,'year')}
}

export function minuteBars(days,date){
  const feed=days.find(d=>d.date===date.replaceAll('-',''))
  const out=[]
  let cumulative=0,prev=''
  for(const line of feed?.data??[]){
    const [t,p,v]=line.split(/\s+/)
    if(!/^\d{4}$/.test(t)||t<=prev||t<'0930'||(t>'1130'&&t<'1300')||t>'1500'||!price(p))continue
    const n=num(v),volume=n!=null&&cumulative!=null&&n>=cumulative?n-cumulative:null
    out.push([date+' '+t.slice(0,2)+':'+t.slice(2),+p,+p,+p,+p,volume])
    cumulative=n
    prev=t
  }
  return out
}

async function historyFor(symbol,get){
  const load=async period=>{
    const res=await get(api+'kline/kline?param='+symbol+','+period+',,,640,',ref,'json',4700)
    return normalizeBars(res.data[symbol][period])
  }
  if(!symbol.startsWith('bj')){
    const [day,week,month]=await Promise.all(['day','week','month'].map(p=>load(p).catch(()=>[])))
    if(day.length)return {day,week,month,source:'腾讯行情'}
  }
  const data=await get('https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketData.getKLineData?symbol='+symbol+'&scale=240&ma=no&datalen=1970','https://finance.sina.com.cn/','json',4300)
  const day=normalizeBars(data.map(x=>[x.day,x.open,x.close,x.high,x.low,x.volume==null?null:x.volume/100]))
  if(!day.length)throw Error('暂无历史日线')
  return {day,source:'新浪日线、腾讯行情'}
}

export function createSecurities({get=request,now=Date.now}={}){
  const cache=new Map()
  async function refresh(code,symbol,entry,ms){
    const list=[symbol,track.get(code)].filter(Boolean).join(',')
    const q=readQuote(await get('https://qt.gtimg.cn/q='+list,ref,'gbk',4000),code)
    if(!q)throw Error('行情不可用')
    const date=q.time.slice(0,10)
    const update=!entry.history||entry.date!==date||ms-entry.historyAt>15*60000
    const [bars,minute]=await Promise.all([
      update?historyFor(symbol,get).catch(()=>null):null,
      get(api+'day/query?code='+symbol,ref,'json',4200)
        .then(x=>minuteBars(x.data[symbol].data,date)).catch(()=>[])
    ])
    if(bars){
      entry.history=bars
      entry.historyAt=ms
      entry.date=date
    }
    const hist=entry.history??{day:[],source:'腾讯行情'}
    const frames=buildFrames(hist,q)
    const warnings=[]
    if(!bars&&update)warnings.push(entry.history?'历史行情更新失败，沿用缓存':'历史行情暂缺')
    if(!symbol.startsWith('bj')&&hist.day.length&&(!hist.week?.length||!hist.month?.length))
      warnings.push('部分周期由可用日线合成，历史范围可能较短')
    if(!minute.length)warnings.push('当日分时数据暂缺')
    if(q.time.slice(0,10)!==stamp(ms).slice(0,10))warnings.push('最近行情日 '+date)
    if(frames.day.at(-1)?.[0]!==date)warnings.push('日线截至 '+(frames.day.at(-1)?.[0]??'暂无数据'))
    return {q,frames:{...frames,minute},source:hist.source,warnings}
  }
  async function view(code,live){
    const symbol=securitySymbol(code)
    if(!symbol)return null
    const ms=now()
    let entry=cache.get(code)
    if(!entry){
      if(cache.size>=40){
        const first=[...cache.keys()].find(k=>!cache.get(k).pending)
        if(!first)return null
        cache.delete(first)
      }
      entry={}
      cache.set(code,entry)
    }
    if(entry.pending)return entry.pending
    if(entry.until>ms)return entry.value
    entry.pending=refresh(code,symbol,entry,ms).then(data=>{
      entry.value=data
      entry.until=ms+(live?12000:60000)
      return data
    }).finally(()=>{entry.pending=null})
    return entry.pending
  }
  return {view}
}
