import test from 'node:test'
import assert from 'node:assert/strict'
import {venue,parseSearch,tencentRows,sinaRows,createWatchlist} from './watchlist.mjs'
import {createAlerts,defaults,sample} from './alerts.mjs'
import {report} from './analysis.mjs'

const base={code:'600519',name:'测试公司',kind:'A股',market:'SH',price:100,amount:100000,pct:0,time:'2025-02-07 10:30:00'}
function quote(time,price,pct=0,code='600519'){
  return {...base,code,price,pct,time:'2025-02-07 '+time}
}
function fixture(){
  const db=new Map()
  return {load:key=>structuredClone(db.get(key)),save:(k,v)=>db.set(k,structuredClone(v))}
}
const mockResolve=async ([code])=>[{...base,code}]
const a='a'.repeat(32),b='b'.repeat(32)
test('沪深北代码、名称和行情类型校验，排除指数及非交易标的',()=>{
  for(const [c,m] of [['600519','sh'],['688981','sh'],['000001','sz'],['300750','sz'],['920001','bj'],['159941','sz'],['588000','sh']])assert.equal(venue(c),m)
  assert.equal(venue('600519,000001'),null)
  const s='v_hint="sh~600519~\\u8d35\\u5dde\\u8305\\u53f0~gzmt~GP-A^sh~000001~上证指数~szzs~ZS^sz~159941~纳指ETF~nz~QDII-ETF^hk~00001~长和~ch~GP"'
  const found=parseSearch(s)
  assert.deepEqual(found.map(x=>x.name),['贵州茅台','纳指ETF'])
  const arr=Array(63).fill('')
  Object.assign(arr,{0:'v_sh600519="1',1:'贵州茅台',2:'600519',3:'1000.02',30:'20250207103001',32:'0.01',35:'1000.02/123/12345678',61:'GP-A'})
  assert.equal(tencentRows(arr.join('~'))[0].price,1000.02)
  arr[61]='ZS'
  assert.equal(tencentRows(arr.join('~')).length,0)
  const data=Array(33).fill('')
  Object.assign(data,{0:'测试',2:'100',3:'102',9:'125000',30:'2025-02-07',31:'10:30:01'})
  const line='var hq_str_sh600519="'+data.join(',')+'";'
  assert.equal(sinaRows(line,new Map()).length,0)
  assert.equal(sinaRows(line,new Map([[base.code,base]]))[0].pct,2)
})
test('自选可持久保存，重复添加、采集中移除和暂缺报价正确处理',async()=>{
  const opts={...fixture(),resolve:mockResolve,fetchPrices:async()=>[]}
  const s=createWatchlist(opts)
  const add=()=>s.change({action:'add',code:base.code})
  await Promise.all([add(),add()])
  assert.equal(s.items().length,1)
  await s.collect()([])
  assert.equal(s.items()[0].unavailable,true)
  assert.equal(s.items()[0].price,100)
  await s.change({action:'mute',code:base.code,muted:true})
  assert.equal(createWatchlist(opts).items()[0].muted,true)
  const pending=s.collect()
  await s.change({action:'remove',code:base.code})
  assert.deepEqual(await pending([]),[])
  assert.equal(createWatchlist(opts).items().length,0)
  await assert.rejects(s.change({action:'add',code:'999999'}))
})
test('自选和宽基重叠时复用报价，不扩大报表范围',async()=>{
  let count=0
  const list=createWatchlist({...fixture(),resolve:mockResolve,fetchPrices:async rows=>{count+=rows.length;return rows}})
  for(const code of ['510300',base.code])await list.change({action:'add',code})
  const rows=await list.collect()([{...base,code:'510300'}])
  assert.equal(count,1)
  assert.equal(rows.length,2)
  assert.equal(report({day:'2025-02-07',rows}).n,1)
  assert.equal(report({day:'2025-02-07',rows}).amount,100000)
})
test('主动通知按设备推送，1 分钟急拉、反向急跌、静音、阈值与免打扰',async()=>{
  const events=[],watch=[{...base}]
  const opts={...fixture(),watchItems:()=>watch,onEvents:(id,ev)=>events.push([id,ev])}
  const s=createAlerts(opts)
  await s.update(a,{config:{...defaults,scope:'watch'}})
  await s.update(b,{config:{...defaults,quick:3,scope:'core'}})
  function tick(t,p){
    const r=quote(t,p)
    s.check({day:'2025-02-07',rows:[r]},'交易时段',r.time)
    return r
  }
  tick('10:30:00',100)
  tick('10:30:15',100.05)
  assert.equal(events.length,0)
  const up=tick('10:31:00',100.8)
  assert.equal(s.metrics(up,up.time).quick,0.8)
  assert.equal(events[0][0],a)
  assert.match(events[0][1][0].text,/1 分钟急拉 \+0.80%/)
  tick('10:31:15',101.15)
  assert.equal(events.length,1)
  tick('10:32:00',99.6)
  assert.equal(events.length,2)
  assert.match(events[1][1][0].text,/1 分钟急跌/)
  assert.equal(s.view(b).events.length,0)
  watch[0].muted=true
  tick('10:33:00',108)
  assert.equal(events.length,2)
  assert.equal(createAlerts(opts).view(a).events.length,2)
})
test('仅自选过滤无关宽基，重叠证券多周期触发合并一条',async()=>{
  const s=createAlerts({...fixture(),watchItems:()=>[{code:'510300'}]})
  await s.update(a,{config:{...defaults,scope:'watch'}})
  for(const time of ['10:00:00','10:04:00','10:05:00']){
    const r=quote(time,time==='10:05:00'?103:100,time==='10:05:00'?3:0,'510300')
    s.check({day:'2025-02-07',rows:[r,{...r,code:'510050'}]},'交易时段',r.time)
  }
  assert.equal(s.view(a).events.length,1)
  assert.match(s.view(a).events[0].text,/1 分钟急拉.*5 分钟急拉.*当日/)
})
test('短时指标不跨午休，延迟或缺少足够采样时不补假价格',()=>{
  const book={}
  for(const t of ['11:30:00','13:00:00','13:01:28']){
    const r=quote(t,108)
    const [m]=sample(book,{day:'2025-02-07',rows:[r]},'交易时段',r.time)
    assert.equal(m.quick,null)
    assert.equal(m.fast,null)
  }
})
