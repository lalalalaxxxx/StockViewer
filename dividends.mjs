import { request, period, active } from './market.mjs'
import { venue, tencentRows } from './watchlist.mjs'

// A manually selected observation list. Keep it separate from account holdings and alert rules.
const sectors={
  '银行':[['601398','工商银行'],['601939','建设银行'],['601288','农业银行'],['601988','中国银行'],['601328','交通银行'],['600036','招商银行'],['601166','兴业银行'],['601658','邮储银行'],['600919','江苏银行'],['600926','杭州银行']],
  '保险':[['601318','中国平安'],['601601','中国太保']],
  '煤炭':[['601088','中国神华'],['601225','陕西煤业'],['600188','兖矿能源'],['600985','淮北矿业'],['601898','中煤能源']],
  '石油石化':[['600938','中国海油'],['601857','中国石油'],['600028','中国石化']],
  '电力':[['600900','长江电力'],['600886','国投电力'],['600011','华能国际'],['600674','川投能源'],['600642','申能股份'],['600795','国电电力']],
  '通信':[['600941','中国移动'],['601728','中国电信']],
  '交通运输':[['601006','大秦铁路'],['600377','宁沪高速'],['600548','深高速'],['600350','山东高速'],['001965','招商公路'],['000429','粤高速A'],['600018','上港集团'],['601919','中远海控']],
  '家电':[['000651','格力电器'],['000333','美的集团'],['600690','海尔智家'],['000921','海信家电']],
  '食品饮料':[['600519','贵州茅台'],['000858','五粮液'],['000568','泸州老窖'],['600887','伊利股份'],['000895','双汇发展']],
  '建筑建材':[['600585','海螺水泥'],['601668','中国建筑']],
  '工业制造':[['000338','潍柴动力'],['600019','宝钢股份'],['600741','华域汽车']]
}

export const dividendPool=Object.entries(sectors).flatMap(([sector,stocks])=>
  stocks.map(([code,name])=>({code,name,sector})))
const ids=dividendPool.map(s=>s.code)
const quoteUrl='https://qt.gtimg.cn/q='+ids.map(c=>venue(c)+c).join(',')
const number=v=>v!=null&&String(v).trim()!==''&&Number.isFinite(+v)?+v:null
const ms=t=>Date.parse(t.replace(' ','T')+'+08:00')
const dayOf=v=>{
  const d=String(v).slice(0,10)
  return /^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)?d:null
}

export function readDividendQuotes(text,now){
  const rows={}
  for(const line of text.trim().split(/\r?\n/)){
    const [r]=tencentRows(line)
    if(r?.kind!=='A股'||!ids.includes(r.code)||!dayOf(r.time)||!(ms(r.time)<=ms(now)+60000))continue
    const a=line.split('~')
    if(rows[r.code]?.time>=r.time)continue
    rows[r.code]={name:r.name.normalize('NFKC').replace(/\s/g,''),time:r.time,price:r.price,pct:r.pct,
      amount:r.amount,volume:number(a[6]),turnover:number(a[38]),pe:number(a[39])||null,pb:number(a[46])||null}
  }
  return rows
}

function dividendUrl(start){
  const filter='(SECURITY_CODE in ('+ids.map(id=>'"'+id+'"').join(',')+'))(EX_DIVIDEND_DATE>=\''+start+'\')'
  return 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_SHAREBONUS_DET'+
    '&columns=SECURITY_CODE,REPORT_DATE,EX_DIVIDEND_DATE,ASSIGN_PROGRESS,PRETAX_BONUS_RMB'+
    '&pageSize=500&pageNumber=1&sortColumns=EX_DIVIDEND_DATE&sortTypes=-1&source=WEB&client=WEB&filter='+encodeURIComponent(filter)
}

export function readDistributions(result){
  if(!Array.isArray(result?.data)||!result.data.length||+result.pages!==1||+result.count!==result.data.length)
    throw Error('分红记录不完整')
  const unique=new Map()
  for(const item of result.data){
    const code=item.SECURITY_CODE,day=dayOf(item.EX_DIVIDEND_DATE),report=dayOf(item.REPORT_DATE)
    const cash=number(item.PRETAX_BONUS_RMB)
    if(!ids.includes(code)||!day||!report||item.ASSIGN_PROGRESS!=='实施分配'||!(cash>0))continue
    unique.set([code,day,report].join('/'),{code,day,report,cash})
  }
  if(!unique.size)throw Error('无有效派息记录')
  return [...unique.values()].sort((a,b)=>b.day.localeCompare(a.day))
}

// The source quotes cash per ten shares. Use the quote's trading date,
// including that day's ex-dividend events but excluding the prior anniversary.
export function trailingDividend(events,code,date,price){
  let start=String(+date.slice(0,4)-1)+date.slice(4)
  if(!dayOf(start))start=start.slice(0,8)+'28'
  const payouts=events.filter(e=>e.code===code&&e.day>start&&e.day<=date)
  if(!payouts.length)return {cash:null,yieldPct:null,count:null,exDate:null}
  const cash=payouts.reduce((total,e)=>total+e.cash,0)/10
  return {cash,yieldPct:price>0?100*cash/price:null,count:payouts.length,exDate:payouts[0].day}
}

export function createDividends({load,save,get=request}){
  let quotes=load('dividend-quotes')??{},ledger=load('dividend-events')
  let nextQuote=0,nextLedger=0,quoteTask,ledgerTask,previous='',failed=false,ledgerFailed=false
  async function prices(now){
    const fresh=readDividendQuotes(await get(quoteUrl,'https://gu.qq.com/','gbk',5000),now)
    if(!Object.keys(fresh).length)throw Error('缺少有效报价')
    const merged={...quotes}
    for(const [code,row] of Object.entries(fresh)){
      if(!quotes[code]||row.time>=quotes[code].time)merged[code]=row
    }
    quotes=merged
    failed=false
    save('dividend-quotes',quotes)
  }
  async function distributions(now){
    const start=new Date(Date.parse(now.slice(0,10))-400*86400000).toISOString().slice(0,10)
    const res=await get(dividendUrl(start),'https://data.eastmoney.com/','json',7000)
    const events=readDistributions(res.result)
    ledger={at:now,start,events}
    ledgerFailed=false
    save('dividend-events',ledger)
  }
  function tick(now,cal){
    const phase=period(now,cal),stamp=ms(now),key=now.slice(0,10)+phase
    if(!quoteTask&&(stamp>=nextQuote||key!==previous)){
      previous=key
      const settling=phase==='已收盘'&&now.slice(11,16)<'16:00'
      nextQuote=stamp+(active(phase)?15000:settling?120000:900000)
      quoteTask=prices(now).catch(e=>{
        failed=true
        nextQuote=Math.min(nextQuote,stamp+60000)
        console.warn('红利股行情',e.message)
      }).finally(()=>{quoteTask=null})
    }
    if(!ledgerTask&&stamp>=nextLedger){
      nextLedger=stamp+6*3600000
      ledgerTask=distributions(now).catch(e=>{
        ledgerFailed=true
        nextLedger=stamp+5*60000
        console.warn('红利股分红',e.message)
      }).finally(()=>{ledgerTask=null})
    }
    if(quoteTask||ledgerTask)return Promise.all([quoteTask,ledgerTask])
  }
  function view(now,cal){
    const phase=period(now,cal),today=now.slice(0,10)
    const prior=['休市','盘前','开盘竞价'].includes(phase)
    const day=Object.values(quotes).map(q=>q.time.slice(0,10)).sort().at(-1)??null
    const expected=prior?(cal?.day===today?cal.previous:day):today
    const rows=dividendPool.map(item=>{
      const q=quotes[item.code],date=q?.time.slice(0,10)
      const delayed=!q||date!==day||date<expected||
        phase==='交易时段'&&ms(now)-ms(q.time)>90000||
        phase==='午间休市'&&q.time.slice(11,16)<'11:28'||
        phase==='已收盘'&&q.time.slice(11,16)<'15:00'
      const covered=ledger&&date&&Date.parse(date)-Date.parse(ledger.start)>=366*86400000
      const stats=trailingDividend(covered?ledger.events:[],item.code,date||today,q?.price)
      return {...item,...q,...stats,delayed}
    })
    return {rows,day,phase,failed,ledgerAt:ledger?.at??null,ledgerFailed}
  }
  return {tick,view}
}
