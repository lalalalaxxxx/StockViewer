import {readFileSync} from 'node:fs'
import {codes, pool} from './market.mjs'
export const holders=JSON.parse(readFileSync(new URL('./holders.json',import.meta.url)))
const indices=Object.fromEntries(Object.entries(pool).flatMap(([k,v])=>v.map(c=>[c,k])))
const member = c=>Boolean(holders[c]?.investment || holders[c]?.asset)
const sum = (rows,k) => {
  const vals=rows.map(r=>r[k]).filter(Number.isFinite)
  return vals.length?vals.reduce((t,v)=>t+v,0):null
}
const count = (rows,k) => rows.filter(r=>Number.isFinite(r[k])).length
function totals(rows) {
  return {amount:sum(rows,'amount'),buy:sum(rows,'buy'),sell:sum(rows,'sell'),net:sum(rows,'net'),
    n:rows.length,directional:count(rows,'net'),main:sum(rows,'main'),mainN:count(rows,'main')}
}
function dayFlow(h,c,i) {
  const d=h.days[i], prev=h.days[i-1]
  const shares=h.units[d]?.[c]??null, before=h.units[prev]?.[c], nav=h.nav[c]?.[d]??null
  const delta=shares && before ? shares-before : null
  // 遇到份额与单位净值同步反向大变动时，排除可能的折算。
  const lastNav=h.nav[c]?.[prev]
  const suspect=!!(delta && nav && lastNav && Math.abs(nav/lastNav-1)>0.25 && (nav-lastNav)*delta<0)
  const unitSource=!shares?null:h.mirrored?.[d]?.[c]?'国家队日报':c[0]==='1'?'深交所':'上交所'
  return {shares,nav,delta,flow:nav && delta!==null && !suspect ? delta*nav : null,suspect,unitSource}
}
function windowFlow(h,c,i,length) {
  if(i<length) return null
  let v=0
  for(let j=i-length+1;j<=i;j++) {
    const {flow}=dayFlow(h,c,j)
    if (flow===null) return null
    v+=flow
  }
  return v
}
function confirmed(h,list,day) {
  if(!h?.days?.length) return {}
  const end=h.days.findLastIndex(d=>d<=day && list.some(c=>h.units[d]?.[c]))
  if(end<0) return {}
  const data=Object.fromEntries(list.map(c=>[c,{...dayFlow(h,c,end),five:windowFlow(h,c,end,5),twenty:windowFlow(h,c,end,20)}]))
  const rows=Object.values(data)
  const comparable=list.filter(c=>data[c].flow!==null)
  const trend=[]
  for(let i=Math.max(1,end-19);i<=end;i++){
    const a=comparable.map(c=>dayFlow(h,c,i))
    trend.push([h.days[i],count(a,'flow')===a.length?sum(a,'flow'):null])
  }
  return {day:h.days[end],prev:h.days[end-1],data,trend,n:count(rows,'shares'),deltaN:count(rows,'delta'),
    flow:sum(rows,'flow'),flowN:count(rows,'flow'),five:sum(rows,'five'),fiveN:count(rows,'five'),
    twenty:sum(rows,'twenty'),twentyN:count(rows,'twenty')}
}
function minuteSeries(minute,list,day) {
  const all=list.map(c=>minute?.day===day?minute.values[c]:null).filter(x=>x && Object.keys(x).length)
  if(!all.length) return {points:[],n:0}
  const points=Object.keys(all[0]).sort().filter(k=>all.every(m=>Number.isFinite(m[k]))).map(k=>[k,all.reduce((n,m)=>n+m[k],0)])
  return {points,n:all.length}
}
export function report(q,h,m,record,core=false) {
  const list=codes.filter(c=>!core || member(c))
  const hist=confirmed(h,list,q.day)
  const rows=list.map(code=>{
    const x=q.rows.find(r=>r.code===code)
    const holder=holders[code]
    const baseline=member(code)?(holder.investment?.[0]??0)+(holder.asset?.[0]??0):null
    return {code,index:indices[code],...x, ...hist.data?.[code],holder,baseline}
  }).sort((a,b)=>(b.amount??-1)-(a.amount??-1))
  delete hist.data
  const included=rows.filter(r=>r.time)
  const groups=Object.keys(pool).map(index=>({index,...totals(included.filter(r=>r.index===index))}))
    .filter(g=>g.n).sort((a,b)=>b.amount-a.amount)
  const timed=minuteSeries(m,list,q.day)
  const live=record?.day===q.day?Object.keys(record.values).sort().map(t=>{
    const a=list.map(c=>record.values[t][c]).filter(Number.isFinite)
    return [t,a.length===list.length?a.reduce((s,v)=>s+v,0):null]
  }).filter(([,y])=>y!==null):[]
  return {rows,groups,hist,timed,live,...totals(included)}
}
export function csv(view,day) {
  const clean=x=>{
    if (x===null || x===undefined) return ''
    const v=typeof x==='string' && /^[=+@\-\t\r]/.test(x) ? "'"+x : String(x)
    return '"'+v.replaceAll('"','""')+'"'
  }
  const round=x=>Number.isFinite(x)?x.toFixed(2):null
  const fields=['行情日','代码','基金','指数','行情源','行情时间','价格(元)','涨跌幅(%)','成交额(元)','外盘(手)','内盘(手)','估算主动买入(元)','估算主动卖出(元)','估算主动净额(元)','东财主力净额(元)','东财时间','份额统计日','上一交易日','份额来源','总份额(份)','日变化(份)','单位净值(元)','净申赎估算(元)','近5日净申赎(元)','近20日净申赎(元)','2025年末汇金投资前十列名(份)','2025年末汇金资管前十列名(份)','年报']
  const lines=view.rows.map(r=>[day,r.code,r.name,r.index,r.source,r.time,r.price,r.pct,round(r.amount),r.outer,r.inner,round(r.buy),round(r.sell),round(r.net),round(r.main),r.mainTime,view.hist.day,view.hist.prev,r.unitSource,r.shares,r.delta,r.nav,round(r.flow),round(r.five),round(r.twenty),r.holder?.investment?.[0],r.holder?.asset?.[0],r.holder?.id?'https://pdf.dfcfw.com/pdf/H2_'+r.holder.id+'_1.pdf':''])
  fields.push('成交量(手)')
  lines.forEach((line,i)=>line.push(view.rows[i].vol))
  return '\uFEFF'+[fields,...lines].map(row=>row.map(clean).join(',')).join('\r\n')+'\r\n'
}
