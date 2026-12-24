import test from 'node:test'
import assert from 'node:assert/strict'
import {sample,evaluate,settings,defaults,deviceId,parseSubscription,createAlerts} from './alerts.mjs'

const session='交易时段'
const day='2026-12-24'
const tick=(t,price=4,pct=0,d=day)=>({day:d,rows:[{code:'510300',name:'ETF',time:d+' '+t,price,pct,amount:60000}]})
function take(book,t,price,pct=0){
  return sample(book,tick(t,price,pct),session,day+' '+t)
}
const profile=()=>({config:defaults,latches:{}})
test('五分钟快速上涨和快速下跌，涨跌分开提醒，相同方向去重',()=>{
  const book={}, p=profile()
  assert.equal(take(book,'09:30:00',4)[0].fast,null)
  const up=take(book,'09:35:00',4.04)
  assert.equal(up[0].fast,1)
  assert.equal(evaluate(p,up).length,1)
  assert.equal(evaluate(p,up).length,0)
  assert.equal(evaluate(p,take(book,'09:40:00',3.99)).length,1)
  assert.equal(take(book,'09:40:00',3.99).length,0)
})
test('涨跌幅达限、恢复、冷却和反向触发',()=>{
  const p=profile()
  const run=(t,pct)=>evaluate(p,take({},t,4,pct)).length
  assert.equal(run('09:45:00',2),1)
  assert.equal(run('10:05:00',2.03),0)
  assert.equal(run('10:05:15',1.5),0)
  assert.equal(run('10:05:30',2),1)
  assert.equal(run('10:05:45',0),0)
  assert.equal(run('10:06:00',2.2),0)
  assert.equal(run('10:06:15',-2.4),1)
})
test('收盘、午休、旧数据、隔夜和缺失基准价不触发五分钟报警',()=>{
  const book={}
  take(book,'11:30:00',4)
  assert.equal(take(book,'13:00:00',4.2)[0].fast,null)
  assert.equal(take(book,'13:04:00',4.3)[0].fast,null)
  assert.deepEqual(sample(book,tick('11:30:00'),session,day+' 11:35:00'),[])
  assert.deepEqual(sample(book,tick('13:00:00'),session,day+' 13:01:45'),[])
  assert.deepEqual(sample(book,tick('10:00:00'),'休市',day+' 10:00:00'),[])
  assert.deepEqual(sample(book,tick('10:00:00'),session,'2026-12-25 10:00:00'),[])
})
test('单设备订阅、进程重启、跨日清空和范围隔离',async()=>{
  const disk=new Map()
  const opts={load:k=>disk.get(k),save:(k,v)=>disk.set(k,structuredClone(v))}
  let service=createAlerts(opts)
  const a='a'.repeat(32),b='b'.repeat(32)
  await service.update(a,{config:defaults})
  await service.update(b,{config:{...defaults,daily:4}})
  service.check(tick('10:00:00',4,3),session,day+' 10:00:00')
  service=createAlerts(opts)
  service.check(tick('10:00:16',4,3),session,day+' 10:00:16')
  assert.equal(service.view(a).events.length,1)
  assert.equal(service.view(b).events.length,0)
  service.check(tick('10:00:00',4,0,'2026-12-25'),session,'2026-12-25 10:00:00')
  assert.equal(service.view(a).events.length,0)
  const p=profile();p.config={...defaults,scope:'core'}
  assert.equal(evaluate(p,[{code:'159338',daily:4,at:Date.now()}]).length,0)
})
test('阈值和推送服务范围检查',()=>{
  assert.throws(()=>settings({...defaults,fast:0}))
  assert.throws(()=>settings({...defaults,daily:'2'}))
  assert.equal(deviceId(''),false)
  assert.throws(()=>parseSubscription({endpoint:'https://example.org/test'}))
  assert.throws(()=>parseSubscription({endpoint:'http://web.push.apple.com/test'}))
})
