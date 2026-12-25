import test from 'node:test'
import assert from 'node:assert/strict'
import { createFlow, flowIds, readSnapshot, readFlows, flowView } from './flow.mjs'
import { parseEast } from './market.mjs'

const now='2026-12-25 10:05:35',end='2026-12-25 15:01:00'
const cal={day:'2026-12-25',trade:true,previous:'2026-12-24'}
const ids=flowIds()
const fixture=(id,t=now)=>({
  f12:id.slice(2),f13:+id[0],f124:Date.parse(t.replace(' ','T')+'+08:00')/1000,
  f62:12,f64:100,f65:90,f66:10,f70:37,f71:35,f72:2,f76:40,f77:43,f78:-3,f82:11,f83:20,f84:-9
})
const list=(...diff)=>({data:{diff}})
const snapshot=t=>list(...ids.map(id=>fixture(id,t)))
const lines=(klines,id=ids[0])=>({data:{code:id.slice(2),market:+id[0],klines}})
const daily=['2026-12-23,14,-4,-10,10,4','2026-12-24,-30,20,10,-20,-10']
const minute=['2026-12-25 10:05,-10,9,1,-5,-5','2026-12-25 10:06,23,-20,-3,10,13']

test('沪深只汇总指定两市，主力按大单和超大单合计，散户不取主力的反数',()=>{
  const a=fixture(ids[0]),b=fixture(ids[1]),other=fixture('0.399006')
  const r=readSnapshot(list(other,b,a),ids,now)
  assert.equal(r.time,'10:05:35')
  assert.deepEqual(r.buy,{super:200,large:74,medium:80,small:22,main:274})
  assert.deepEqual(r.sell,{super:180,large:70,medium:86,small:40,main:250})
  assert.equal(r.main,24)
  assert.equal(r.small,-18)
  assert.equal(r.medium,-6)
  assert.equal(r.small+r.medium+r.main,0)
  assert.deepEqual(parseEast(list({...a,f14:'上证指数',f2:3200,f3:1,f6:1e7})),[])
})

test('拒绝缺市、跨日、过度错时和未来快照，区分缺项和零',()=>{
  const a=fixture(ids[0]),b=fixture(ids[1])
  for(const t of ['2026-12-24 15:00:00','2026-12-25 10:00:00','2026-12-25 10:07:00']){
    assert.equal(readSnapshot(list(a,fixture(ids[1],t)),ids,now),null)
  }
  assert.equal(readSnapshot(list(a,a),ids,now),null)
  assert.equal(readSnapshot(list(a,{...b,f84:'-'}),ids,now),null)
  const r=readSnapshot(list({...a,f64:'-',f82:0},{...b,f82:0}),ids,now)
  assert.equal(r.buy.main,null)
  assert.equal(r.buy.small,0)
  assert.equal(r.sell.main,250)
})

test('区分深市个股和沪市指数，个股备用接口按同一分档读取',()=>{
  assert.deepEqual(flowIds('000001'),['0.000001'])
  assert.deepEqual(flowIds('sh000001'),['1.000001'])
  assert.deepEqual(flowIds('510300'),['1.510300'])
  assert.deepEqual(flowIds('159915'),['0.159915'])
  assert.equal(flowIds('sh600519'),null)
  const body={data:{f57:'600519',f86:fixture(ids[0]).f124,f137:12,f138:100,f139:90,f140:10,
    f141:37,f142:35,f143:2,f144:40,f145:43,f146:-3,f147:11,f148:20,f149:-9}}
  assert.deepEqual(readSnapshot(body,['1.600519'],now),readSnapshot(list(fixture('1.600519')),['1.600519'],now))
  assert.equal(readSnapshot(body,['1.510300'],now),null)
})

test('分时净额是开盘以来累计值，拒绝未来、午间、重复及错误证券数据',()=>{
  const invalid=['2026-12-25 10:07,32,4,5,6,7','2026-12-25 09:30,-,4,5,6,7','2026-12-25 12:00,32,4,5,6,7']
  const m=readFlows(lines([...invalid,...minute.slice().reverse(),minute[1]]),ids[0],now,false)
  assert.equal(m.length,2)
  assert.deepEqual(m.at(-1),{day:cal.day,time:'10:06:00',main:23,small:-20,medium:-3,large:10,super:13})
  assert.equal(readFlows(lines(invalid.slice(-1)),ids[0],end,false).length,0)
  assert.deepEqual(readFlows(lines(daily),ids[1],now,true),[])
  const v=flowView({days:[],minutes:m,quote:null},now,cal)
  assert.equal(v.current.main,23)
  assert.equal(v.current.buy,undefined)
})

test('盘中不写入当日日线，收盘总结按日期截断，缺日不借用其他交易日',()=>{
  const days=readFlows(lines([...daily,'2026-12-25,1,2,-3,1,0']),ids[0],now,true)
  assert.equal(days.length,2)
  const data={days,quote:readSnapshot(snapshot(now),ids,now),minutes:readFlows(lines(minute),ids[0],now,false)}
  const v=flowView(data,now,cal,'2026-12-23')
  assert.equal(v.current.main,14)
  assert.equal(v.days.length,1)
  assert.deepEqual(v.minutes,[])
  assert.equal(v.closed,true)
  assert.equal(flowView(data,now,cal,cal.day).current,null)
  assert.equal(flowView(data,now,cal,'2026-12-22').current,null)
  assert.equal(flowView(data,'2026-12-25 10:09:00',cal).delayed,true)
})

test('并发刷新合并请求，数据过期保留时间，收盘分项存档后不会被历史净额覆盖',async()=>{
  let saved,count=0,fail=false
  const get=async url=>{
    count++
    if(fail)throw Error('source unavailable')
    if(url.includes('daykline'))return lines([...daily,'2026-12-25,1,2,-3,1,0'])
    if(url.includes('kline'))return lines(minute)
    return snapshot(now)
  }
  const opts={load:()=>saved,save:(k,v)=>{assert.equal(k,'market-flow');saved=structuredClone(v)},get}
  const f=createFlow(opts)
  await Promise.all([f.tick(now,cal),f.tick(now,cal)])
  await f.tick('2026-12-25 10:05:55',cal)
  assert.equal(count,3)
  const v=await f.view(now,cal)
  assert.equal(v.current.main,24)
  assert.equal(v.days.length,2)
  fail=true
  const later='2026-12-25 10:10:00'
  await f.tick(later,cal)
  assert.equal((await f.view(later,cal)).delayed,true)
  assert.equal((await f.view(later,cal)).current.main,24)
  f.ingest(snapshot('2026-12-25 15:00:00'),end)
  f.ingest(snapshot(now),end)
  fail=false
  const restored=createFlow(opts)
  await restored.tick(end,cal)
  const full=await restored.view(end,cal,null,cal.day)
  assert.equal(full.closed,true)
  assert.equal(full.current.main,24)
  assert.equal(full.current.sell.small,40)
  assert.equal(full.days.length,3)
})

test('证券按需取数与市场存档隔离，同一证券请求复用',async()=>{
  let count=0
  const f=createFlow({load:()=>null,save:()=>assert.fail(),get:async url=>{
    count++
    assert.ok(url.includes('1.510300')&&!url.includes('secid2'))
    return url.includes('ulist')?list(fixture('1.510300')):lines(daily,'1.510300')
  }})
  const [a,b]=await Promise.all([f.view(now,cal,'510300'),f.view(now,cal,'510300')])
  assert.equal(count,3)
  assert.deepEqual(a,b)
  assert.equal(a.current.main,12)
  assert.equal((await f.view(now,cal)).current,null)
  assert.equal(await f.view(now,cal,'123456'),null)
})
