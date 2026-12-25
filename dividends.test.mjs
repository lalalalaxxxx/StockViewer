import test from 'node:test'
import assert from 'node:assert/strict'
import { createDividends, dividendPool, readDistributions, readDividendQuotes, trailingDividend } from './dividends.mjs'
import { venue } from './watchlist.mjs'
import { codes } from './market.mjs'

const now='2026-12-25 10:00:00'
const cal={day:'2026-12-25',trade:true,previous:'2026-12-24'}
function quote(code='601398',time=now,price='9.00',kind='GP-A'){
  const a=Array(65).fill('')
  Object.assign(a,{1:'工商银行',2:code,3:price,6:'2492012',30:time.replace(/\D/g,''),32:'1.93',
    35:'9.00/2492012/2229915812',38:'0.09',39:'8.35',46:'0.80',61:kind})
  return 'v_'+venue(code)+code+'="1'+a.join('~')+'";'
}
const event=(day,cash,progress='实施分配')=>({
  SECURITY_CODE:'601398',REPORT_DATE:'2025-12-31 00:00:00',EX_DIVIDEND_DATE:day+' 00:00:00',
  PRETAX_BONUS_RMB:cash,ASSIGN_PROGRESS:progress
})
const result=(...data)=>({count:data.length,pages:1,data})

test('红利股名单包含 50 个唯一沪深股票代码，不改变 ETF 池',()=>{
  assert.equal(dividendPool.length,50)
  assert.equal(new Set(dividendPool.map(x=>x.code)).size,50)
  assert.equal(new Set(dividendPool.map(x=>x.sector)).size,11)
  for(const {code,name,sector} of dividendPool){
    assert.ok(name&&sector&&!codes.includes(code)&&['sh','sz'].includes(venue(code)))
    assert.match(code,/^(60|00)\d{4}$/)
  }
})

test('只接受名单内有效 A 股报价，保留成交量手数和以元计的成交额',()=>{
  const lines=[quote(),quote('601398','2026-12-25 09:59:00','8.00'),quote('601939','2026-12-25 11:00:00'),
    quote('510300',now,'1','ETF'),quote('601288',now,'0'),quote('000001'),quote('601328',now,'9','ZS')]
  const rows=readDividendQuotes(lines.join('\n'),now)
  assert.deepEqual(Object.keys(rows),['601398'])
  assert.deepEqual(rows['601398'],{name:'工商银行',time:now,price:9,pct:1.93,volume:2492012,
    amount:2229915812,turnover:.09,pe:8.35,pb:.8})
})

test('滚动 12 个月按除息日起算，排除上年同日、未来分红、预案和重复记录',()=>{
  const data=result(event('2025-12-25',8),event('2025-12-26',1.2),event('2026-05-13',1.7),
    event('2026-05-13',1.7),event('2026-10-01',5,'董事会预案'),event('2026-10-21',null),
    event('2026-12-25',1.1),event('2026-12-26',2))
  const events=readDistributions(data)
  const r=trailingDividend(events,'601398',cal.day,8)
  assert.equal(r.count,3)
  assert.equal(r.exDate,cal.day)
  assert.equal(r.cash,.4)
  assert.equal(r.yieldPct,5)
  assert.equal(trailingDividend(events,'601288',cal.day,8).yieldPct,null)
  assert.throws(()=>readDistributions({...data,pages:2}))
  assert.throws(()=>readDistributions({...data,count:10}))
})
test('闰年按日历月统计，缺少有效价格时股息率留空',()=>{
  const events=readDistributions(result(event('2023-02-28',7),event('2023-03-01',4)))
  const r=trailingDividend(events,'601398','2024-02-29',null)
  assert.equal(r.cash,.4)
  assert.equal(r.yieldPct,null)
})

test('批量采集独立限频，股价更新带动股息率变化，缺失和陈旧报价标明状态',async()=>{
  const stored={},load=k=>stored[k],save=(k,v)=>stored[k]=structuredClone(v)
  let prices=0,ledgers=0,offline=false
  const get=async url=>{
    if(offline)throw Error('unavailable')
    if(url.includes('qt.gtimg.cn')){
      assert.equal(url.split('q=')[1].split(',').length,50)
      prices++
      return prices===1?quote():quote('601398','2026-12-25 10:00:15','8.00')
    }
    ledgers++
    return {result:result(event('2026-05-13',1.689),event('2026-10-21',1.511))}
  }
  const service=createDividends({load,save,get})
  await Promise.all([service.tick(now,cal),service.tick(now,cal)])
  await service.tick('2026-12-25 10:00:14',cal)
  assert.equal(prices,1)
  const data=service.view(now,cal)
  assert.equal(data.rows.length,50)
  assert.equal(data.rows.filter(r=>r.delayed).length,49)
  assert.equal(data.rows[0].cash,.32)
  assert.equal(data.rows[0].yieldPct.toFixed(2),'3.56')
  await service.tick('2026-12-25 10:00:15',cal)
  assert.equal(prices,2)
  assert.equal(ledgers,1)
  assert.equal(service.view(now,cal).rows[0].yieldPct,4)
  offline=true
  const cached=createDividends({load,save,get})
  const later='2026-12-25 10:02:00'
  await cached.tick(later,cal)
  const fallback=cached.view(later,cal)
  assert.ok(fallback.failed&&fallback.ledgerFailed&&fallback.rows[0].delayed)
  assert.equal(fallback.rows[0].price,8)
  assert.equal(fallback.rows[0].cash,.32)
})
