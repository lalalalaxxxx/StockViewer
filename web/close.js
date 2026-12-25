const closePage=(()=>{
  const active=()=>location.hash==='#close'
  const colors=['#83b8ff','#62dfcc','#f6ba74']
  const percent=n=>Number.isFinite(n)?fmt(n,2,true)+'%':'—'
  let selected='',days=[],report,requestId=0
  function chart(){
    if(!active()||!report||!$('closePlot'))return
    const plot=$('closePlot'), rows=report.rows.slice(0,3), dates=report.dates
    if(dates.length!==21||rows.some(r=>r.series.some(p=>p==null))){
      plot.innerHTML='<div class="empty">连续收盘数据不足，暂不绘图。</div>'
      return
    }
    const points=rows.flatMap(r=>r.series)
    const w=plot.clientWidth,h=plot.clientHeight,L=42,R=w-15,T=14,B=h-27
    const top=Math.max(...points),bottom=Math.min(...points)
    const step=Math.max(.5,Math.ceil((top-bottom)/2)/2)
    const low=Math.floor(bottom/step)*step,high=Math.ceil(top/step)*step||(!low?step:0)
    const x=i=>L+i*(R-L)/20,y=v=>T+(high-v)*(B-T)/(high-low)
    let svg=''
    for(let n=low;n<=high;n+=step){
      svg+=`<path d="M${L} ${y(n)}H${R}" stroke="${n?'#2c4057':'#55708b'}" stroke-dasharray="${n?'3 4':'0'}"/><text x="${L-7}" y="${y(n)+4}" text-anchor="end">${n}%</text>`
    }
    for(let i=0;i<=20;i+=w<330?10:5)svg+=`<text x="${x(i)}" y="${h-4}" text-anchor="middle">${esc(dates[i].slice(5))}</text>`
    rows.forEach((r,j)=>{
      svg+=`<polyline points="${r.series.map((p,i)=>x(i)+','+y(p)).join(' ')}" fill="none" stroke="${colors[j]}" stroke-width="2.3" stroke-linejoin="round"/><circle cx="${R}" cy="${y(r.twenty)}" r="3.5" fill="${colors[j]}"/>`
    })
    plot.innerHTML=`<svg width="${w}" height="${h}" role="img" aria-label="三大指数近 20 个交易日累计涨跌幅">${svg}<line y1="${T}" y2="${B}" stroke="#aec3dc" stroke-dasharray="3 3" visibility="hidden"/></svg><div class="tip" hidden></div>`
    const mark=plot.querySelector('line'),tip=plot.querySelector('.tip')
    plot.onpointermove=plot.onpointerdown=e=>{
      const i=Math.max(0,Math.min(20,Math.round((e.clientX-plot.getBoundingClientRect().left-L)*20/(R-L))))
      mark.setAttribute('x1',x(i));mark.setAttribute('x2',x(i));mark.setAttribute('visibility','visible')
      tip.innerHTML=esc(dates[i])+rows.map((r,j)=>`<div style="color:${colors[j]}">${esc(r.name)}　${percent(r.series[i])}</div>`).join('')
      tip.hidden=false
      tip.style.left=Math.max(0,Math.min(x(i)+9,w-tip.offsetWidth))+'px'
    }
    plot.onpointerleave=()=>{tip.hidden=true;mark.setAttribute('visibility','hidden')}
  }
  function render(r){
    const {breadth:b,day,rows}=r
    const all=b?.source==='all'
    const cards=rows.slice(0,3).map((x,i)=>`
      <div class="card" style="--dot:${colors[i]}"><div class="label"><i></i>${esc(x.name)}</div>
      <strong class="${tone(x.pct)}">${percent(x.pct)}</strong>
      <div class="small">收盘 ${fmt(x.price)} 点</div></div>`).join('')
    const up=b?b.up/(b.up+b.down)*100:null
    const width=b?`<strong><span class="up">${b.up}</span><small>/</small><span class="down">${b.down}</span></strong>
      <div class="small">上涨占 ${fmt(up,1)}% · 不计平盘</div>
      <div class="bar" style="width:100%;background:linear-gradient(to right,var(--red) ${up}%,var(--green) ${up}%)"></div>`:'<strong>—</strong><div class="small">收盘统计待更新</div>'
    const missing=[]
    if(!b)missing.push('涨跌家数')
    if(r.amount==null)missing.push('沪深成交额')
    else if(r.prior==null)missing.push('前一交易日成交额')
    if(rows.length<9)missing.push('部分指数')
    if(rows.slice(0,3).some(x=>x.noon==null||x.tail==null))missing.push('部分分时数据')
    const table=rows.map(x=>`<tr><td>${stockPage.link(x.code,esc(x.name),'close')}</td><td>${fmt(x.price)}</td>
      ${[x.pct,x.five,x.twenty].map(n=>`<td class="${tone(n)}">${percent(n)}</td>`).join('')}
      <td>${fmt(x.ma5)}</td><td>${fmt(x.ma20)}</td></tr>`).join('')
    const breadthLink=all?`<a href="https://www.yyqyx.com/review/day/${esc(day)}" target="_blank" rel="noopener">大波浪数据 · 全 A ↗</a>`:
      b?'<a href="https://legulegu.com/stockdata/market-activity" target="_blank" rel="noopener">乐咕乐股 · 沪深 ↗</a>':'暂缺'
    $('closeHeadline').textContent=r.headline
    $('review').innerHTML=`
      <p class="closeLead">${esc(r.opening)}</p>
      ${missing.length?`<p class="closeMissing">暂缺${missing.join('、')}，有数据后自动补充。</p>`:''}
      <div class="cards">${cards}<div class="card breadth"><div class="label">${!b||all?'全 A':'沪深'} · 涨 / 跌家数</div>${width}</div></div>
      <div class="pair">
        <section class="panel">
          <div class="paneltop"><h2>近 20 个交易日</h2><span class="small">累计涨跌幅</span></div>
          <div class="closeKeys">${rows.slice(0,3).map((x,j)=>`<span style="color:${colors[j]}">${esc(x.name)} <b>${percent(x.twenty)}</b></span>`).join('')}</div>
          <div id="closePlot" class="plot"></div>
        </section>
        <section class="panel closeNotes"><div class="paneltop"><h2>盘面解读</h2><span class="small">${esc(day)} 收盘</span></div>
          ${r.notes.map(([title,text])=>`<div><b>${esc(title)}</b><p>${esc(text)}</p></div>`).join('')}
        </section>
      </div>
      <section class="panel volPanel" id="reportVolume"></section>
      <section class="panel flowPanel" id="reportFlow"></section>
      <section class="panel"><div class="paneltop"><h2>主要指数</h2><span class="small">收盘及均线单位为点</span></div>
        <div class="scroll"><table><thead><tr><th>指数</th><th>收盘</th><th>当日</th><th>近 5 日</th><th>近 20 日</th><th>5 日均线</th><th>20 日均线</th></tr></thead><tbody>${table}</tbody></table></div>
        <div class="note sources">
          <p>指数及成交额来自 <a href="https://gu.qq.com/sh000001" target="_blank" rel="noopener">腾讯行情 ↗</a>。沪深成交额按两市 15:00 分时累计额相加，不含北交所。涨跌家数来自 ${breadthLink}。上涨占比只统计上涨和下跌的股票。</p>
          <p>近 5 日、20 日涨跌幅以相应交易日前的收盘为基准，均线含当日。大盘和小盘风格分别用沪深300、中证1000 表示。横线表示缺少数据。解读依据公开行情自动生成，仅供复盘。</p>
          <p>交易日 15:10 起生成 · 本篇更新于 ${esc(r.at.slice(0,16))}（北京时间）</p>
        </div>
      </section>`
  }
  async function refresh(day=selected){
    if(!active())return
    const id=++requestId
    if(!report)document.title='A 股收盘总结 | 宽基雷达'
    try{
      const res=await fetch('./api/close'+(day?'?day='+encodeURIComponent(day):''),{signal:AbortSignal.timeout(10000)})
      if(!res.ok)throw Error('HTTP '+res.status)
      const data=await res.json()
      if(id!==requestId||!active())return
      days=data.days
      $('closeStatus').textContent=data.status+' · 北京时间'
      if(!data.report){
        $('closeInfo').textContent='正在等待有效的收盘行情，稍后自动更新。'
        return
      }
      const r=data.report,index=days.indexOf(r.day)
      selected=index===0?'':r.day
      document.title=r.day+' · A 股收盘总结 | 宽基雷达'
      $('closeInfo').textContent=''
      $('dayPicker').hidden=false
      if($('reportDay').options[0]?.value!==days[0]||$('reportDay').options.length!==days.length)
        $('reportDay').replaceChildren(...days.map((d,i)=>new Option(d+(i===0?' · 最新':''),d)))
      $('reportDay').value=r.day
      $('olderDay').disabled=index===days.length-1
      $('newerDay').disabled=index===0
      if(report?.day!==r.day||report?.at!==r.at){
        render(r)
        report=r
        chart()
      }else if(!$('closePlot')?.querySelector('svg'))chart()
      marketVolume.report(r.day)
      fundFlow.report(r.day)
    }catch(e){
      if(id!==requestId)return
      if(report)$('reportDay').value=report.day
      $('closeInfo').textContent='收盘总结读取失败，稍后将重试。'
      console.warn(e.message)
    }
  }
  function init(){
    $('reportDay').onchange=e=>refresh(e.target.value)
    $('olderDay').onclick=()=>refresh(days[days.indexOf(report.day)+1])
    $('newerDay').onclick=()=>refresh(days[days.indexOf(report.day)-1])
    setInterval(()=>{if(!document.hidden)refresh()},30000)
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
    new ResizeObserver(()=>chart()).observe($('review'))
  }
  return {active,init,refresh}
})()
