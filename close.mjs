import { period, request } from './market.mjs'

const indices = {
  sh000001:'上证指数', sz399001:'深证成指', sz399006:'创业板指',
  sh000300:'沪深300', sh000905:'中证500', sh000852:'中证1000',
  sh000016:'上证50', sh000688:'科创50', sh000985:'中证全指'
}
const symbols=Object.keys(indices), main=symbols.slice(0,3)
const validDay=d=>/^\d{4}-\d\d-\d\d$/.test(d)
const compact=d=>d.replaceAll('-','')
const round=(x,n=4)=>+x.toFixed(n)
const change=(price,base)=>price>0&&base>0?round((price/base-1)*100):null
const positive=x=>Number.isFinite(+x)&&+x>0?+x:null
const start='15:10'

function session(now,cal){
  const today=now.slice(0,10), trade=period(now,cal)!=='休市'
  const ready=trade && now.slice(11,16)>=start
  const previous=cal?.day===today && validDay(cal.previous) && cal.previous<today ? cal.previous : null
  return {today,trade,ready,previous,target:ready?today:previous}
}

async function quoteData(get){
  const prices={},minutes={}
  async function download(code,minute){
    const url='https://web.ifzq.gtimg.cn/appstock/app/'+(minute?'day/query?code='+code:'fqkline/get?param='+code+',day,,,55,')
    try{
      let feed
      try{feed=(await get(url,'https://gu.qq.com/')).data[code]}
      catch(e){if(minute)throw e}
      if(!minute&&!feed?.day?.length){
        feed=(await get(url.replace('fqkline/get','kline/kline'),'https://gu.qq.com/')).data[code]
      }
      if(minute){
        const days=minutes[code]={}
        for(const row of feed.data){
          if(!/^\d{8}$/.test(row.date))continue
          const points={}
          for(const line of row.data){
            const [t,p,,a]=line.split(/\s+/)
            if(['1130','1430','1500'].includes(t)&&positive(p))points[t]={price:+p,amount:positive(a)}
          }
          if(points['1500'])days[row.date]={close:points['1500'].price, amount:points['1500'].amount,
            mid:points['1130']?.price,tail:points['1430']?.price}
        }
      }else{
        const q=feed.qt?.[code], closes={}
        for(const [day,,p] of feed.day)if(validDay(day)&&positive(p))closes[day]=+p
        prices[code]={closes,time:q?.[30],last:positive(q?.[3])}
      }
    }catch(e){console.warn('收盘行情',code,minute?'分时':'日线',e.message)}
  }
  // Keep parallel traffic low so a backfill cannot block intraday monitoring.
  const jobs=[...main.map(c=>()=>download(c,true)),...symbols.map(c=>()=>download(c,false))]
  await Promise.all(Array.from({length:4},async()=>{while(jobs.length)await jobs.shift()()}))
  return {prices,minutes}
}

export function readBreadth(html,day,source='all'){
  const text=html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
  if(source==='all'){
    const m=text.match(/A股日复盘归档（([\d-]+)）\s*当日涨\s*([\d,]+)\s*家、跌\s*([\d,]+)\s*家[^。]*按当日收盘统计/)
    if(m?.[1]!==day)return null
    const up=+m[2].replaceAll(',',''),down=+m[3].replaceAll(',','')
    const med=text.match(/全\s*A\s*中位数涨跌\s*([+-]?\d+(?:\.\d+)?)%/)
    if(up+down>0)return {source,up,down,median:med?+med[1]:null}
  }else{
    const ts=html.match(/class="market-activity-time">\s*([\d-]+) (\d\d:\d\d)/)
    const m=text.match(/上涨\s+(\d+)\s+下跌\s+(\d+)\s+平盘/)
    if(ts?.[1]===day&&ts[2]>='15:00'&&m&&Number(m[1])+Number(m[2])>0)
      return {source,up:+m[1],down:+m[2],median:null}
  }
  return null
}
async function breadth(day,today,previous,get){
  if(previous?.source==='all')return previous
  const fetchText=url=>get(url,undefined,'utf-8',6000)
  try{
    const data=readBreadth(await fetchText('https://www.yyqyx.com/review/day/'+day),day)
    if(data)return data
  }catch(e){console.warn('全 A 涨跌家数',day,e.message)}
  if(day===today&&!previous){
    try{return readBreadth(await fetchText('https://legulegu.com/stockdata/market-activity'),day,'hs')}
    catch(e){console.warn('沪深涨跌家数',day,e.message)}
  }
  return previous??null
}

// Daily bars appear before the market closes. Confirm today's final print
// independently using the matched minute bar or the time-stamped index quote.
function indexRow(code,day,today,days,{prices,minutes}){
  const feed=prices[code],print=minutes[code]?.[compact(day)]
  const price=feed?.closes[day]
  if(!price)return null
  const verified=/^\d{14}$/.test(feed.time) && String(feed.time).startsWith(compact(day)) &&
    String(feed.time).slice(8)>='150000' && feed.last===price
  if(day===today && (print?print.close!==price:!verified))return null
  const series=days.map(d=>feed.closes[d]??null)
  const previous=series.at(-2)
  if(!previous)return null
  function average(n){
    const range=series.slice(-n)
    return range.length===n&&range.every(Number.isFinite)?round(range.reduce((a,b)=>a+b,0)/n):null
  }
  const aligned=print?.close===price
  return {code,name:indices[code],price,pct:change(price,previous),five:change(price,series.at(-6)),
    twenty:change(price,series.at(-21)),ma5:average(5),ma20:average(20),
    ...(main.includes(code)?{noon:aligned?change(print.mid,previous):null,tail:aligned?change(price,print.tail):null,
      series:series.map(p=>change(p,series[0]))}:{})}
}

function turnover(day,{prices,minutes}){
  if(!day)return null
  const amounts=main.slice(0,2).map(code=>{
    const bar=minutes[code]?.[compact(day)]
    return bar&&bar.close===prices[code]?.closes[day]?bar.amount:null
  })
  return amounts.every(Number.isFinite)?round((amounts[0]+amounts[1])/1e8,6):null
}

const signed=x=>(x>0?'+':'')+x.toFixed(2)+'%'
const move=x=>Math.abs(x)<.005?'持平':(x>0?'上涨 ':'下跌 ')+Math.abs(x).toFixed(2)+'%'
function summarize({rows,breadth:b,amount,prior}){
  const trio=rows.slice(0,3), sh=trio[0]
  const rank=[...trio].sort((a,b)=>b.pct-a.pct)
  const up=trio.filter(x=>x.pct>0).length,down=trio.filter(x=>x.pct<0).length
  let headline=up===3?'三大指数齐涨':down===3?'三大指数齐跌':up&&down?'三大指数涨跌不一':up?'主要指数收涨或持平':down?'主要指数收跌或持平':'三大指数持平'
  const notes=[]
  const lead=down===3?rank[2]:rank[0]
  let opening=up===3||down===3?`${lead.name}${move(lead.pct)}，${up===3?'涨':'跌'}幅最大。`:
    up||down?`三大指数中${rank[0].name}表现最强（${signed(rank[0].pct)}），${rank[2].name}表现最弱（${signed(rank[2].pct)}）。`:''
  if(b){
    const ratio=b.up/(b.up+b.down)
    const scope=b.source==='all'?'全 A 市场':'沪深两市'
    const mood=ratio>=.7?'多数个股收涨':ratio<=.3?'多数个股收跌':ratio>.55?'上涨家数占优':ratio<.45?'下跌家数占优':'涨跌家数接近'
    headline+='，'+mood
    opening+=`${scope}有 ${b.up} 家上涨、${b.down} 家下跌。`
    if(b.median!=null)opening+=`个股涨跌幅中位数为 ${signed(b.median)}。`
  }
  if(sh.noon!=null&&sh.tail!=null){
    const diff=sh.pct-sh.noon
    const pm=sh.pct*sh.noon<0?(sh.pct>0?'午后翻红':'午后翻绿'):Math.abs(diff)<.01?'收盘与午盘基本持平':diff>0?'午后走高':'午后走低'
    opening+=`上证指数午间报 ${signed(sh.noon)}，${pm}，最后半小时${move(sh.tail)}。`
  }
  if(sh.five!=null&&sh.twenty!=null){
    const path=sh.five*sh.twenty<0?(sh.five>0?'近 5 日反弹，20 日仍录得跌幅':'近 5 日回落，20 日仍有涨幅'):
      sh.five>0&&sh.twenty>0?'近 5 日和 20 日均收涨':sh.five<0&&sh.twenty<0?'近 5 日和 20 日均收跌':'阶段涨跌'
    let text=`上证指数${path}，分别为 ${signed(sh.five)} 和 ${signed(sh.twenty)}。`
    if(trio.every(r=>r.ma5!=null&&r.ma20!=null)){
      const above=trio.filter(r=>r.price>Math.max(r.ma5,r.ma20)).length
      const below=trio.filter(r=>r.price<Math.min(r.ma5,r.ma20)).length
      text+=above===3?'三大指数均收在 5 日和 20 日均线上方。':below===3?'三大指数均收在 5 日和 20 日均线下方。':
        `三大指数中，${above} 个高于两条均线，${below} 个低于两条均线。`
    }
    notes.push(['趋势',text])
  }
  const large=rows.find(r=>r.code==='sh000300'),small=rows.find(r=>r.code==='sh000852')
  if(large&&small){
    const spread=large.pct-small.pct
    const style=Math.abs(spread)<.01?'大盘与小盘风格表现接近':`${spread>0?'大盘':'小盘'}风格相对占优，日涨跌幅相差 ${Math.abs(spread).toFixed(2)} 个百分点`
    notes.push(['风格',`沪深300 ${signed(large.pct)}，中证1000 ${signed(small.pct)}。${style}。`])
  }
  if(amount!=null){
    let text=`沪深两市成交 ${amount.toFixed(2)} 亿元`
    if(prior!=null){
      const delta=amount-prior
      text+=Math.abs(delta)<.005?'，与上一交易日基本持平':`，比上一交易日${delta>0?'增加':'减少'} ${Math.abs(delta).toFixed(2)} 亿元（${signed(change(amount,prior))}）`
    }
    notes.push(['量能',text+'。'])
  }
  return {headline,opening,notes}
}

function complete(x){
  return x?.breadth?.source==='all' && x.amount!=null && x.prior!=null && x.rows.length===symbols.length &&
    x.rows.every(r=>r.twenty!=null&&r.ma20!=null) && x.rows.slice(0,3).every(r=>r.noon!=null&&r.tail!=null)
}

async function collect(s,archive,get){
  const data=await quoteData(get)
  const days=[...new Set(main.flatMap(c=>Object.keys(data.prices[c]?.closes??{})))]
    .filter(d=>d<s.today||(s.ready&&d===s.today)).sort()
  // Seed three trading days and repair recent gaps after restarts.
  const results={}
  for(const day of days.slice(-3)){
    const old=archive[day]
    if(complete(old))continue
    const dates=days.slice(0,days.indexOf(day)+1).slice(-21)
    if(dates.length<2||old&&old.dates.length>dates.length)continue
    const previous=dates.at(-2)
    if(s.ready&&day===s.today&&s.previous&&s.previous!==previous)continue
    const rows=symbols.map(code=>{
      const row=indexRow(code,day,s.today,dates,data)
      const kept=old?.rows.find(r=>r.code===code)
      if(!kept||old.dates.join()!==dates.join())return row
      if(!row)return kept
      if(row.price===kept.price)for(const key of ['noon','tail','ma5','ma20','five','twenty'])if(row[key]==null&&kept[key]!=null)row[key]=kept[key]
      return row
    })
    if(rows.slice(0,3).some(r=>!r))continue
    if(old&&old.rows.length>rows.filter(Boolean).length)continue
    const lastAmount=old?.dates.at(-2)===previous?old.prior:null
    const report={day,dates,rows:rows.filter(Boolean),amount:turnover(day,data)??old?.amount??null,
      prior:turnover(previous,data)??results[previous]?.amount??archive[previous]?.amount??lastAmount,
      breadth:await breadth(day,s.today,old?.breadth,get)}
    results[day]={...report,...summarize(report)}
  }
  return results
}

export function createClose({load,save,get=request}){
  let archive=load('close-reports')??{}, running, checked='',retry=0
  let days=Object.keys(archive).sort().reverse()
  function tick(now,cal){
    if(running)return running
    const s=session(now,cal)
    const key=[s.today,s.ready,s.target].join()
    const ms=Date.parse(now.replace(' ','T')+'+08:00')
    if(checked===key&&ms<retry)return
    checked=key
    if(s.target&&complete(archive[s.target])){retry=Infinity;return}
    const wait=s.ready&&now.slice(11,16)<'16:30'?5:s.ready&&now.slice(11,16)<'22:00'?30:120
    retry=ms+wait*60000
    running=collect(s,archive,get).then(batch=>{
      const merged={...archive}
      const updated=[]
      for(const [day,report] of Object.entries(batch)){
        const {at,...old}=archive[day]??{}
        if(JSON.stringify(old)===JSON.stringify(report))continue
        merged[day]={...report,at:now}
        updated.push(day)
      }
      if(updated.length){
        save('close-reports',merged)
        archive=merged
        days=Object.keys(archive).sort().reverse()
        console.log(now,'收盘总结',updated.join('、'))
      }
      if(complete(archive[s.target??days[0]])&&days.length)retry=Infinity
    }).catch(e=>console.warn('收盘总结',e.message)).finally(()=>{running=null})
    return running
  }
  function view(now,cal,day){
    const {trade,ready,today}=session(now,cal)
    const status=!trade?'今日休市':!ready?'今日 15:10 起生成':archive[today]?'今日已发布':'等待今日收盘数据，稍后自动重试'
    return {days,status,report:archive[day||days[0]]??null}
  }
  return {tick,view}
}
