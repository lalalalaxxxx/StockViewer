import test from 'node:test'
import assert from 'node:assert/strict'
import {parseTencent,parseEast,selectQuotes,parseSz,period,normalize,stamp} from './market.mjs'
import {report,csv} from './analysis.mjs'
const day='2026-12-23', now=day+' 10:01:05'
const row={code:'510300',time:now,name:'沪深300',pct:-0.7,price:4.01,amount:10000,vol:100,outer:70,inner:30}
const quote=normalize(row)
test('北京时间、午间、收盘后、周末与官方非交易日',()=>{
  assert.equal(stamp(Date.parse('2026-12-23T02:01:05Z')),now)
  assert.equal(period(now),'交易时段')
  assert.equal(period(day+' 11:35:00'),'午间休市')
  assert.equal(period(day+' 15:02:00'),'已收盘')
  assert.equal(period('2026-12-26 10:01:05'),'休市')
  assert.equal(period(now,{day,trade:false}),'休市')
})
test('腾讯和东财字段换算、内外盘分摊及缺失处理',()=>{
  const raw=Array(58).fill('')
  Object.assign(raw,{1:row.name,2:row.code,3:row.price,6:100,7:70,8:30,30:'20261223100105',32:-.7,35:'4.01/100/10000'})
  const a=parseTencent(raw.join('~'))[0]
  const b=parseEast({data:{diff:[{f2:row.price,f3:-.7,f5:100,f6:10000,f12:row.code,f14:row.name,f34:70,f35:30,f62:-20,f124:Date.parse('2026-12-23T02:01:05Z')/1000}]}})[0]
  for(const r of [a,b]){
    assert.equal(r.time,now)
    assert.equal(r.buy,7000)
    assert.equal(r.sell,3000)
    assert.equal(r.net,4000)
  }
  assert.equal(b.main,-20)
  assert.equal(normalize({...row,outer:null}).net,null)
  assert.equal(normalize({...row,inner:20}).net,null)
  assert.equal(normalize({...row,amount:''}),null)
  assert.equal(normalize({...row,outer:0,inner:100}).net,-10000)
})
test('不合并跨交易日数据，降级时保留当日金额与来源',()=>{
  const earlier={...quote,code:'510050',time:'2026-12-22 15:00:00'}
  const future={...quote,time:'2026-12-24 10:00:00'}
  const alt={...quote,time:day+' 10:01:00',main:31}
  const r=selectQuotes([quote,earlier],[alt,future],now)
  assert.equal(r.rows.length,1)
  assert.equal(r.rows[0].main,31)
  assert.equal(r.rows[0].time,now)
  assert.equal(selectQuotes([],[alt],now).rows[0].main,31)
  assert.throws(()=>selectQuotes([],[],now))
})
test('深交所单位须与响应表头一致',()=>{
  const data=[{fund_code:'159919',size_date:day,current_size:'1,000.11'}]
  assert.deepEqual(parseSz({cols:['基金规模(万份)'],data},'159919'),{[day]:10001100})
  assert.deepEqual(parseSz({metadata:{cols:{current_size:'基金规模<br>(万份)'}},data},'159919'),{[day]:10001100})
  assert.throws(()=>parseSz({cols:[],data},'159919'))
})
test('申赎按逐日份额差乘当日净值，缺日与缺净值不补零',()=>{
  const days=Array.from({length:6},(_,i)=>'2026-12-'+[16,17,18,21,22,23][i])
  const h={days,units:Object.fromEntries(days.map((d,i)=>[d,{'510300':100+i}])),nav:{'510300':Object.fromEntries(days.map((d,i)=>[d,4+i*.1]))}}
  const q={day,rows:[quote,normalize({...row,code:'563360'})]}
  const v=report(q,h,null,null,true)
  assert.equal(v.hist.flow,4.5)
  assert.equal(v.hist.five,21.5)
  assert.equal(v.hist.twenty,null)
  assert.equal(v.n,1)
  assert.equal(v.net,4000)
  assert.equal(report(q,h).n,2)
  assert.equal(csv(v,day).trim().split('\n').length,v.rows.length+1)
  delete h.units[days[2]]
  assert.equal(report(q,h).hist.five,null)
  delete h.nav['510300'][day]
  assert.equal(report(q,h).hist.flow,null)
})
test('只累计同日、同分钟的完整快照',()=>{
  const q={day,rows:[quote]}
  const m={day,values:{'510300':{'0930':11,'0931':80},'510050':{'0931':26}}}
  assert.deepEqual(report(q,null,m).timed.points,[['0931',106]])
  assert.equal(report(q,null,{...m,day:'2026-12-22'}).timed.n,0)
})
