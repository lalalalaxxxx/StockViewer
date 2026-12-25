'use strict'
const $=id=>document.getElementById(id)
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const fmt=(v,d=2,sign=false)=>Number.isFinite(v)?(v>0&&sign?'+':'')+v.toFixed(d):'—'
const yi=(v,sign=false,d=2)=>fmt(Number.isFinite(v)?v/1e8:null,d,sign)
const tone=v=>v>0?'up':v<0?'down':''
const tagged=(v,text)=>`<span class="${tone(v)}">${text}</span>`
const clock=t=>t.slice(0,2)+':'+t.slice(2)
const when=t=>Date.parse(t.replace(' ','T')+'+08:00')
const hues=['#74adff','#63ddc9','#ad99ff','#f6ba74','#e889ac','#6bc8f1','#cad979','#a3b8cf']
let model, view, scope=1, style='turnover', groupType='index', type='price', sort='amount', order=-1, busy=false
function setTabs(name,key) {
  for(const b of $(name).children){
    const on=b.dataset.key===String(key)
    b.classList.toggle('selected',on)
    b.setAttribute('aria-pressed',String(on))
  }
}
function notice(text){$('message').textContent=text;$('message').hidden=!text||(!SNAPSHOT&&(closePage.active()||stockPage.active()||dividendPage.active()))}
function freshness(){
  const active=['交易时段','开盘竞价'].includes(model.phase)
  const last=view.rows.filter(x=>x.time).map(x=>x.time).sort().at(-1)
  $('date').textContent=model.day+' · '+view.n+'/'+view.rows.length+' 只'
  $('phase').textContent=model.phase
  $('phase').className=active?'on':''
  $('mode').textContent=SNAPSHOT?'离线快照':active?'每 15 秒采集':'盘中每 15 秒采集'
  $('asof').textContent=`行情源时间 ${last?.slice(11)??'—'}　采集 ${model.at.slice(5,16)}`
  const delayed=view.rows.filter(r=>r.time && when(model.now)-when(r.time)>90000)
  let warns=[]
  if(model.qError) warns.push(model.qError)
  if(view.n<view.rows.length) warns.push('有 '+(view.rows.length-view.n)+' 只缺少同日行情，未计入统计')
  if(active && delayed.length) warns.push(`${delayed.length} 只报价已超过 90 秒，汇总含滞后数据`)
  if(active && (model.qError||delayed.length)) {
    $('phase').textContent='报价滞后'
    $('phase').className=''
  }
  if(model.day!==model.now.slice(0,10)) warns.push('当前显示最近可用行情日 '+model.day)
  if(view.directional<view.n) warns.push('买卖方向仅覆盖 '+view.directional+' 只')
  notice(warns.join('。'))
}
function card(label,value,foot,dot,ratio,sign=false) {
  return `<div class="card" style="--dot:${dot}"><div class="label"><i></i>${label}</div>
  <strong class="${sign?tone(value):''}">${yi(value,sign)}<small>亿</small></strong><div class="small">${foot}</div>
  ${ratio!=null?`<div class="bar" style="width:${ratio}%"></div>`:''}</div>`
}
function summary(){
  const v=view
  const b=v.buy+v.sell>0?100*v.buy/(v.buy+v.sell):null
  const s=b==null?null:100-b
  $('intro').textContent=(scope?'跟踪 2025 年报中汇金直接持有的宽基 ETF。':'跟踪沪深两市 8 个指数的代表 ETF。')+'公开成交与申赎无法确认国家队当日买卖。'
  $('cards').innerHTML=card('累计成交额',v.amount,`${v.groups.length} 个指数 · ${v.n} 只 ETF`,'var(--blue)')+
    card('估算主动买入',v.buy,`买入金额占比 ${fmt(b)}%`,'var(--red)',b)+
    card('估算主动卖出',v.sell,`卖出金额占比 ${fmt(s)}%`,'var(--green)',s)+
    card('估算主动净额',v.net,v.mainN?`东财主力 ${tagged(v.main,yi(v.main,true))} 亿`:'东财主力暂缺',v.net<0?'var(--green)':'var(--red)',null,true)
  let offset=0
  const side=groupType==='side'
  const groups=side?[{index:'主动买入',amount:v.buy},{index:'主动卖出',amount:v.sell}]:v.groups
  const total=side?(v.directional?v.buy+v.sell:null):v.amount
  const colors=side?['#ff897b','#61dcac']:hues
  const arcs=groups.map((g,i)=>{
    if(!total || !g.amount) return ''
    const rate=100*g.amount/total
    const part=`<circle cx="60" cy="60" r="51" fill="none" stroke="${colors[i]}" stroke-width="13" pathLength="100" stroke-dasharray="${Math.max(.04,rate-.35)} 100" stroke-dashoffset="${-offset}"><title>${g.index}　${yi(g.amount)} 亿</title></circle>`
    offset+=rate
    return part
  }).join('')
  $('groups').innerHTML=`<div class="donut"><svg viewBox="0 0 120 120">${arcs}</svg><div><span class="small">${side?'买卖估算':'成交总额'}</span><strong>${yi(total)}</strong><span class="small">亿元</span></div></div>
    <div>${groups.map((g,i)=>`<div class="legend"><span><i style="--dot:${colors[i]}"></i>${g.index}</span><span>${yi(g.amount,false,side?2:1)}</span><b>${fmt(100*g.amount/total,1)}%</b></div>`).join('')}${side?`<div class="note">按内外盘估算 · ${v.directional}/${v.rows.length} 只</div>`:''}</div>`
  const top=v.rows.filter(r=>Number.isFinite(r.net)).sort((a,b)=>Math.abs(b.net)-Math.abs(a.net))[0]
  const comment=v.net*v.main<0?'两种口径方向相反，解读时应分开看。':'两种口径均不识别交易者身份。'
  const other=top?v.net-top.net:null
  const concentration=top && other*v.net<0?`剔除该只后，剩余样本合计 ${tagged(other,yi(other,true))} 亿元。`:''
  const mainText=v.mainN?`东财主力净额为 ${tagged(v.main,yi(v.main,true))} 亿元，覆盖 ${v.mainN} 只。${comment}`:'东财主力数据暂缺，以上估算仅反映成交主动方向。'
  $('insight').innerHTML=`<b>盘面解读</b><span>${top?`${esc(top.name)}（${top.code}）的主动净额绝对值最大，估算为 ${tagged(top.net,yi(top.net,true))} 亿元。`:''}${concentration}${mainText}</span>`
}
function chart(id,series,bars=false,net=false){
  const el=$(id), w=el.clientWidth, h=el.clientHeight
  const values=series.filter(p=>Number.isFinite(p[1])).map(p=>p[1]/1e8)
  el.onpointermove=el.onpointerleave=null
  if(!values.length || (!bars && values.length<2)){
    el.innerHTML=`<div class="empty">${net?'服务运行后开始按分钟记录主动净额。<br>至少需要两个盘中采样点。':'暂无可绘制的同日数据'}</div>`
    return
  }
  const lo=Math.min(0,...values), hi=Math.max(0,...values)
  const base=10**Math.floor(Math.log10((hi-lo||1)/4))
  const step=[1,2,2.5,5,10].map(t=>t*base).find(n=>n>=(hi-lo)/4)
  const min=Math.floor(lo/step)*step, max=Math.ceil(hi/step)*step|| (lo<0?0:step)
  const L=42,R=w-12,T=14,B=h-27
  const minutes=t=>(+t.slice(0,2)*60 + +t.slice(2))-570-(t>='1300'?90:0)
  const x=i=>bars?L+(i+.5)*(R-L)/series.length:L+minutes(series[i][0])/240*(R-L)
  const y=p=>T+(max-p)/(max-min)*(B-T)
  let shapes=''
  for(let n=min;n<max+step*.1;n+=step){
    const top=y(n)
    shapes+=`<path d="M${L} ${top} H${R}" stroke="${Math.abs(n)<step*.1?'#486480':'#26394e'}" stroke-dasharray="${Math.abs(n)<step*.1?'0':'3 4'}"/><text x="${L-8}" y="${top+4}" text-anchor="end">${+n.toFixed(3)}</text>`
  }
  const labels=bars?series.map(([t],i)=>[i,t.slice(5)]).filter(([i])=>i%Math.ceil(series.length/(w<500?4:8))===0 || (i===series.length-1 && w>550)):
        [[0,'09:30'],[60,'10:30'],[120,w>390?'11:30 / 13:00':'11:30'],[180,'14:00'],[240,'15:00']]
  for(const [i,t] of labels){
    const xp=Math.max(L,Math.min(w-19,bars?x(i):L+i*(R-L)/240))
    shapes+=`<text x="${xp}" y="${h-4}" text-anchor="middle">${esc(t)}</text>`
  }
  const color=net?'#8abaff':'#63dfce'
  if(bars){
    const bw=(R-L)/series.length*.63
    series.forEach(([,v],i)=>{
      if(!Number.isFinite(v)) return
      const pos=y(v/1e8)
      shapes+=`<rect x="${x(i)-bw/2}" y="${Math.min(y(0),pos)}" width="${bw}" height="${Math.max(1,Math.abs(pos-y(0)))}" rx="3" fill="${v>=0?'#ef867b':'#62d5aa'}"/>`
    })
  }else{
    const points=series.map(([,v],i)=>x(i)+' '+y(v/1e8))
    const line='M'+points.join(' L')
    const last=series.length-1
    shapes+=`<defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity=".01"/></linearGradient></defs>
      <path d="${line} L${x(last)} ${y(0)} L${x(0)} ${y(0)} Z" fill="url(#fade)"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="${x(last)}" cy="${y(values.at(-1))}" r="4.2" stroke="#0d2034" stroke-width="2" fill="${color}"/>`
  }
  el.innerHTML=`<svg width="${w}" height="${h}" aria-label="${bars?'每日净申赎估算':net?'估算主动净额':'累计成交额'}（亿元）">${shapes}<line y1="${T}" y2="${B}" stroke="#b4cbe1" stroke-dasharray="3 3" visibility="hidden"/></svg><div class="tip" hidden></div>`
  const tip=el.querySelector('.tip'), mark=el.querySelector('line')
  el.onpointermove=e=>{
    const ex=e.clientX-el.getBoundingClientRect().left
    let i=0
    series.forEach((_,j)=>{if(Math.abs(x(j)-ex)<Math.abs(x(i)-ex)) i=j})
    const [t,v]=series[i]
    mark.setAttribute('x1',x(i));mark.setAttribute('x2',x(i));mark.setAttribute('visibility','visible')
    tip.textContent=(bars?t:clock(t))+'　'+yi(v,bars||net)+' 亿'
    tip.hidden=false
    tip.style.left=Math.max(0,Math.min(x(i)+9,w-tip.offsetWidth))+'px'
  }
  el.onpointerleave=()=>{tip.hidden=true;mark.setAttribute('visibility','hidden')}
}
function charts(){
  if(!view||$('page').hidden) return
  const net=style==='net', series=net?view.live:view.timed.points
  const last=series.at(-1)
  $('lineMeta').textContent=(net?'本机采样 · 完整样本':`腾讯分时 · ${view.timed.n} 只`)+(last?`　截至 ${clock(last[0])}　${yi(last[1],net)} 亿元`:'')
  chart('intraday',series,false,net)
  let note=net?'仅展示服务运行时记录的完整分钟快照，不反推启动前的买卖方向。':'分时按各基金共同时间点汇总，与最新行情快照可能有时间差。'
  if(!net && series.length>2){
    const peak=series.slice(1).map(([t,v],i)=>[t,v-series[i][1],series[i][0]]).sort((a,b)=>b[1]-a[1])[0]
    const tail=series.find(([t])=>t==='1430')
    note=`最大区间成交出现在 ${clock(peak[2])}–${clock(peak[0])}，成交 ${yi(peak[1])} 亿元。`
    if(tail && last[0]==='1500' && last[1]>0) note+=`尾盘半小时占比 ${fmt(100*(1-tail[1]/last[1]),1)}%。`
  }
  $('lineNote').textContent=note
  chart('flows',view.hist.trend??[],true)
}
function historical(){
  const h=view.hist
  $('histDate').textContent=h.day?`份额日 ${h.day} · 亿元`:'份额待披露'
  $('history').innerHTML=`<div class="metrics">${[['单日净申赎','flow'],['近 5 日','five'],['近 20 日','twenty']].map(([t,k])=>
    `<div>${t}<em>${h[k+'N']??0} 只</em><strong class="${tone(h[k])}">${yi(h[k],true)}<small>亿</small></strong></div>`).join('')}</div>`
  const n=view.rows.filter(r=>r.unitSource==='国家队日报').length
  $('coverage').textContent=`已取到 ${h.n??0}/${view.rows.length} 只份额，其中 ${n} 只来自国家队日报。份额日差乘以当日单位净值，正值表示净申购。${model.issues.join('。')}`
}


const columns={
 price:[['price','最新价'],['pct','涨跌幅'],['vol','成交量（万手）'],['amount','成交额'],['buy','主动买入估算'],['sell','主动卖出估算'],['net','主动净额估算'],['main','东财主力'],['time','行情源时间']],
 fund:[['shares','总份额'],['delta','日变化'],['nav','净值'],['flow','当日估算'],['five','近 5 日'],['twenty','近 20 日'],['unitSource','份额来源']],
 hold:[['investment','汇金投资'],['asset','汇金资管'],['baseline','列名合计'],['pctBase','列名占比'],['url','报告原文']]
}
function field(r,k){
  if(k==='asset'||k==='investment') return r.holder?.[k]?.[0]
  if(k==='pctBase') return r.baseline?(r.holder.investment?.[1]??0)+(r.holder.asset?.[1]??0):null
  return r[k]
}
function cell(r,k){
  const v=field(r,k)
  if(k==='url' && /^AN\d+$/.test(r.holder?.id)) return `<a target="_blank" rel="noopener" href="https://pdf.dfcfw.com/pdf/H2_${r.holder.id}_1.pdf">2025 年报 ↗</a>`
  if(k==='flow'&&r.suspect) return '折算待核'
  if(v==null) return '—'
  if(k==='time') return `${v.slice(11)}<small>${esc(r.source)}</small>`
  if(k==='unitSource') return v==='国家队日报'?`<a target="_blank" rel="noopener" href="https://www.gjdrb.com/guojiadui/etf/${r.code}">${v} ↗</a>`:esc(v)
  if(k==='pctBase') return fmt(v)+'%'
  if(k==='pct') return tagged(v,fmt(v,2,true)+'%')
  if(k==='vol') return fmt(v/1e4)
  if(k==='price'||k==='nav') return fmt(v,k==='price'?3:4)
  if(['net','main','flow','delta','five','twenty'].includes(k)) return tagged(v,yi(v,true,k==='delta'?4:2))
  return yi(v,false,['asset','investment','baseline','shares'].includes(k)?4:2)
}
function table(){
  const cols=columns[type]
  const info={
    price:`${model.day} · 金额单位为亿元，最新价单位为元。点击列名可排序。`,
    fund:`${view.hist.day??'待更新'} · 总份额、日变化为亿份，净值为元，申赎估算为亿元。`,
    hold:'2025-12-31 · 直接列名的前十名持有人，单位为亿份。仅作历史对照。'
  }
  $('tableInfo').textContent=info[type]
  $('thead').innerHTML='<tr><th>基金 / 代码</th>'+cols.map(([k,t])=>
    `<th ${k==='url'?'':`data-sort="${k}" tabindex="0"`} class="${sort===k?'sort':''}">${t}${sort===k?(order===1?' ↑':' ↓'):''}</th>`).join('')+'</tr>'
  const rows=[...view.rows].sort((a,b)=>{
    const x=field(a,sort),y=field(b,sort)
    if(x==null||y==null) return (x==null)-(y==null)
    return order*(typeof x==='string'?x.localeCompare(y):x-y)
  })
  $('tbody').innerHTML=rows.map(r=>{
    const name=esc(r.name??r.index)
    return `<tr><td>${SNAPSHOT?name:stockPage.link(r.code,name)}<small>${r.code} · ${r.index}</small></td>${cols.map(([k])=>`<td>${cell(r,k)}</td>`).join('')}</tr>`
  }).join('')
  $('tableNote').textContent={
    price:'金额按未四舍五入的原始值汇总。东财主力与内外盘的统计范围不同，不可相加。',
    fund:'缺少连续交易日份额或对应净值时，申赎金额留空。各窗口仅统计该窗口内数据完整的基金。',
    hold:'列名占比为两家机构在年报披露的比例之和。破折号代表前十名中未直接列名。历史披露与当前持仓可能有较大差异。'
  }[type]
}
function draw(){
  view=model.views[scope]
  $('page').hidden=!SNAPSHOT && (location.hash==='#watchlist'||closePage.active()||stockPage.active()||dividendPage.active())
  $('load').hidden=true
  if(SNAPSHOT||!dividendPage.active())$('csv').disabled=false
  for(const [name,key] of [['scopes',scope],['styles',style],['groupTypes',groupType],['tableTypes',type]]) setTabs(name,key)
  for(const b of $('scopes').children) b.textContent=(b.dataset.key==='1'?'汇金年报样本':'全部宽基')+' '+model.views[b.dataset.key].rows.length
  freshness()
  summary()
  historical()
  charts()
  table()
  if(!SNAPSHOT){marketVolume.reveal();fundFlow.reveal()}
  $('how').textContent=`北京时间。行情采集 ${model.at}，腾讯 ${model.providers.tx} 只，东财 ${model.providers.em} 只。份额查询 ${model.histAt??'待更新'}。${SNAPSHOT?'当前为离线报告，打开实时看板可查看最新数据。':'交易时段每 15 秒轮询，公开接口可能延迟或中断。盘中报价滞后超过 90 秒时提示。'}`
  if(SNAPSHOT||(!closePage.active()&&!stockPage.active()&&!dividendPage.active()))document.title=$('page').hidden?'我的自选 | 宽基雷达':`${model.day} · 国家队动向观察 | 宽基雷达`
}
function bind(id,fn){
  $(id).onclick=e=>{const b=e.target.closest('button');if(b&&view){fn(b.dataset.key);draw()}}
}
bind('scopes',k=>scope=+k)
bind('styles',k=>style=k)
bind('groupTypes',k=>groupType=k)
bind('tableTypes',k=>{type=k;sort={price:'amount',fund:'flow',hold:'baseline'}[k];order=-1})
function sortTable(e){
  const k=e.target.dataset.sort
  if(!k)return
  order=sort===k?-order:-1
  sort=k
  table()
}
$('thead').onclick=sortTable
$('thead').onkeydown=e=>{if(e.key==='Enter')sortTable(e)}
$('csv').onclick=()=>{
  if(!SNAPSHOT&&dividendPage.active())return dividendPage.download()
  const a=document.createElement('a')
  a.download=model.day+(scope?'_汇金年报样本':'_全部宽基')+'.csv'
  a.href=URL.createObjectURL(new Blob([view.csv],{type:'text/csv;charset=utf-8'}))
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
let resized
window.onresize=()=>{clearTimeout(resized);resized=setTimeout(charts,100)}
async function update(manual=false){
  if(busy) return
  busy=true
  if(manual) $('reload').disabled=true
  try{
    const force=manual && ['127.0.0.1','localhost'].includes(location.hostname)
    const r=await fetch(force?'./api/refresh':'./api/state',{method:force?'POST':'GET',headers:etfAlerts.headers,signal:AbortSignal.timeout(12000)})
    if(r.status===401){location.reload();return}
    if(!r.ok) throw Error('HTTP '+r.status)
    const next=await r.json()
    if(!next){notice('等待首次有效行情，稍后自动重试。');return}
    const changed=manual || !model || model.at!==next.at || model.histAt!==next.histAt || model.qError!==next.qError || model.phase!==next.phase || model.views[scope].timed.points.length!==next.views[scope].timed.points.length
    model=next
    etfAlerts.receive(next)
    if(next.watchlist)myWatch.receive(next)
    if(changed)draw()
    else freshness()
  }catch(e){
    notice('行情服务连接中断，已暂停更新。将自动重试。')
    $('phase').textContent='离线'
    $('phase').className=''
    console.error(e)
  }finally{busy=false;$('reload').disabled=false}
}
if(SNAPSHOT){
  model=SNAPSHOT
  draw()
}else{
  stockPage.init()
  marketVolume.init()
  closePage.init()
  dividendPage.init()
  myWatch.init()
  fundFlow.init()
  $('reload').hidden=false
  $('reload').onclick=()=>{
    if(stockPage.active())return stockPage.refresh()
    if(closePage.active())return closePage.refresh()
    if(dividendPage.active())return dividendPage.refresh()
    return Promise.all([update(true),marketVolume.home(),fundFlow.home()])
  }
  update()
  setInterval(()=>{if(!document.hidden||etfAlerts.background())update()},5000)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)update()})
  window.addEventListener('pageshow',e=>{if(e.persisted)update()})
}
