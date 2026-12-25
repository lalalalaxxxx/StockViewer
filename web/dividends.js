const dividendPage=(()=>{
  const active=()=>location.hash==='#dividends'
  const columns={
    name:'股票 / 代码',yieldPct:'股息率',price:'最新价',pct:'涨跌幅',cash:'每股派息',
    count:'派息次数',exDate:'最近除息日',pe:'PE（TTM）',pb:'PB',volume:'成交量（万手）',
    amount:'成交额（亿）',turnover:'换手率',time:'行情时间'
  }
  const fields={
    dividend:['name','yieldPct','price','pct','cash','count','exDate','pe','amount','time'],
    quotes:['name','price','pct','yieldPct','pe','pb','volume','amount','turnover','time']
  }
  let data,revision='',tab='dividend',sort='yieldPct',direction=-1,visible=[],seq=0,returnY=0
  const percent=(v,sign=false)=>Number.isFinite(v)?fmt(v,2,sign)+'%':'—'
  const clean=s=>s.normalize('NFKC').replace(/\s/g,'').toUpperCase()
  const card=(label,value,note,color)=>`<div class="card" style="--dot:${color}"><div class="label"><i></i>${label}</div><strong>${value}</strong><div class="small">${note}</div></div>`
  function cards(){
    const current=visible.filter(r=>!r.delayed)
    const rates=current.map(r=>r.yieldPct).filter(Number.isFinite).sort((a,b)=>a-b)
    const n=rates.length,median=n?(rates[Math.floor(n/2)]+rates[Math.floor((n-1)/2)])/2:null
    const up=current.filter(r=>r.pct>0).length,down=current.filter(r=>r.pct<0).length
    const amount=current.reduce((sum,r)=>sum+r.amount,0)
    $('dividendCards').innerHTML=
      card('股息率中位数',percent(median),`有效样本 ${n} 只`,'#ffd17b')+
      card('股息率 ≥ 5%',n?rates.filter(v=>v>=5).length+'<small>只</small>':'—',`近 12 个月 · 税前`,'var(--mint)')+
      card('上涨 / 下跌',current.length?`<span class="up">${up}</span> / <span class="down">${down}</span>`:'—',`平盘 ${current.length-up-down} 只`,'var(--red)')+
      card('累计成交额',current.length?yi(amount)+'<small>亿</small>':'—',`覆盖 ${current.length} 只`,'var(--blue)')
  }
  function cell(r,k,peak){
    const v=r[k]
    if(k==='name')return `${stockPage.link(r.code,esc(v),'dividends')}<small>${r.code} · ${esc(r.sector)}</small>`
    if(v==null)return '—'
    switch(k){
      case 'yieldPct':return `<b class="divRate" style="--rate:${100*v/peak}%">${percent(v)}</b>`
      case 'price':return tagged(r.pct,fmt(v))
      case 'pct':return tagged(v,percent(v,true))
      case 'cash':return fmt(v,4)
      case 'count':return v+' 次'
      case 'exDate':return v
      case 'time':return v.startsWith(data.day)?v.slice(11):v.slice(5,16)
      case 'amount':return yi(v)
      case 'volume':return fmt(v/1e4)
      case 'turnover':return percent(v)
      default:return fmt(v)
    }
  }
  function render(){
    if(!data)return
    const sector=$('dividendSector').value,search=clean($('dividendSearch').value)
    visible=data.rows.filter(r=>(!sector||r.sector===sector)&&(!search||clean(r.name).includes(search)||r.code.includes(search)))
    visible.sort((a,b)=>{
      if(a.delayed!==b.delayed)return a.delayed?1:-1
      const x=a[sort],y=b[sort]
      if(x==null||y==null)return (x==null)-(y==null)
      const diff=typeof x==='string'?x.localeCompare(y,'zh-CN'):x-y
      return direction*diff||a.code.localeCompare(b.code)
    })
    const recent=data.rows.map(r=>r.time).filter(Boolean).sort().at(-1)
    $('dividendStamp').textContent=`${data.phase}　${data.day??'等待行情'}　盘中约每 15 秒采集`
    $('dividendAsOf').textContent=`最新报价 ${recent?.slice(11)??'—'}　分红记录更新 ${data.ledgerAt?.slice(5,16)??'—'}`
    $('dividendIntro').textContent=`${data.rows.length} 只沪深 A 股 · ${$('dividendSector').options.length-1} 个行业 · 固定观察名单，独立于我的自选`
    $('dividendCount').textContent=`${visible.length} / ${data.rows.length} 只　${columns[sort]}${direction===1?'升序':'降序'}　点击查看详情`
    const delayed=visible.filter(r=>r.delayed).length
    $('dividendStatus').textContent=[
      data.failed?'行情更新失败，保留最近报价。':'',
      data.ledgerFailed?'分红记录更新失败，等待重试。':!data.ledgerAt?'正在同步分红记录…':'',
      delayed?`${delayed} 只报价滞后或缺失，已置底并排除出汇总。`:''
    ].join('')
    cards()
    setTabs('dividendTabs',tab)
    const cols=fields[tab],peak=Math.max(1,...visible.map(r=>r.yieldPct??0))
    const heading=cols.map(k=>{
      const ranked=k===sort,order=direction===1?'ascending':'descending'
      const suffix=k==='cash'?'<span class="divUnit">（元）</span>':''
      return `<th scope="col" aria-sort="${ranked?order:'none'}"><button data-field="${k}">${columns[k]}${suffix}${ranked?(direction===1?' ↑':' ↓'):''}</button></th>`
    }).join('')
    const head=$('dividendHead'),key=tab+sort+direction
    if(head.dataset.key!==key){
      head.dataset.key=key
      head.innerHTML='<tr>'+heading+'</tr>'
    }
    $('dividendRows').innerHTML=visible.map(r=>
      `<tr data-code="${r.code}" class="${r.delayed?'delayed':''}">${cols.map(k=>`<td>${cell(r,k,peak)}${k==='name'&&r.delayed?'<small class="divDelay">报价滞后</small>':''}</td>`).join('')}</tr>`).join('')||
      `<tr><td colspan="${cols.length}">没有匹配的股票，请修改名称或行业。</td></tr>`
    $('csv').disabled=!visible.length
  }
  function download(){
    if(!visible.length)return
    const lines=[['代码','名称','行业','行情时间','最新价(元)','涨跌幅(%)','近12个月股息率(%)','税前每股派息(元)','派息次数','最近除息日','PE(TTM)','PB','成交量(手)','成交额(元)','换手率(%)','报价状态']]
    for(const r of visible){
      lines.push([r.code,r.name,r.sector,r.time,r.price,r.pct,r.yieldPct?.toFixed(4),r.cash?.toFixed(6),r.count,r.exDate,
        r.pe,r.pb,r.volume,r.amount,r.turnover,r.delayed?'滞后或缺失':'正常'])
    }
    const csv=lines.map(line=>line.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n')
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}))
    link.download='红利股_'+(data.day??'观察名单')+'.csv'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),2000)
  }
  async function refresh(){
    if(!active())return
    const turn=++seq
    try{
      const res=await fetch('./api/dividends',{signal:AbortSignal.timeout(10000)})
      if(res.status===401){location.reload();return}
      if(!res.ok)throw Error('HTTP '+res.status)
      const next=await res.text()
      if(turn!==seq||!active()||next===revision)return
      data=JSON.parse(next)
      const select=$('dividendSector')
      if(select.options.length===1)for(const s of new Set(data.rows.map(r=>r.sector)))select.add(new Option(s,s))
      render()
      revision=next
    }catch{
      if(turn!==seq||!active())return
      revision=''
      $('dividendStatus').textContent='红利股数据读取失败，将自动重试。'
    }
  }
  function enter(){
    document.title='红利股 | 宽基雷达'
    $('csv').disabled=!visible.length
    window.scrollTo({top:returnY,behavior:'instant'})
    returnY=0
    refresh()
  }
  function init(){
    const reset=()=>{
      $('dividendScroll').scrollTop=0
      render()
    }
    $('dividendSector').onchange=$('dividendSearch').oninput=reset
    $('dividendTabs').onclick=e=>{
      const next=e.target.closest('button')?.dataset.key
      if(!next||next===tab)return
      tab=next
      if(!fields[tab].includes(sort)){sort='yieldPct';direction=-1}
      $('dividendScroll').scrollLeft=0
      reset()
    }
    $('dividendHead').onclick=e=>{
      const next=e.target.closest('button')?.dataset.field
      if(!next)return
      direction=sort===next?-direction:next==='name'?1:-1
      sort=next
      reset()
      $('dividendHead').querySelector(`[data-field="${next}"]`)?.focus({preventScroll:true})
    }
    $('dividendRows').onclick=()=>{returnY=window.scrollY}
    setInterval(()=>{if(!document.hidden)refresh()},15000)
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()})
  }
  return {init,active,enter,refresh,download}
})()
