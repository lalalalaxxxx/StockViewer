import { request, period } from './market.mjs'

const symbols={sh:'sh000002',sz:'sz399107',bj:'bj899050'}
const venues=Object.keys(symbols)
const compact=d=>d.replaceAll('-','')
const valid=x=>Number.isFinite(+x)&&+x>0
const round=n=>+n.toFixed(6)
function totals(day,parts){
  if(!venues.every(k=>parts[k]))return null
  const sum=field=>round(venues.reduce((n,key)=>n+parts[key][field],0))
  return {day,...parts,all:{volume:sum('volume'),amount:sum('amount')}}
}

// Both feeds give volume in lots (100 shares). Amount is yuan on Tencent
// and ten thousand yuan on Sohu. Expose 亿股 and 亿元 consistently.
export function readMarketQuote(raw,now){
  const day=now.slice(0,10),parts={},times=[]
  for(const line of raw.trim().split(/\r?\n/)){
    const code=line.match(/^v_(\w+)="/)?.[1]
    const key=venues.find(k=>symbols[k]===code)
    if(!key)continue
    const a=line.split('~'),ts=a[30],amount=a[35]?.split('/')[2]
    if(a[2]!==code.slice(2)||a[61]!=='ZS'||!/^\d{14}$/.test(ts)||!ts.startsWith(compact(day)))continue
    if(ts.slice(8)<'093000'||!valid(a[6])||!valid(amount))continue
    parts[key]={volume:round(+a[6]/1e6),amount:round(+amount/1e8)}
    times.push(ts.slice(8))
  }
  const row=totals(day,parts)
  if(!row)return null
  const time=times.sort()[0].replace(/(..)(..)(..)/,'$1:$2:$3')
  return {...row,time,live:time<'15:00:00'||now.slice(11,16)<'15:01'}
}

export function readMarketHistory(payload,today){
  const rows={}
  for(const block of payload){
    const key=venues.find(k=>'zs_'+symbols[k].slice(2)===block.code)
    if(!key||block.status!==0||!Array.isArray(block.hq))continue
    for(const r of block.hq){
      const day=r[0]
      if(!/^\d{4}-\d\d-\d\d$/.test(day)||day>=today)continue
      const parts=rows[day]??={}
      if(!valid(r[7])||!valid(r[8]))continue
      parts[key]={volume:round(+r[7]/1e6),amount:round(+r[8]/1e4)}
    }
  }
  const dates=Object.keys(rows).sort()
  const history={}
  dates.forEach((day,i)=>{
    const row=totals(day,rows[day])
    if(row)history[day]={...row,previous:dates[i-1]??null}
  })
  return history
}

export function createVolume({load,save,get=request}){
  let archive=load('volume-history')??{},live=null,pending,lastState='',next=0,recheck=0,checked=''
  async function collect(now,ms,cal){
    const today=now.slice(0,10),clock=now.slice(11,16)
    const trade=period(now,cal)!=='休市'
    const previous=cal?.day===today?cal.previous:null
    const shouldCheck=checked!==today||ms>=recheck
    const quote=trade&&clock>='09:30'&&(!archive[today]||clock<'16:00')
    if(!quote&&!shouldCheck)return
    async function backfill(){
      const start=new Date(Date.parse(today)-130*86400000).toISOString().slice(0,7)+'-01'
      const list=Object.values(symbols).map(c=>'zs_'+c.slice(2)).join(',')
      const url='https://q.stock.sohu.com/hisHq?code='+list+'&start='+compact(start)+'&end='+compact(today)+'&stat=0&order=D&period=d&rt=json'
      const text=await get(url,'https://q.stock.sohu.com/','gbk',6500)
      return readMarketHistory(JSON.parse(text),today)
    }
    async function snapshot(){
      const text=await get('https://qt.gtimg.cn/q='+Object.values(symbols).join(','),'https://gu.qq.com/','gbk',4500)
      return readMarketQuote(text,now)
    }
    const [older,current]=await Promise.all([
      shouldCheck?backfill().catch(e=>{console.warn('历史成交',e.message);return {}}):{},
      quote?snapshot().catch(e=>{console.warn('三市成交',e.message);return null}):null
    ])
    const merged={...older,...archive}
    if(current?.live){
      if(!archive[today])live=current
    }else if(current){
      live=null
      const last=archive[today]
      if(!last||venues.some(k=>current[k].volume!==last[k].volume||current[k].amount!==last[k].amount))
        merged[today]={...current,previous:previous??null}
    }
    if(merged[today]!==archive[today]||Object.keys(merged).length!==Object.keys(archive).length){
      save('volume-history',merged)
      archive=merged
    }
    if(shouldCheck){
      checked=today
      recheck=Object.keys(archive).length>=80&&(!previous||archive[previous])?Infinity:ms+10*60000
    }
  }
  function tick(now,cal){
    if(pending)return pending
    const phase=period(now,cal)
    const ms=Date.parse(now.replace(' ','T')+'+08:00')
    const state=now.slice(0,10)+phase
    if(lastState===state&&ms<next)return
    lastState=state
    next=ms+(phase==='交易时段'?15000:phase==='已收盘'&&now.slice(11,16)<'16:00'?120000:600000)
    pending=collect(now,ms,cal).catch(e=>console.warn('三市成交',e.message)).finally(()=>{pending=null})
    return pending
  }
  function view(now,cal,day){
    const today=now.slice(0,10)
    // Include warm-up sessions for the oldest displayed 20-day average.
    const rows=Object.keys(archive).filter(d=>d<=(day||today)).sort().slice(-80).map(d=>archive[d])
    const phase=period(now,cal)
    const current=!day&&live?.day===today&&!archive[today]?live:null
    const previous=cal?.day===today?cal.previous:null
    return {rows,current,now,phase,previous}
  }
  return {tick,view}
}
