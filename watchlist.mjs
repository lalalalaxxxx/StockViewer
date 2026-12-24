import {request,stamp,codes} from './market.mjs'

// A six-digit mainland stock/ETF code maps to one venue. Validate the actual
// instrument type separately before admitting it to the list.
export function venue(code) {
  if(typeof code!=='string'||!/^\d{6}$/.test(code))return null
  if(/^[56]/.test(code))return 'sh'
  if(/^(00|30|15|16)/.test(code))return 'sz'
  if(/^(92|4|8)/.test(code))return 'bj'
  return null
}
function classify(code,kind) {
  if(/^([A-Z]+-)?ETF($|-)/.test(kind) && /^[15]/.test(code))return 'ETF'
  if(/^(GP-A($|-)|GP$)/.test(kind) && !/^[15]/.test(code))return 'A股'
  return null
}
const validPrice=n=>Number.isFinite(n)&&n>0
function row(code,name,kind,time,price,pct,amount,source) {
  if(!venue(code)||!name||!kind||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time) ||
    !Number.isFinite(Date.parse(time.replace(' ','T')+'+08:00')) || !validPrice(price) ||
    !Number.isFinite(pct)||!Number.isFinite(amount)||amount<0) return null
  return {code,name,kind,market:venue(code).toUpperCase(),time,price,pct,amount,source}
}
export function tencentRows(s) {
  return s.trim().split(/\r?\n/).map(line=>{
    const m=line.match(/^v_(sh|sz|bj)(\d{6})="/)
    if(!m||venue(m[2])!==m[1])return null
    const a=line.split('~')
    if(a[2]!==m[2]||!a[32]||!/^\d{14}$/.test(a[30]))return null
    const t=a[30].replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/,'$1-$2-$3 $4:$5:$6')
    const money=a[35]?.split('/')[2]||(+a[57]*1e4)
    return row(m[2],a[1],classify(m[2],a[61]),t,+a[3],+a[32],+money,'腾讯')
  }).filter(Boolean)
}
// A fallback may update a known security only. It cannot approve a new listing.
export function sinaRows(s,known) {
  return s.trim().split(/\r?\n/).map(line=>{
    const m=line.match(/^var hq_str_(sh|sz|bj)(\d{6})="([^"]+)"/)
    if(!m||venue(m[2])!==m[1])return null
    const item=known.get(m[2]),a=m[3].split(',')
    if(!item||!(+a[2]>0))return null
    return row(m[2],item.name,item.kind,a[30]+' '+a[31],+a[3],+((a[3]/a[2]-1)*100).toFixed(2),+a[9],'新浪')
  }).filter(Boolean)
}
const symbol=c=>venue(c)+c
async function primary(list){
  const s=await request('https://qt.gtimg.cn/q='+list.map(symbol).join(','),'https://gu.qq.com/','gbk',4000)
  return tencentRows(s).filter(r=>list.includes(r.code))
}
async function prices(list) {
  const known=new Map(list.map(r=>[r.code,r]))
  const byCode=new Map()
  for(let i=0;i<list.length;i+=50){
    const batch=list.slice(i,i+50).map(x=>x.code)
    const tx=await primary(batch).catch(()=>[])
    for(const r of tx)byCode.set(r.code,r)
    const missing=batch.filter(c=>!byCode.has(c))
    if(!missing.length)continue
    try {
      const s=await request('https://hq.sinajs.cn/list='+missing.map(symbol).join(','),'https://finance.sina.com.cn/','gbk',3500)
      for(const r of sinaRows(s,known))if(missing.includes(r.code))byCode.set(r.code,r)
    } catch { /* Retain the prior quote with an explicit warning. */ }
  }
  return [...byCode.values()]
}
export function parseSearch(text) {
  const s=text.match(/\bv_hint="([^"]*)"/)?.[1]??''
  const found=new Map()
  for(const hit of s.split('^')){
    const [market,code,encoded,,type]=hit.split('~')
    const kind=classify(code,type)
    if(!kind||!encoded||venue(code)!==market)continue
    const name=encoded.replace(/\\u([0-9a-f]{4})/ig,(_,x)=>String.fromCharCode(parseInt(x,16)))
    found.set(code,{code,name,kind,market:market.toUpperCase()})
  }
  return [...found.values()].slice(0,12)
}
async function lookup(query) {
  const key=query.trim().replace(/\s+/g,'')
  if(!/^[\p{Script=Han}a-zA-Z0-9*]{1,24}$/u.test(key))throw Error('请填写证券简称、拼音首字母或 6 位代码')
  const exact=key.match(/^(?:(sh|sz|bj))?(\d{6})$/i)
  if(exact) {
    const code=exact[2],market=venue(code)
    if(!market||(exact[1]&&market!==exact[1].toLowerCase()))return []
    return primary([code]).catch(()=>{throw Error('报价暂不可用，请稍后重试')})
  }
  const url='https://smartbox.gtimg.cn/s3/?v=2&t=all&c=1&q='+encodeURIComponent(key)
  const raw=await request(url,'https://gu.qq.com/','gbk',4000).catch(()=>{throw Error('搜索暂不可用，可直接输入 6 位代码')})
  return parseSearch(raw)
}

export function createWatchlist({load,save,fetchPrices=prices,resolve=primary}) {
  const state=load('watchlist')??{rev:0,items:[]}
  const items=()=>state.items
  function persist() {
    state.rev++
    save('watchlist',state)
  }
  async function change({action,code,muted}) {
    if(!venue(code))throw Error('不支持该证券代码')
    const find=()=>state.items.find(r=>r.code===code)
    if(action==='add'){
      if(find())return
      const [r]=await resolve([code]).catch(()=>{throw Error('暂时无法核实证券，请稍后重试')})
      if(!r||r.code!==code)throw Error('未查到有效的 A 股或场内 ETF 报价')
      if(find())return
      if(state.items.length>=100)throw Error('自选已达 100 只，请先移除部分证券')
      state.items.unshift({...r,muted:false})
    }else if(action==='remove'){
      state.items=state.items.filter(r=>r.code!==code)
    }else if(action==='mute' && typeof muted==='boolean'){
      const item=find()
      if(!item)throw Error('该证券已移除')
      item.muted=muted
    }else throw Error('无效操作')
    persist()
  }
  function collect(){
    const current=state.items.slice()
    // Core ETFs already have a batched quote. Reuse it without changing the ETF pool.
    const extra=current.filter(x=>!codes.includes(x.code))
    const pending=extra.length?fetchPrices(extra).catch(()=>[]):Promise.resolve([])
    return async function finish(core) {
      const fresh=new Map((await pending).map(r=>[r.code,r]))
      for(const x of core){
        if(!codes.includes(x.code))continue
        const r=row(x.code,x.name,'ETF',x.time,x.price,x.pct,x.amount,x.source)
        if(r)fresh.set(r.code,r)
      }
      const missing=current.filter(x=>codes.includes(x.code)&&!fresh.has(x.code))
      if(missing.length)for(const x of await fetchPrices(missing).catch(()=>[]))fresh.set(x.code,x)
      const result=[]
      for(const item of current){
        if(!state.items.includes(item))continue
        const next=fresh.get(item.code)
        item.unavailable=!next || next.time<item.time || next.time>stamp(Date.now()+60000)
        if(!item.unavailable){Object.assign(item,next);result.push(next)}
      }
      if(current.length)persist()
      return result
    }
  }
  function view(metrics,now) {
    return {rev:state.rev,items:state.items.map(item=>({...item,...metrics(item,now)}))}
  }
  return {items,change,collect,view,lookup}
}
