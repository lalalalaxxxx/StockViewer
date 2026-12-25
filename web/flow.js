'use strict'
const fundFlow=(()=>{
  const names={main:'主力',small:'散户',medium:'中单',super:'超大单',large:'大单'}
  const colors={main:'#89baff',small:'#ffcb79',medium:'#bd9bf6'}
  const keys=Object.keys(colors)
  const amount=(n,unit,sign=false)=>Number.isFinite(n)?fmt(n/unit,2,sign):'—'
  function chart(el,rows,intraday,unit){
    const w=el.clientWidth,h=el.clientHeight
    if(!w||!rows.length)return
    const values=rows.flatMap(r=>keys.map(k=>r[k])).filter(Number.isFinite).map(n=>n/unit)
    const hi=Math.max(0,...values),lo=Math.min(0,...values)
    const base=10**Math.floor(Math.log10((hi-lo||1)/4))
    const step=[1,2,2.5,5,10].map(n=>n*base).find(n=>n>=(hi-lo)/4)
    const bottom=Math.floor(lo/step)*step,top=Math.ceil(hi/step)*step||(lo<0?0:step)
    const L=56,R=w-20,T=10,B=h-25
    const y=v=>T+(top-v)/(top-bottom)*(B-T)
    const x=rows.map((r,i)=>{
      if(!intraday)return L+i*(R-L)/Math.max(1,rows.length-1)
      const t=r.time.slice(0,5)
      return L+(R-L)*(+t.slice(0,2)*60 + +t.slice(3)-570-(t>='13:00'?90:0))/240
    })
    let html=''
    for(let v=bottom;v<=top+step*.1;v+=step){
      const zero=Math.abs(v)<step*.1
      html+=`<path d="M${L} ${y(v)}H${R}" stroke="${zero?'#536c88':'#2d4258'}" stroke-dasharray="${zero?'0':'3 4'}"/><text x="${L-8}" y="${y(v)+4}" text-anchor="end">${+v.toFixed(3)}</text>`
    }
    const label=(pos,t)=>`<text x="${pos}" y="${h-4}" text-anchor="middle">${t}</text>`
    if(intraday){
      const ticks=w<440?['09:30','11:30','15:00']:['09:30','10:30','11:30 / 13:00','14:00','15:00']
      ticks.forEach((t,i)=>html+=label(L+(R-L)*i/(ticks.length-1),t))
    }else{
      const stride=Math.ceil(rows.length/(w<440?4:9))
      rows.forEach((r,i)=>{if((rows.length-1-i)%stride===0)html+=label(x[i],r.day.slice(5))})
    }
    for(const k of keys){
      let path='',end
      rows.forEach((r,i)=>{
        if(!Number.isFinite(r[k]))return
        end=i
        path+=`${Number.isFinite(rows[i-1]?.[k])?'L':'M'}${x[i]} ${y(r[k]/unit)} `
      })
      if(path)html+=`<path d="${path}" stroke="${colors[k]}" fill="none" stroke-width="2" stroke-linejoin="round"/><circle cx="${x[end]}" cy="${y(rows[end][k]/unit)}" fill="${colors[k]}" r="3"/>`
    }
    el.innerHTML=`<svg width="${w}" height="${h}" role="img" aria-label="${intraday?'日内累计':'每日'}资金净额走势">${html}<line y1="${T}" y2="${B}" stroke="#c3e3f6" stroke-dasharray="4 4" visibility="hidden"/></svg><div class="tip" hidden></div>`
    const tip=el.querySelector('.tip'),mark=el.querySelector('line')
    el.onpointermove=el.onpointerdown=e=>{
      const p=e.clientX-el.getBoundingClientRect().left
      const i=x.reduce((best,v,j)=>Math.abs(v-p)<Math.abs(x[best]-p)?j:best,0)
      const r=rows[i]
      mark.setAttribute('visibility','visible')
      mark.setAttribute('x1',x[i])
      mark.setAttribute('x2',x[i])
      tip.innerHTML=(intraday?r.time.slice(0,5):r.day)+keys.map(k=>`<br><span style="color:${colors[k]}">${names[k]}</span>　${amount(r[k],unit,true)}`).join('')
      tip.hidden=false
      tip.style.left=Math.max(0,Math.min(w-tip.offsetWidth,x[i]+10))+'px'
    }
    el.onpointerleave=()=>{mark.setAttribute('visibility','hidden');tip.hidden=true}
  }

  function securitySummary(r,money){
    const card=(k,caption)=>{
      const buy=r?.buy?.[k],sell=r?.sell?.[k],net=r?.[k]
      const share=Number.isFinite(buy)&&Number.isFinite(sell)&&buy+sell>0?buy/(buy+sell)*100:null
      const direction=net>0?'净流入':net<0?'净流出':'净额'
      const value=Number.isFinite(net)?money(Math.abs(net)):'—'
      return `<div class="flowSide" data-group="${k}">
        <div class="sideHeading"><h3>${names[k]}</h3><span>${caption}</span></div>
        <div class="sideNet ${tone(net)}">${direction} <strong>${value}</strong></div>
        <div class="sideTotals"><span>流入 <b class="up">${money(buy)}</b></span><span>流出 <b class="down">${money(sell)}</b></span></div>
        <div class="sideRatio">${share==null?'':`<i style="width:${share}%"></i>`}</div>
        <div class="sidePercent">流入占比 ${share==null?'—':fmt(share,1)+'%'}</div>
      </div>`
    }
    return `<div class="flowSides">${card('main','超大单 + 大单')}${card('small','小单估算')}</div>`
  }
  function instance(id){
    const security=id==='securityFlow',report=id==='reportFlow'
    let node,param,data,revision,seq=0,expanded=false,mode=''
    const resize=new ResizeObserver(()=>draw())
    const unit=()=>security&&!/^(sh|sz)/.test(param)?1e4:1e8
    const rows=()=>mode==='minute'?data.minutes:data.days.slice(-Number(mode))
    function draw(){
      const plot=node?.querySelector('.flowPlot')
      if(plot&&data)chart(plot,rows(),mode==='minute',unit())
    }
    function download(){
      const lines=[['交易日','时点',...Object.values(names).flatMap(n=>[n+'流入(元)',n+'流出(元)',n+'净额(元)'])]]
      const list=data.days.slice()
      if(!data.closed)list.push(data.current)
      for(const r of list)lines.push([r.day,r.time||'收盘',...Object.keys(names).flatMap(k=>[r.buy?.[k],r.sell?.[k],r[k]])])
      const a=document.createElement('a')
      a.download=(security?param:'沪深两市')+'_资金流向_'+data.current.day+'.csv'
      a.href=URL.createObjectURL(new Blob(['\ufeff'+lines.map(r=>r.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}))
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),2000)
    }
    function render(){
      const title=security?'主力与散户资金流向':'沪深两市资金流向'
      const {current:r,closed,minutes,days,delayed}=data
      const label=unit()===1e8?'亿元':'万元'
      const money=(v,net=false)=>amount(v,unit(),net)
      if(!r){
        node.innerHTML=`<h2>${title}</h2><div class="small">${report?param+' 收盘数据暂缺。':'暂未取得分单数据，将自动重试。'}</div>`+
          (security?securitySummary(null,money):'')
        return
      }
      const at=closed?'收盘':r.buy?'累计至 '+r.time:'分时截至 '+r.time.slice(0,5)
      const row=k=>`<tr class="${keys.includes(k)?'':'flowPart'}"><td>${names[k]}</td><td>${money(r.buy?.[k])}</td><td>${money(r.sell?.[k])}</td><td><b>${tagged(r[k],money(r[k],true))}</b></td></tr>`
      const table=`<div class="scroll"><table><thead><tr><th>分组</th><th>流入</th><th>流出</th><th>净流入</th></tr></thead>
        <tbody>${row('main')}${expanded?row('super')+row('large'):''}${row('small')}${row('medium')}</tbody></table></div>`
      const help='主力按超大单和大单合计，散户按小单估算，中单单列。订单大小无法识别账户身份或确认国家队买卖。'
      const hint=delayed?'更新延迟，显示最近可用数据。':''
      const missing=!r.buy?'仅取得净额，流入和流出分项暂缺。':
        ['main','small'].some(k=>r.buy[k]==null||r.sell?.[k]==null)?'部分流入或流出数据暂缺。':''
      const latest=minutes.at(-1)
      const more=!closed&&r.buy&&latest&&when(r.day+' '+latest.time)-when(r.day+' '+r.time)>90000?
        `<div class="small">分时净额 · ${latest.time.slice(0,5)}　主力 ${tagged(latest.main,money(latest.main,true))}　散户 ${tagged(latest.small,money(latest.small,true))}</div>`:''
      const url=security&&!/^\d{6}$/.test(param)||security&&/^[15]/.test(param)?'https://quote.eastmoney.com/':
        'https://data.eastmoney.com/zjlx/'+(security?param:'dpzjlx')+'.html'
      const note=`<div class="note sources"><a href="${url}" target="_blank" rel="noopener">东方财富</a>　${help}${security?'流入占比为该组流入除以流入与流出之和。':'两市合计不含北交所。'}</div>`
      node.innerHTML=`<div class="paneltop"><div><h2>${title}</h2><div class="small">${r.day} · ${at} · ${label}</div></div>
        <button data-act="toggle" aria-expanded="${expanded}">${expanded?'收起 ↑':'明细与趋势 ↓'}</button></div>
        ${hint||missing?`<div class="volWarn">${hint}${missing}</div>`:''}
        ${security?securitySummary(r,money):''}${more}${!security||expanded?table+note:''}`
      if(!expanded)return
      if(!mode)mode=minutes.length||!days.length?'minute':'20'
      const intraday=mode==='minute'
      const options=[...(report?[]:[['minute','分时']]),['20','20 日'],['60','60 日']]
      const buttons=options.map(([v,t])=>`<button data-act="${v}" class="${mode===v?'selected':''}" aria-pressed="${mode===v}">${t}</button>`).join('')
      const description=intraday?'日内累计净额'+(minutes.length?' · '+minutes.at(-1).time.slice(0,5):''):'每日净额 · '+Math.min(+mode,days.length)+' 个已收盘交易日'
      node.insertAdjacentHTML('beforeend',`<div class="volControls"><div class="tabs">${buttons}</div>
        <button data-act="csv">导出资金 CSV</button></div>
        <div class="flowKeys small">${description}（${label}）${keys.map(k=>`<span style="color:${colors[k]}">● ${names[k]}</span>`).join('')}</div>
        <div class="plot flowPlot">${rows().length?'':'<div class="empty">该时段暂无净额数据</div>'}</div>`)
      draw()
    }
    function click(e){
      const key=e.target.closest('button')?.dataset.act
      if(!key||!data?.current)return
      if(key==='csv')return download()
      if(key==='toggle')expanded=!expanded
      else mode=key
      render()
    }
    return async function load(value=''){
      const el=$(id)
      if(!el)return
      if(node!==el||value!==param){
        resize.disconnect()
        node=el
        param=value
        if(security){expanded=false;mode=''}
        data=revision=null
        node.hidden=false
        if(security)node.innerHTML='<h2>主力与散户资金流向</h2><div class="small">正在读取流入和流出数据…</div>'+securitySummary(null,()=> '—')
        else node.textContent='正在读取资金流向…'
        node.onclick=click
        resize.observe(node)
      }
      const turn=++seq
      try{
        const res=await fetch('./api/flow'+(security?'/'+param:report?'?day='+param:''),{signal:AbortSignal.timeout(11000)})
        if(!res.ok)throw Error('HTTP '+res.status)
        const next=await res.text()
        if(turn!==seq||node!==$(id))return
        if(revision!==next){
          data=JSON.parse(next)
          render()
          revision=next
        }
        if(id==='fundflow')reveal()
      }catch{
        if(turn===seq){
          revision=null
          if(security){
            if(data?.current)render()
            else node.innerHTML='<h2>主力与散户资金流向</h2>'+securitySummary(null,()=> '—')
            node.insertAdjacentHTML('beforeend','<div class="volWarn">资金流向暂时无法更新，将自动重试。</div>')
          }else node.textContent='资金流向读取失败，将自动重试。'
        }
      }
    }
  }
  const home=instance('fundflow'),security=instance('securityFlow'),report=instance('reportFlow')
  let jump=location.hash==='#fundflow'
  function reveal(){
    const node=$('fundflow')
    if(jump&&location.hash==='#fundflow'&&node.clientWidth){
      jump=false
      node.scrollIntoView({behavior:'instant'})
    }
  }
  function init(){
    $('flowLink').hidden=false
    const refresh=()=>{if(!document.hidden&&!$('page').hidden)home()}
    home()
    setInterval(refresh,15000)
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('hashchange',()=>{
      jump=location.hash==='#fundflow'
      refresh()
      reveal()
    })
  }
  return {home,security,report,init,reveal}
})()
