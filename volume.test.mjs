import test from 'node:test'
import assert from 'node:assert/strict'
import {createVolume,readMarketHistory,readMarketQuote} from './volume.mjs'

const day='2026-12-24',previous='2026-12-23',cal={day,trade:true,previous}
const closed=day+' 15:10:00'
const codes=['sh000002','sz399107','bj899050']
function quote(time='150002',date='20261224'){
  return codes.map((c,i)=>{
    const fields=Array(65).fill('')
    Object.assign(fields,{2:c.slice(2),6:[380481997,475297993,4724088][i],30:date+time,
      35:'1/2/'+[539961642260,657861375738,7701949003][i],61:'ZS'})
    return 'v_'+c+'="'+fields.join('~')+'";'
  }).join('\n')
}
function history(){
  return codes.map((c,i)=>{
    const v=[395216128,522732704,5019977][i],money=[59100776,71946224,811871.56][i]
    const hq=[day,previous,'2026-12-22','2026-12-21'].map(d=>[d,'1','1','0','0%','1','1',String(v),String(money),'-'])
    return {code:'zs_'+c.slice(2),status:0,hq}
  })
}

test('腾讯按手、元换算为亿股和亿元，三市只各计一次',()=>{
  const raw=quote()
  const row=readMarketQuote(raw+'\n'+raw,closed)
  assert.equal(row.all.volume,860.504078)
  assert.equal(row.all.amount,12055.24967)
  assert.equal(row.bj.volume,4.724088)
  assert.equal(row.live,false)
  assert.equal(readMarketQuote(raw.replace('v_bj899050','v_sz399006'),closed),null)
  assert.equal(readMarketQuote(raw.replace('20261224','20261223'),closed),null)
  assert.equal(readMarketQuote(raw.replace('/539961642260','/'),closed),null)
  assert.equal(readMarketQuote(raw.replace('150002','145959'),closed).live,true)
})

test('搜狐历史数据按日期和代码对齐，万元换为亿元，缺一市不记总量，当天未确认不录入',()=>{
  const payload=history().reverse()
  payload[0].hq.splice(2,1)
  const rows=readMarketHistory(payload,day)
  assert.deepEqual(rows[previous].all,{volume:922.968809,amount:13185.887156})
  assert.equal(rows[previous].previous,'2026-12-22')
  assert.equal(rows['2026-12-22'],undefined)
  assert.equal(rows[day],undefined)
})

test('盘中只给实时累计，收盘后持久化，回看旧日报不附带未来交易数据',async()=>{
  let saved={},time='103000'
  const service=createVolume({load:()=>saved,save:(k,v)=>{assert.equal(k,'volume-history');saved=v},
    get:async url=>url.includes('sohu')?JSON.stringify(history()):quote(time)})
  await service.tick(day+' 10:30:00',cal)
  assert.equal(service.view(day+' 10:30:00',cal).current.live,true)
  assert.equal(saved[day],undefined)
  assert.equal(service.view(closed,cal,previous).current,null)
  time='150002'
  await service.tick(closed,cal)
  assert.equal(saved[day].all.volume,860.504078)
  assert.equal(service.view(closed,cal).current,null)
  const old=service.view(closed,cal,'2026-12-22')
  assert.equal(old.rows.at(-1).day,'2026-12-22')
  assert.equal(old.current,null)
  const restart=createVolume({load:()=>saved,save:()=>assert.fail('不覆盖完整日报'),get:async()=>{throw Error('离线')}})
  await restart.tick(day+' 17:30:00',cal)
  assert.equal(restart.view(closed,cal).rows.at(-1).all.volume,860.504078)
})

test('周末仅补齐历史，缺市的实时行情不与缓存拼接',async()=>{
  const service=createVolume({load:()=>null,save:()=>{},
    get:async url=>url.includes('sohu')?JSON.stringify(history()):quote().split('\n')[0]})
  await service.tick(closed,cal)
  assert.equal(service.view(closed,cal).rows.at(-1).day,previous)
  const weekend='2026-12-26 14:30:00'
  await service.tick(weekend,null)
  const s=service.view(weekend,null)
  assert.equal(s.phase,'休市')
  assert.equal(s.current,null)
  assert.equal(s.rows.at(-1).day,day)
})
