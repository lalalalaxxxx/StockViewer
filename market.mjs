import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

export const pool = JSON.parse(readFileSync(new URL('./pool.json', import.meta.url)))
export const codes = Object.values(pool).flat()
const symbol = c => (c[0] === '1' ? 'sz' : 'sh') + c
const sh = codes.filter(c => symbol(c).startsWith('sh'))
const sz = codes.filter(c => !sh.includes(c))
export const stamp = (ms = Date.now()) => new Date(ms + 28800000).toISOString().slice(0,19).replace('T',' ')
const iso = s => s.replace(/^(\d{4})(\d\d)(\d\d).*$/, '$1-$2-$3')
const num = v => v == null || String(v).trim() === '' || !Number.isFinite(+v) ? null : +v
const validDate = d => /^\d{4}-\d\d-\d\d$/.test(d)
export async function request(url, referer, format = 'json', timeout = 6500) {
  const r = await fetch(url, {
    headers: { Referer: referer || new URL(url).origin+'/', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/135.0.0.0 Safari/537.36' },
    signal: AbortSignal.timeout(timeout)
  })
  if (!r.ok) throw Error('HTTP '+r.status)
  return format === 'json' ? r.json() : new TextDecoder(format).decode(await r.arrayBuffer())
}
async function batch(items, limit, fn) {
  let cursor = 0
  const out = {}
  await Promise.all(Array.from({length: limit}, async () => {
    while (cursor < items.length) {
      const key = items[cursor++]
      try { out[key] = await fn(key) } catch (e) { console.warn(key, e.message) }
      await sleep(150)
    }
  }))
  return out
}

export async function calendar() {
  const s = await request('https://www.sse.com.cn/js/common/systemDate_global.js', null, 'utf-8')
  const day = s.match(/systemDate_global\s*=\s*"([\d-]+)"/)?.[1]
  const trade = s.match(/whetherTradeDate_global\s*=\s*(true|false)/)?.[1]
  if (!day || !trade || day !== stamp().slice(0,10)) throw Error('日历未更新')
  const previous=s.match(/lastTradeDate_global\s*=\s*"([\d-]+)"/)?.[1]
  return { day, trade: trade==='true', previous }
}
export function period(time, cal) {
  const day = time.slice(0,10), t = time.slice(11,16)
  const trade = cal?.day === day ? cal.trade : ![6,0].includes(new Date(day).getUTCDay())
  if (!trade) return '休市'
  if (t < '09:15') return '盘前'
  if (t < '09:30') return '开盘竞价'
  if (t < '11:31' || (t >= '13:00' && t < '15:01')) return '交易时段'
  if (t < '13:00') return '午间休市'
  return '已收盘'
}
export const active = phase => ['开盘竞价','交易时段'].includes(phase)

export function normalize(r) {
  const {code, name, time, source} = r
  const amount=num(r.amount), price=num(r.price), vol=num(r.vol), outer=num(r.outer), inner=num(r.inner)
  const pct = num(r.pct)
  if (!codes.includes(code) || !name || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time) ||
      !Number.isFinite(Date.parse(time.replace(' ','T')+'+08:00')) || !(price>0) || amount===null || amount<0 || pct===null) return null
  // 仅在内外盘合计与总手数一致时估算，避免把缺失方向当成零。
  const n=outer+inner
  const usable = outer!==null && inner!==null && outer>=0 && inner>=0 && vol>0 && n>0 && Math.abs(n-vol)<=Math.max(2,vol*0.001)
  const buy=usable ? amount*outer/n : null
  return {code,name,time,price,pct,amount,outer,inner,vol,buy,sell:usable?amount-buy:null,
    net:usable?2*buy-amount:null, main:num(r.main),source}
}
export function parseTencent(s) {
  return s.trim().split(/\r?\n/).map(line=>{
    const a=line.split('~'), t=a[30]
    if (!/^\d{14}$/.test(t)) return null
    const time=iso(t)+' '+t.slice(8,10)+':'+t.slice(10,12)+':'+t.slice(12)
    const amount=num(a[35]?.split('/')[2]) ?? (num(a[57])!==null ? +a[57]*10000 : null)
    return normalize({code:a[2],name:a[1],time,price:a[3],pct:a[32],amount,vol:a[6],outer:a[7],inner:a[8],source:'腾讯'})
  }).filter(Boolean)
}
export function parseEast(data) {
  return (data?.data?.diff??[]).filter(a=>num(a.f124)>0).map(a=>normalize({
    code:a.f12,name:a.f14,time:stamp(a.f124*1000),price:a.f2,pct:a.f3,amount:a.f6,
    vol:a.f5,outer:a.f34,inner:a.f35,main:a.f62,source:'东财'
  })).filter(Boolean)
}

export function selectQuotes(tx, em, now = stamp()) {
  const latest = new Map()
  for (const row of [...tx,...em]) {
    if (row.time > stamp(Date.parse(now.replace(' ','T')+'+08:00')+60000)) continue
    const old=latest.get(row.code)
    if (!old || row.time>old.time || (row.time===old.time && row.net!==null)) latest.set(row.code,row)
  }
  const day=[...latest.values()].map(r=>r.time.slice(0,10)).sort().at(-1)
  if (!day) throw Error('两个行情源均无有效报价')
  const rows=[...latest.values()].filter(r=>r.time.startsWith(day)).map(row=>{
    const alt=em.find(r=>r.code===row.code && r.time.startsWith(day))
    return {...row, main:alt?.main??null, mainTime:alt?.time??null}
  })
  return {day,rows,at:now,providers:{tx:tx.length,em:em.length}}
}
export async function quotes(onEast,flowSymbols=[]) {
  const tx='https://qt.gtimg.cn/q='+codes.map(symbol).join(',')
  const ids=codes.map(c=>(sh.includes(c)?'1.':'0.')+c).join(',')
  // Share the existing quote request with the order-size panel. parseEast
  // admits only pool ETFs, so market and stock rows never enter ETF totals.
  const extra=onEast?['1.000001','0.399001',...flowSymbols]:[]
  const em='https://push2.eastmoney.com/api/qt/ulist.np/get?secids='+[ids,...extra].join(',')+
    '&fields=f2,f3,f5,f6,f12,f14,f18,f124,f13,f34,f35,f62'+(onEast?',f64,f65,f66,f70,f71,f72,f76,f77,f78,f82,f83,f84':'')+'&fltt=2'
  const [a,b]=await Promise.allSettled([
    request(tx,'https://gu.qq.com/','gbk',5000).then(parseTencent),
    request(em,'https://quote.eastmoney.com/','json',5000).then(body=>{
      const rows=parseEast(body)
      if(onEast)onEast(body)
      return rows
    })
  ])
  return selectQuotes(a.value??[],b.value??[])
}

export async function minutes(day) {
  return batch(codes,3,async c=>{
    const key=symbol(c)
    const res=await request('https://web.ifzq.gtimg.cn/appstock/app/minute/query?code='+key,'https://gu.qq.com/')
    const series=res.data[key].data
    if (iso(series.date)!==day) throw Error('分时日期不匹配')
    return Object.fromEntries(series.data.map(line=>line.split(' ')).filter(([t,,,v])=>
      /^\d{4}$/.test(t) && num(v)!==null && +v>=0 && ((t>='0930'&&t<='1130')||(t>='1300'&&t<='1500'))
    ).map(([t,,,v])=>[t,+v]))
  })
}
async function getNav(c,page=1) {
  const res=await request('https://api.fund.eastmoney.com/f10/lsjz?fundCode='+c+'&pageIndex='+page+'&pageSize=20','https://fundf10.eastmoney.com/')
  return Object.fromEntries(res.Data.LSJZList.filter(x=>validDate(x.FSRQ)&&num(x.DWJZ)>0).map(x=>[x.FSRQ,+x.DWJZ]))
}
async function sessions() {
  const key='sh510300'
  const res=await request('https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param='+key+',day,,,28,','https://gu.qq.com/')
  const days=res.data[key].day.map(row=>row[0]).filter(validDate).sort()
  if(days.length<21) throw Error('交易日序列不足')
  return days.slice(-23)
}
async function shUnits(day) {
  const url='https://query.sse.com.cn/commonQuery.do?isPagination=true&pageHelp.pageSize=2000&pageHelp.pageNo=1&pageHelp.beginPage=1&pageHelp.cacheSize=1&pageHelp.endPage=1&sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L&STAT_DATE='+day
  const res=await request(url,'https://www.sse.com.cn/')
  return Object.fromEntries(res.result.filter(x=>x.STAT_DATE===day && sh.includes(x.SEC_CODE) && num(x.TOT_VOL)>0)
    .map(x=>[x.SEC_CODE, Math.round(+x.TOT_VOL*10000)]))
}
export function parseSz(data,c) {
  const cols = JSON.stringify(data.metadata?.cols?.current_size??data.cols??[]).replace(/<[^>]+>/g,'')
  const mult = /万份/.test(cols) ? 10000 : /规模[（(]份[）)]/.test(cols) ? 1 : null
  if (!mult) throw Error('深市份额单位待核验')
  const entries=[]
  for (const r of data.data) {
    const n=num(String(r.current_size).replaceAll(',',''))
    if(r.fund_code===c && validDate(r.size_date) && n>0) entries.push([r.size_date,Math.round(n*mult)])
  }
  return Object.fromEntries(entries)
}
async function szUnits(c, days) {
  const base='https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=scsj_fund_jjgm&TABKEY=tab1&jjlb=ETF&txtDm='+c+'&txtStart='+days[0]+'&txtEnd='+days.at(-1)
  const out={}
  for(let page=1;page<=2;page++){
    const [obj]=await request(base+'&PAGENO='+page,'https://www.szse.cn/market/fund/volume/etf/index.html','json',6500)
    Object.assign(out,parseSz(obj,c))
    if(!(Number(obj.metadata.pagecount)>page)) break
  }
  return out
}

// 仅使用来源标明的每日总份额（亿份，四位小数），不采纳第三方归因或资金估算。
async function mirrorUnits(c,days) {
  const data=await request('https://www.gjdrb.com/guojiadui/data/etf/'+c+'.json')
  if(data.code!==c || data.shares.length!==data.dates.length) throw Error('份额数据格式变化')
  return Object.fromEntries(data.dates.flatMap((day,i)=>{
    const n=num(data.shares[i])
    return days.includes(day) && n>0 && n<1e5 ? [[day,Math.round(n*1e8)]] : []
  }))
}

export async function history(prev={}) {
  const days=await sessions()
  const units=structuredClone(prev.units??{}), nav=structuredClone(prev.nav??{})
  const mirrored=structuredClone(prev.mirrored??{})
  const issues=[]
  const missing = days.filter(d=>!sh.every(c=>units[d]?.[c]) || d>=days.at(-2)).reverse()
  async function loadSH() {
    const fresh=await batch(missing,2,shUnits)
    for(const [d,values] of Object.entries(fresh)) units[d]={...units[d],...values}
    if(Object.keys(fresh).length<missing.length) issues.push('沪市部分份额查询失败，保留已有记录')
  }
  async function loadSZ() {
    try {
      const first=await szUnits(sz[0],days)
      const fresh={ [sz[0]]:first,...await batch(sz.slice(1),2,c=>szUnits(c,days)) }
      for (const [c,values] of Object.entries(fresh)) for(const [d,n] of Object.entries(values)) {
        (units[d]??={})[c]=n
        if(mirrored[d]) delete mirrored[d][c]
      }
      if (Object.keys(fresh).length<sz.length) issues.push('深市部分份额查询失败')
    } catch(e) { issues.push('深交所直连暂不可用，部分深市份额取自国家队日报，未覆盖的留空') }
    const support=['159919','159922','159845','159915','159901']
    const needed=sz.filter(c=>support.includes(c) && days.some(d=>!units[d]?.[c]))
    const extra=await batch(needed,2,c=>mirrorUnits(c,days))
    for(const [c,values] of Object.entries(extra)) for(const [d,n] of Object.entries(values)){
      if(!units[d]?.[c] || mirrored[d]?.[c]){
        (units[d]??={})[c]=n
        ;(mirrored[d]??={})[c]=true
      }
    }
  }
  async function loadNAV() {
    const fresh=await batch(codes,2,async c=>{
      const latest=await getNav(c)
      if (!nav[c]?.[days[0]] && !latest[days[0]]) {
        try { Object.assign(latest,await getNav(c,2)) } catch { issues.push(c+' 早期净值待补全') }
      }
      return latest
    })
    for(const [c,values] of Object.entries(fresh)) nav[c]={...nav[c],...values}
    if (Object.keys(fresh).length<codes.length) issues.push('部分净值查询失败')
  }
  await Promise.all([loadSH(),loadSZ(),loadNAV()])
  return {days,units,nav,mirrored,issues,at:stamp()}
}
