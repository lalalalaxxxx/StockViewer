const marketVolume=(()=>{
  const names={all:'沪深京 A 股',sh:'沪市 A 股',sz:'深市 A 股',bj:'北交所'}
  const measures={volume:['成交量','亿股'],amount:['成交额','亿元']}
  const pct=(n,base)=>Number.isFinite(n)&&base>0?100*(n/base-1):null
  const change=(n,base)=>{
    const v=pct(n,base)
    return v==null?'—':tagged(v,fmt(v,2,true)+'%')
  }
  function points(rows,venue,field){
    const values=rows.map(r=>r[venue]?.[field])
    let start=0
    return rows.map((r,i)=>{
      if(r.previous&&r.previous!==rows[i-1]?.day)start=i
      const avg=n=>i-start>=n-1&&values.slice(i-n+1,i+1).every(Number.isFinite)?
        values.slice(i-n+1,i+1).reduce((s,v)=>s+v,0)/n:null
      return {date:r.day,value:values[i],prior:i===start?null:values[i-1],five:avg(5),twenty:avg(20)}
    })
  }
  function chart(el,series,unit){
    const w=el.clientWidth,h=el.clientHeight
    if(!w||!series.length)return
    const hi=Math.max(...series.flatMap(r=>[r.value,r.five,r.twenty]).filter(Number.isFinite))
    if(!(hi>0))return
    const base=10**Math.floor(Math.log10(hi/4))
    const step=[1,1.5,2,2.5,3,4,5,6,8,10].map(n=>n*base).find(n=>n>=hi/4)
    const L=48,R=w-9,T=10,B=h-26,max=step*4
    const bar=(R-L)/series.length,x=i=>L+bar*(i+.5),y=v=>B-(B-T)*v/max
    let html=''
    for(let i=0;i<=4;i++){
      const pos=y(i*step)
      html+=`<path d="M${L} ${pos}H${R}" stroke="#30455c" stroke-dasharray="${i?'3 4':'0'}"/><text x="${L-8}" y="${pos+4}" text-anchor="end">${+((i*step).toFixed(3))}</text>`
    }
    const every=Math.max(1,Math.ceil(series.length/(w<530?4:9)))
    series.forEach((r,i)=>{
      const bw=Math.min(48,bar*.62)
      if(Number.isFinite(r.value))html+=`<rect x="${x(i)-bw/2}" y="${y(r.value)}" height="${B-y(r.value)}" width="${bw}" rx="2" fill="${r.prior==null||r.value===r.prior?'#7994b0':r.value>r.prior?'#f18477':'#52c6a0'}"/>`
      if((series.length-1-i)%every===0)html+=`<text x="${Math.min(w-18,x(i))}" y="${h-4}" text-anchor="middle">${r.date.slice(5)}</text>`
    })
    for(const [field,color] of [['five','#ffd177'],['twenty','#85baff']]){
      let path=''
      series.forEach((r,i)=>{
        if(r[field]!=null)path+=`${i&&series[i-1][field]!=null?'L':'M'}${x(i)} ${y(r[field])} `
      })
      if(path)html+=`<path d="${path}" stroke="${color}" stroke-width="2" stroke-linejoin="round" fill="none"/>`
    }
    el.innerHTML=`<svg width="${w}" height="${h}" role="img" aria-label="每日成交趋势（${unit}）">${html}<line y1="${T}" y2="${B}" stroke="#e3f1fe" stroke-dasharray="3 3" visibility="hidden"/></svg><div class="tip" hidden></div>`
    const tip=el.querySelector('.tip'),mark=el.querySelector('line')
    el.onpointerdown=el.onpointermove=e=>{
      const i=Math.min(series.length-1,Math.max(0,Math.floor((e.clientX-el.getBoundingClientRect().left-L)/bar)))
      const r=series[i]
      mark.setAttribute('x1',x(i));mark.setAttribute('x2',x(i));mark.setAttribute('visibility','visible')
      tip.innerHTML=`${r.date}<br><b>${fmt(r.value)} ${unit}</b>　${change(r.value,r.prior)}<br>5 日均值 ${fmt(r.five)}<br>20 日均值 ${fmt(r.twenty)}`
      tip.hidden=false
      tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,x(i)+10))+'px'
    }
    el.onpointerleave=()=>{tip.hidden=true;mark.setAttribute('visibility','hidden')}
  }
  function instance(id,expanded){
    let node,model,venue='all',field='volume',detail=false,sequence=0,day='',key='',limit=20
    const observer=new ResizeObserver(()=>draw())
    function draw(){
      const plot=node?.querySelector('.volPlot')
      if(plot&&model&&expanded)chart(plot,points(model.rows,venue,field).slice(-limit),measures[field][1])
    }
    function render(){
      const {rows,current,phase,now,previous}=model
      const last=current??rows.at(-1)
      if(!last||day&&last.day!==day){
        node.textContent=(day?day+' ':'')+'三市成交数据待更新。'
        return
      }
      const prev=!current&&rows.at(-2)
      const expected=(now.startsWith(last.day)&&previous)||last.previous
      const prior=prev&&(!expected||expected===prev.day)?prev[venue]:null
      const stamp=last.day+' · '+(current?'累计至 '+current.time:'收盘')
      const delayed=current&&phase==='交易时段'&&when(now)-when(current.day+' '+current.time)>90000
      const pending=!day&&phase==='已收盘'&&(!!current||last.day!==now.slice(0,10))
      const metrics=Object.entries(measures).map(([k,[name,unit]])=>{
        const v=last[venue][k],ref=prior?.[k]
        const text=current?'盘中累计':ref?`较上日 ${tagged(v-ref,fmt(v-ref,2,true))}　${change(v,ref)}`:'暂无上日对比'
        return `<div class="volMetric"><span>${name} · ${unit}</span><b>${fmt(v)}</b><small>${text}</small></div>`
      }).join('')
      node.innerHTML=`<div class="volTop">
        <div><h2>${names[venue]}成交</h2><div class="small">${stamp}</div></div>
        ${metrics}
        <button data-action="expand" aria-expanded="${expanded}">${expanded?'收起 ↑':'每日趋势 ↓'}</button>
      </div>${delayed||pending?`<div class="volWarn">${pending?'等待三市收盘数据确认':'三市报价存在延迟'}</div>`:''}`
      if(!expanded)return
      const serverDays=rows.length,series=points(rows,venue,field),end=series.at(-1)
      const tabs=(action,options,value)=>`<div class="tabs">${Object.entries(options).map(([k,n])=>`<button data-action="${action}" data-value="${k}" class="${value===k?'selected':''}" aria-pressed="${value===k}">${n}</button>`).join('')}</div>`
      const grid=Object.entries(names).map(([k,name])=>{
        const r=last[k]
        return `<tr><td>${name}</td><td>${fmt(r.volume)}</td><td>${change(r.volume,prior&&prev[k].volume)}</td><td>${fmt(r.amount)}</td><td>${change(r.amount,prior&&prev[k].amount)}</td></tr>`
      }).join('')
      const table=(first,body)=>`<div class="scroll"><table><thead><tr><th>${first}</th><th>量（亿股）</th><th>量变化</th><th>额（亿元）</th><th>额变化</th></tr></thead><tbody>${body}</tbody></table></div>`
      const list=rows.slice(-limit).reverse().map((r,i)=>{
        const v=r[venue],before=rows[serverDays-i-2]
        const p=!r.previous||r.previous===before?.day?before?.[venue]:null
        return `<tr><td>${r.day}</td><td>${fmt(v.volume)}</td><td>${change(v.volume,p?.volume)}</td><td>${fmt(v.amount)}</td><td>${change(v.amount,p?.amount)}</td></tr>`
      }).join('')
      node.insertAdjacentHTML('beforeend',`
        <div class="volControls">
          ${tabs('venue',{all:'三市',sh:'沪市',sz:'深市',bj:'北交所'},venue)}
          ${tabs('field',{volume:'成交量',amount:'成交额'},field)}
          ${tabs('limit',{'20':'20 日','60':'60 日'},String(limit))}
        </div>
        <div class="volKeys small">
          <span>${Math.min(serverDays,limit)} 个交易日 · ${measures[field][1]}${current&&end?' · 截至 '+end.date:''}</span>
          <span>5 日均值 <b>${fmt(end?.five)}</b></span>
          <span>20 日均值 <b>${fmt(end?.twenty)}</b></span>
        </div>
        <div class="volPlot plot">${!serverDays?'<div class="empty">等待收盘统计</div>':''}</div>
        <div class="volControls">
          ${tabs('list',{market:'三市分项',days:'每日明细'},detail?'days':'market')}
          <button data-action="csv" ${serverDays?'':'disabled'}>导出每日 CSV</button>
        </div>
        <div class="volTable">${detail?table('交易日',list):table('市场',grid)}</div>
        <div class="note sources">按沪市 A 股指数、深证 A 指和北交所市场行情（北证 50 报价中的量额字段）加总，不含 B 股，不重复计入 ETF。<a href="https://gu.qq.com/sh000002" target="_blank" rel="noopener">腾讯行情</a>提供最新数据，历史由<a href="https://q.stock.sohu.com/zs/000002/" target="_blank" rel="noopener">搜狐证券</a>补充。与沪深两市综合指数的成交口径有差异。红柱表示较前一交易日增加，绿柱表示减少。趋势和均值仅用收盘数据。</div>`)
      draw()
    }
    function exportCsv(){
      const data=model.rows.slice(-limit)
      if(!data.length)return
      const cols=Object.keys(names)
      const header=['交易日',...cols.flatMap(k=>[names[k]+'成交量(亿股)',names[k]+'成交额(亿元)'])]
      const lines=[header,...data.map(r=>[r.day,...cols.flatMap(k=>[r[k].volume,r[k].amount])])]
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob(['\ufeff'+lines.map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}))
      a.download='A股每日成交_'+data[0].day+'_'+data.at(-1).day+'.csv'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),1000)
    }
    function click(e){
      const button=e.target.closest('button[data-action]')
      if(!button)return
      const {action,value}=button.dataset
      if(action==='expand')expanded=!expanded
      if(action==='field')field=value
      if(action==='venue')venue=value
      if(action==='list')detail=value==='days'
      if(action==='limit')limit=Number(value)
      if(action==='csv')return exportCsv()
      render()
    }
    async function load(date=''){
      const el=$(id)
      if(!el)return
      if(node!==el||date!==day){
        observer.disconnect()
        node=el
        day=date
        key=''
        node.hidden=false
        node.textContent='正在读取三市成交数据…'
        node.onclick=click
        observer.observe(node)
      }
      const idNow=++sequence
      try{
        const res=await fetch('./api/volume'+(day?'?day='+encodeURIComponent(day):''),{signal:AbortSignal.timeout(10000)})
        if(!res.ok)throw Error('HTTP '+res.status)
        const next=await res.json()
        if(idNow!==sequence||node!==$(id))return
        const revision=JSON.stringify([next.rows,next.current,next.phase,next.previous,next.current?next.now.slice(0,16):''])
        model=next
        if(revision!==key){
          render()
          key=revision
        }
        if(jump&&id==='volume'&&location.hash==='#volume'){
          if(!expanded){expanded=true;render()}
          if(node.clientWidth){
            jump=false
            node.scrollIntoView({behavior:'instant'})
          }
        }
      }catch{
        if(idNow===sequence){
          key=''
          node.textContent='三市成交数据读取失败，将自动重试。'
        }
      }
    }
    return load
  }
  let jump=location.hash==='#volume'
  const home=instance('volume',false),report=instance('reportVolume',true)
  function init(){
    const visible=()=>!document.hidden&&!$('page').hidden
    home()
    setInterval(()=>{if(visible())home()},15000)
    document.addEventListener('visibilitychange',()=>{if(visible())home()})
    window.addEventListener('hashchange',()=>{
      jump=location.hash==='#volume'
      if(!closePage.active()&&!stockPage.active()&&!dividendPage.active()&&location.hash!=='#watchlist')home()
    })
  }
  function reveal(){
    if(jump&&location.hash==='#volume'&&$('volume').querySelector('.volTop')){
      jump=false
      $('volume').scrollIntoView({behavior:'instant'})
    }
  }
  return {init,home,report,reveal}
})()
