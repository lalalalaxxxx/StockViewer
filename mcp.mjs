// Read-only stdio bridge. It never opens a broker session or places orders.
import {createInterface} from 'node:readline'
import {readFileSync,existsSync} from 'node:fs'
import {codes,quotes,stamp,period} from './market.mjs'
import {report} from './analysis.mjs'
const tools=[
  {name:'etf_snapshot',description:'查看沪深宽基 ETF 成交、估算主动方向和净申赎。默认只看 2025 年末汇金直接列名样本。不能识别当日交易账户。',
    inputSchema:{type:'object',properties:{scope:{type:'string',enum:['huijin','all'],default:'huijin'}},additionalProperties:false}},
  {name:'etf_detail',description:'查询一只池内 ETF 的最新行情、历史份额和 2025 年报列名持仓。',
    inputSchema:{type:'object',properties:{code:{type:'string',enum:codes}},required:['code'],additionalProperties:false}}
].map(t=>({...t,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true}}))
async function readMarket(){
  try {
    const r=await fetch('http://127.0.0.1:'+Number(process.env.ETF_PORT||8765)+'/api/state',{signal:AbortSignal.timeout(2000)})
    const state=await r.json()
    if(r.ok && state?.views?.length===2) return state
  } catch {}
  const q=await quotes()
  const file=new URL('./data/history.json',import.meta.url)
  const h=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null
  return {day:q.day,at:q.at,phase:period(stamp()),histAt:h?.at,issues:['未连接常驻看板，份额取自本机缓存',...h?.issues??[]],
    views:[false,true].map(core=>report(q,h,null,null,core))}
}
async function callTool({name,arguments:a={}}){
  const detail=name==='etf_detail'
  if(!tools.some(t=>t.name===name)) throw Error('工具不存在')
  if(detail?!codes.includes(a.code):!['all','huijin'].includes(a.scope??'huijin')) throw Error('请核对参数')
  const m=await readMarket()
  const v=m.views[detail||a.scope==='all'?0:1]
  const {hist,rows,n,amount,buy,sell,net,main,mainN,directional,groups}=v
  const {trend,...stat}=hist
  const payload={
    note:'金额单位为元，份额单位为份，涨跌幅及年报比例单位为%。net 是内外盘估算主动净额，main 是东财主力净额，flow 是份额日差乘单位净值。均无法确认国家队当日交易。holder 为 2025 年末列名的 [份额,占比]。',
    day:m.day,phase:m.phase,now:stamp(),collectedAt:m.at,shareDay:hist.day,shareCheckedAt:m.histAt,
    warnings:[m.qError,...m.issues].filter(Boolean),
    data:detail?rows.find(r=>r.code===a.code):{scope:a.scope??'huijin',latestTime:rows.map(r=>r.time).filter(Boolean).sort().at(-1),n,expected:rows.length,amount,buy,sell,net,directional,main,mainN,groups,subscriptions:stat}
  }
  return {content:[{type:'text',text:JSON.stringify(payload)}]}
}
function send(value){process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n')}
const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  let req
  try {req=JSON.parse(line)}catch{send({id:null,error:{code:-32700,message:'Invalid JSON'}});continue}
  if(!req || req.jsonrpc!=='2.0'){send({id:null,error:{code:-32600,message:'Invalid request'}});continue}
  const {id,method,params={}}=req
  if(id===undefined) continue
  if(method==='initialize')send({id,result:{protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],capabilities:{tools:{}},serverInfo:{name:'etf-watch',version:'1.0.0'}}})
  else if(method==='ping')send({id,result:{}})
  else if(method==='tools/list')send({id,result:{tools}})
  else if(method==='tools/call'){
    try{send({id,result:await callTool(params)})}
    catch(e){send({id,result:{isError:true,content:[{type:'text',text:e.message}]}})}
  }else send({id,error:{code:-32601,message:'Method not found'}})
}
