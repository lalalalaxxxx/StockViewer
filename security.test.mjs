import test from 'node:test'
import assert from 'node:assert/strict'
import {readQuote,securitySymbol,aggregate,normalizeBars,minuteBars,buildFrames,createSecurities} from './security.mjs'
import {technical,sma} from './web/indicators.mjs'

function fixture(symbol,type,opts={}){
  const a=Array(66).fill('')
  Object.assign(a,{1:'示例证券',2:symbol.slice(2),3:'10.01',4:'10',5:'9.8',6:'310',30:'20261224143000',32:'.10',
    33:'10.10',34:'9.6',35:'10.01/310/310000',38:'1.1',39:'-25',43:'5',46:'2.18',61:type},opts)
  return 'v_'+symbol+'="'+a.join('~')+'";\n'
}
test('区分同号股票和指数，保留负 PE，剔除不支持的代码及类型',()=>{
  assert.equal(securitySymbol('000001'),'sz000001')
  assert.equal(securitySymbol('sh000001'),'sh000001')
  assert.equal(securitySymbol('sh600519'),null)
  assert.equal(securitySymbol('920001'),'bj920001')
  assert.equal(securitySymbol('600519?x'),null)
  const q=readQuote(fixture('sh600519','GP-A'),'600519')
  assert.equal(q.pe,-25)
  assert.equal(q.pb,2.18)
  assert.equal(q.amount,310000)
  assert.equal(readQuote(fixture('sh600519','ZS'),'600519'),null)
  assert.equal(readQuote(fixture('sh000001','ZS'),'000001'),null)
})

test('ETF 不套用公司 PE/PB，仅展示已映射且同日的指数估值',()=>{
  const fund=fixture('sh510300','ETF')
  const index=fixture('sh000300','ZS',{1:'沪深300',39:'13.00'})
  const q=readQuote(fund+index,'510300')
  assert.equal(q.pe,null)
  assert.equal(q.pb,null)
  assert.equal(q.benchmark.name,'沪深300')
  assert.equal(q.benchmark.pe,13)
  assert.equal(readQuote(fund+index.replace('20261224','20261223'),'510300').benchmark,null)
  assert.equal(readQuote(fixture('sh518880','ETF')+index,'518880').benchmark,null)
  assert.equal(readQuote(fixture('sz300750','GP-A-CYB',{39:'',46:'0'}),'300750').pe,null)
})

test('日线去重排序，跨年同周保持一根周 K，年线分别统计开高低收和成交量',()=>{
  const raw=[['2027-01-04',6,9,10,5,60],['2026-12-31',7,6,8,5,50],['2027-01-01',6,5,7,5,20],
    ['2027-01-01',6,5,7,4,30],['2027-01-05',11,10,8,7,44]]
  const bars=normalizeBars(raw)
  assert.equal(bars.length,3)
  assert.deepEqual(aggregate(bars,'week'),[['2027-01-01',7,5,8,4,80],['2027-01-04',6,9,10,5,60]])
  assert.deepEqual(aggregate(aggregate(bars,'month'),'year'),[['2026-12-31',7,6,8,5,50],['2027-01-04',6,9,10,4,90]])
})

test('刷新当前交易日只替换末根，周、月、年不重复加入成交量',()=>{
  const day=[['2026-12-23',9,10,11,8,200],['2026-12-24',9.8,10,10.1,9.6,80]]
  const history={day,week:aggregate(day,'week'),month:aggregate(day,'month')}
  const q=readQuote(fixture('sh600519','GP-A'),'600519')
  const frames=buildFrames(history,q)
  assert.deepEqual(frames.year,[['2026-12-24',9,10.01,11,8,510]])
  assert.deepEqual(frames.month,frames.year)
  assert.deepEqual(frames.week,frames.year)
  assert.equal(frames.day.length,2)
  assert.equal(day.at(-1)[5],80)
})

test('分时按分钟差分成交量，排除午休和其他日期，保留 ETF 精度',()=>{
  const days=[{date:'20261224',data:['0930 4.003 100','0931 4.005 135','1200 4.008 140','1300 4.009 160','1301 4.011 10']}]
  const bars=minuteBars(days,'2026-12-24')
  assert.equal(bars.length,4)
  assert.equal(bars[1][2],4.005)
  assert.deepEqual(bars.map(r=>r[5]),[100,35,25,null])
  assert.deepEqual(minuteBars(days,'2026-12-23'),[])
})

test('均线从第 N 根起算，MACD 使用双倍差值，RSI 有预热和边界',()=>{
  assert.deepEqual(sma([1,2,3,4],3),[null,null,2,3])
  const bars=Array.from({length:120},(_,i)=>[null,null,i+1])
  const {ma,dif,dea,macd,rsi}=technical(bars)
  for(const n of [5,10,20,30,60,120]){
    assert.equal(ma[n][n-2],null)
    assert.equal(ma[n].at(-1),120-(n-1)/2)
  }
  assert.equal(rsi[13],null)
  assert.equal(rsi[14],100)
  assert.equal(technical(bars.slice().reverse()).rsi[14],0)
  assert.equal(technical(bars.map(()=>[null,null,1])).rsi[14],50)
  assert.ok(Math.abs(dif[1]-(2/13-2/27))<1e-8)
  assert.ok(Math.abs(dea[1]-dif[1]/5)<1e-8)
  assert.equal(macd[1],2*(dif[1]-dea[1]))
})

test('并发详情复用请求，盘中轮询不会反复下载全量历史',async()=>{
  let time=Date.parse('2026-12-24T14:30:00+08:00'),calls=0
  const get=async url=>{
    calls++
    if(url.includes('qt.gtimg'))return fixture('sh600519','GP-A')
    if(url.includes('query?'))return {data:{sh600519:{data:[]}}}
    const p=url.split(',')[1]
    return {data:{sh600519:{[p]:[['2026-12-23',9,10,11,8,200]]}}}
  }
  const api=createSecurities({get,now:()=>time})
  const [a,b]=await Promise.all([api.view('600519',true),api.view('600519',true)])
  assert.equal(a,b)
  assert.equal(calls,5)
  time+=15000
  await api.view('600519',true)
  assert.equal(calls,7)
  assert.equal(await api.view('12345z',true),null)
  assert.equal(calls,7)
})
