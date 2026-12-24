import test from 'node:test'
import assert from 'node:assert/strict'
import {createClose,readBreadth} from './close.mjs'

const day='2026-12-24', previous='2026-12-23', cal={day,trade:true,previous}
const t=hm=>day+' '+hm+':00'
const days=[]
for(let i=0;days.length<25;i++){
  const d=new Date(Date.parse(day)-i*86400000)
  if(d.getUTCDay()%6)days.unshift(d.toISOString().slice(0,10))
}
const breadth=d=>'A股日复盘归档（'+d+'） <span>当日涨 1,000 家、跌 4,300 家</span>，按当日收盘统计。 全 A 中位数涨跌 -1.07%'
const fallback=(d,time)=>'<span class="market-activity-time">'+d+' '+time+':00</span> 上涨 912 下跌 4248 平盘 76'
function fixture(){
  const f={archive:null,requests:0,writes:0}
  const get=async url=>{
    f.requests++
    if(url.includes('yyqyx')){
      const d=url.split('/').at(-1)
      return breadth(f.noBreadth&&d===day?previous:d)
    }
    if(url.includes('legulegu'))return fallback(day,f.fallback??'14:55')
    const code=url.match(/(?:sh|sz)\d{6}/)[0]
    const bars=days.map((d,i)=>[d,'100',100+i])
    if(f.missing===code)bars.pop()
    if(f.gap===code)bars.splice(-5,1)
    const quote={3:124,30:f.early?'20261224145959':'20261224150002'}
    const minute=days.map((d,i)=>{
      const amount=code==='sh000001'?(100+i)*1e8:code==='sz399001'?2*(100+i)*1e8:900e8
      const close=f.mismatch===code&&d===day?99:100+i
      const data=['1130 111 1 1','1430 121 1 1','1500 '+close+' 123 '+amount]
      if(d===day&&(f.early||f.noMinute===code))data.pop()
      return {date:d.replaceAll('-',''),data}
    })
    const feed=url.includes('query?')?{data:minute}:{day:bars,qt:{[code]:quote}}
    return {data:{[code]:feed}}
  }
  f.create=()=>createClose({load:()=>f.archive,save:(k,v)=>{
    assert.equal(k,'close-reports')
    f.archive=structuredClone(v)
    f.writes++
  },get})
  return f
}

test('15:10 前仅生成过往日报，切换交易日自动发布，不重复生成',async()=>{
  const f=fixture(),service=f.create()
  await service.tick(t('15:09'),cal)
  const pre=service.view(t('15:09'),cal)
  assert.deepEqual(pre.days,[previous,'2026-12-22','2026-12-21'])
  assert.equal(pre.report.rows[0].price,123)
  assert.equal(pre.report.dates.at(-1),previous)
  assert.equal(pre.report.rows[0].ma5,121)
  assert.equal(pre.report.amount,369)
  assert.match(pre.status,/15:10/)
  const job=service.tick(t('15:10'),cal)
  assert.equal(service.tick(t('15:10'),cal),job)
  await job
  const s=service.view(t('15:11'),cal)
  assert.equal(s.days.length,4)
  assert.equal(s.days[0],day)
  assert.deepEqual(service.view(t('16:10'),cal,previous).report,pre.report)
  const n=f.requests
  await service.tick(t('17:00'),cal)
  await f.create().tick(t('20:00'),cal)
  assert.equal(f.requests,n)
  assert.equal(f.writes,2)
})

test('均线含当日、区间涨跌用回溯交易日，沪深成交额不重复叠加创业板',async()=>{
  const f=fixture()
  await f.create().tick(t('15:10'),cal)
  const report=f.archive[day],sh=report.rows[0]
  assert.equal(report.rows.length,9)
  assert.equal(sh.ma5,122)
  assert.equal(sh.ma20,114.5)
  assert.equal(sh.five,4.2017)
  assert.equal(sh.twenty,19.2308)
  assert.equal(sh.pct,.813)
  assert.equal(sh.series[0],0)
  assert.equal(sh.series.at(-1),sh.twenty)
  assert.equal(sh.noon,-9.7561)
  assert.equal(sh.tail,2.4793)
  assert.equal(report.amount,372)
  assert.equal(report.prior,369)
  assert.equal(report.breadth.median,-1.07)
  assert.match(report.headline,/三大指数齐涨，多数个股收跌/)
  assert.match(report.notes.at(-1)[1],/增加 3.00 亿元/)
})

test('收盘确认迟到、分时冲突或主指数缺失，推迟发布并重试',async()=>{
  const f=fixture(),service=f.create()
  f.early=true
  await service.tick(t('15:10'),cal)
  assert.equal(f.archive[day],undefined)
  assert.match(service.view(t('15:11'),cal).status,/等待/)
  const n=f.requests
  await service.tick(t('15:14'),cal)
  assert.equal(f.requests,n)
  f.early=false
  f.mismatch='sh000001'
  await service.tick(t('15:15'),cal)
  assert.equal(f.archive[day],undefined)
  f.mismatch=null
  f.missing='sz399006'
  await service.tick(t('15:20'),cal)
  assert.equal(f.archive[day],undefined)
  f.missing=null
  await service.tick(t('15:25'),cal)
  assert.equal(f.archive[day].day,day)
})

test('缺项先发主体，迟到的全 A 统计替换沪深口径，补齐时保留已确认值',async()=>{
  const f=fixture(),service=f.create()
  f.noBreadth=true
  f.noMinute='sz399001'
  f.missing='sh000852'
  f.gap='sh000905'
  await service.tick(t('15:10'),cal)
  const early=f.archive[day]
  assert.equal(early.amount,null)
  assert.equal(early.breadth,null)
  assert.equal(early.rows.find(r=>r.code==='sh000905').ma5,null)
  assert.ok(!early.notes.find(n=>n[0]==='风格'))
  f.fallback='15:05'
  f.noMinute=f.missing=f.gap=null
  await service.tick(t('15:15'),cal)
  assert.equal(f.archive[day].breadth.source,'hs')
  assert.equal(f.archive[day].amount,372)
  f.noBreadth=false
  f.noMinute='sz399001'
  f.missing='sh000852'
  await service.tick(t('15:20'),cal)
  assert.equal(f.archive[day].breadth.source,'all')
  assert.equal(f.archive[day].amount,372)
  assert.equal(f.archive[day].rows.length,9)
  assert.ok(f.archive[day].notes.find(n=>n[0]==='风格'))
})

test('涨跌家数只采用同日收盘，过滤占位页、错误日期和盘中时间',()=>{
  assert.equal(readBreadth(breadth(previous),day),null)
  assert.equal(readBreadth('<script>'+breadth(day)+'</script>',day),null)
  assert.equal(readBreadth(fallback(previous,'15:05'),day,'hs'),null)
  assert.equal(readBreadth(fallback(day,'14:59'),day,'hs'),null)
  assert.deepEqual(readBreadth(breadth(day),day),{source:'all',up:1000,down:4300,median:-1.07})
})

test('交易所休市日与周末不生成当日总结，盘后重启可补生成',async()=>{
  const f=fixture(),service=f.create()
  const holiday={...cal,trade:false}
  await service.tick(t('18:10'),holiday)
  assert.equal(f.archive[day],undefined)
  assert.equal(service.view(t('18:10'),holiday).status,'今日休市')
  const restarted=f.create()
  await restarted.tick(t('19:10'),cal)
  const sat='2026-12-26 18:00:00'
  await restarted.tick(sat,null)
  const s=restarted.view(sat,null)
  assert.equal(s.status,'今日休市')
  assert.equal(s.report.day,day)
  assert.equal(restarted.view(sat,null,'2026-12-26').report,null)
})
