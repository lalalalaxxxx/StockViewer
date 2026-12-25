const myWatch=(()=>{
  const el=id=>document.getElementById(id)
  const matches=el('searchHits'), query=el('symbolInput'), info=el('searchInfo')
  const board=el('watchRows')
  let list={items:[],rev:-1}, latest, timer, sequence=0, writing=false, lastDraw='', hits=[]
  const active=()=>location.hash==='#watchlist'
  const clock=t=>t?.slice(11)??'—'
  const percent=n=>Number.isFinite(n)?`<span class="${tone(n)}">${fmt(n,2,true)}%</span>`:'<span class="small">—</span>'
  const market=item=>({SH:'沪',SZ:'深',BJ:'北'})[item.market]||''
  const label=item=>`<strong>${stockPage.link(item.code,esc(item.name),'watch')}</strong><small>${market(item)} · ${esc(item.code)}　${esc(item.kind)}</small>`
  const button=(action,c,txt,tip)=>`<button data-operation="${action}" data-code="${esc(c)}" type="button" title="${esc(tip)}">${txt}</button>`
  async function post(body){
    const res=await fetch('./api/watchlist',{method:'POST',headers:{...etfAlerts.headers,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(11000)})
    const payload=await res.json()
    if(!res.ok)throw Error(payload.error||'操作失败')
    return payload
  }
  function switchView(){
    const on=active(),closing=closePage.active(),security=stockPage.active(),dividend=dividendPage.active()
    el('dividendView').hidden=!dividend
    el('watchView').hidden=!on
    el('closeView').hidden=!closing
    el('securityView').hidden=!security
    el('load').hidden=closing||security||dividend||!!latest
    el('page').hidden=on||closing||security||dividend||!latest
    el('csv').hidden=on||closing||security
    el('csv').disabled=!latest
    el('message').hidden=closing||security||dividend||!el('message').textContent
    el('dividendLink').classList.toggle('chosen',dividend)
    el('watchLink').classList.toggle('chosen',on)
    el('closeLink').classList.toggle('chosen',closing)
    el('overviewLink').classList.toggle('chosen',!on&&!closing&&!security&&!dividend)
    stockPage.route()
    if(security)return
    if(dividend){
      dividendPage.enter()
    }else if(closing){
      window.scrollTo({top:0,behavior:'instant'})
      closePage.refresh()
    }else if(on){
      document.title='我的自选 | 宽基雷达'
      window.scrollTo({top:0,behavior:'instant'})
      render()
    }else if(latest){
      document.title=latest.day+' · 国家队动向观察 | 宽基雷达'
      charts()
    }
  }
  function renderHits(){
    matches.replaceChildren()
    for(const item of hits){
      const added=list.items.some(x=>x.code===item.code)
      const entry=document.createElement('div')
      entry.className='hitRow'
      entry.innerHTML=`<div>${label(item)}</div>${Number.isFinite(item.price)?`<div class="hitQuote">${item.price} ${percent(item.pct)}</div>`:''}${added?'<span class="small">已添加</span>':button('add',item.code,'＋ 自选','添加到我的自选')}`
      matches.append(entry)
    }
  }
  async function search(){
    clearTimeout(timer)
    const n=++sequence, q=query.value.trim()
    hits=[];renderHits()
    if(!q){info.textContent='';return}
    info.textContent='搜索中…'
    try{
      const result=await post({action:'search',query:q})
      if(n!==sequence)return
      hits=result.hits
      renderHits()
      info.textContent=hits.length?'':'未找到匹配的 A 股或 ETF，请尝试 6 位代码。'
    }catch(e){if(n===sequence)info.textContent=e.message}
  }
  async function change(e){
    const btn=e.target.closest('button[data-operation]')
    if(!btn||writing)return
    const {operation:action,code}=btn.dataset
    const x=(action==='add'?hits:list.items).find(it=>it.code===code)
    if(!x)return
    if(action==='remove'&&!confirm(`从账号自选中移除 ${x.name}（${code}）？`))return
    try{
      writing=true;btn.disabled=true
      const next=await post({action,code,muted:!x.muted})
      if(next.rev>=list.rev)list=next
      if(action==='add'){
        clearTimeout(timer);sequence++;hits=[];query.value=''
        query.focus({preventScroll:true})
      }
      const status=action==='add'?'已加入自选':action==='remove'?'已移除':x.muted?'已恢复提醒':'已静音'
      info.textContent=x.name+' · '+status
      renderHits();render()
    }catch(error){info.textContent=error.message}
    finally{writing=false;btn.disabled=false}
  }
  function renderRules(a){
    if(!a)return
    const c=a.config
    el('watchSummary').textContent=c.enabled?`提醒阈值　1 分钟 ±${c.quick}%　5 分钟 ±${c.fast}%　当日 ±${c.daily}%`:'本设备的提醒已暂停'
    el('watchPush').textContent=!c.enabled?'点击「调整提醒」重新开启':a.issue||(a.subscribed?'网页弹窗 + 系统推送':'网页弹窗 · 未订阅系统推送')
    const events=a.events.filter(x=>x.watched)
    el('watchEvents').innerHTML=events.length?events.map(e=>`<div class="watchEvent"><time>${esc(clock(e.time))}</time><b>${esc(e.name)} ${esc(e.code)}</b><span>${esc(e.text)}</span><span>${esc(e.price)} 元</span></div>`).join(''):'暂未触发自选提醒。'
  }
  function render(){
    el('watchCount').textContent=list.items.length
    if(!latest || !active())return
    const {phase,now,alerts}=latest
    el('watchStamp').textContent=`${phase}　${now.slice(0,10)}　盘中约每 15 秒采集`
    renderRules(alerts)
    const stale=x=>x.unavailable || (phase==='交易时段' && when(now)-when(x.time)>90000)
    const rows=list.items
    const up=rows.filter(x=>x.pct>0&&!stale(x)).length
    const down=rows.filter(x=>x.pct<0&&!stale(x)).length
    el('watchStats').innerHTML=rows.length?`<span class="up">上涨 ${up}</span>　<span class="down">下跌 ${down}</span>　共 ${rows.length} 只`:'0 只'
    el('watchHint').textContent=rows.length?'短时涨跌需连续采样，开盘和午休后从头计时。横线表示数据不足。静音和移除会同步到同一账号下的设备。':'可以通过上方搜索框添加股票或 ETF。自选不计入宽基报表。'
    const key=[list.rev,phase,rows.map(stale).join(),alerts?.config.enabled].join(',')
    if(key===lastDraw)return
    lastDraw=key
    if(!rows.length){
      board.innerHTML='<div class="watchEmpty"><svg viewBox="0 0 80 68" aria-hidden="true"><path d="M7 55V9 M7 55H74" stroke="#465f79"/><path d="M12 43 27 31 41 36 63 14" stroke="#64decd" stroke-width="3"/><circle cx="63" cy="14" r="5" fill="#64decd"/></svg><strong>添加第一只自选</strong><p>输入代码或简称，点击「＋ 自选」开始监控。</p><div class="examples"><button data-q="600519">600519</button><button data-q="宁德时代">宁德时代</button><button data-q="黄金ETF">黄金ETF</button></div></div>'
      return
    }
    const header='<div class="watchRow watchHeader"><span>证券 / 代码</span><span>最新价</span><span>当日涨跌</span><span>1 分钟</span><span>5 分钟</span><span>行情时间</span><span>操作</span></div>'
    board.innerHTML=header+rows.map(item=>{
      const {code,kind,price,pct,quick,fast,source,muted}=item
      const age=stale(item)
      const stamp=item.time.startsWith(now.slice(0,10))?clock(item.time):item.time.slice(5,16)
      const status=age?'数据滞后':item.amount===0?'暂无成交':source
      const move=phase==='交易时段'&&!age
      return `<div class="watchRow${age?' behind':''}" data-symbol="${code}">
        <div class="ticker">${label(item)}</div>
        <div class="lastPx ${tone(pct)}">${fmt(price,kind==='ETF'?3:2)}</div>
        <div class="dayPct">${percent(pct)}</div>
        <div class="move1"><small>1 分钟</small>${percent(move?quick:null)}</div>
        <div class="move5"><small>5 分钟</small>${percent(move?fast:null)}</div>
        <div class="quoteTime">${esc(stamp)}<small>${esc(status)}</small></div>
        <div class="rowActions">${button('mute',code,muted?'恢复提醒':'静音',muted?'恢复该证券的提醒':'暂停该证券的提醒')}${button('remove',code,'移除','从自选列表移除')}</div>
      </div>`
    }).join('')
  }
  function receive(s){
    latest=s
    if(s.watchlist.rev>=list.rev){
      const changed=s.watchlist.items.map(x=>x.code).join()!==list.items.map(x=>x.code).join()
      list=s.watchlist
      if(changed)renderHits()
    }
    render()
  }
  function init(){
    el('marketSwitch').hidden=false
    el('watchSetup').onclick=()=>el('bell').click()
    el('symbolSearch').onsubmit=e=>{e.preventDefault();search()}
    query.oninput=e=>{
      ++sequence;clearTimeout(timer)
      hits=[];renderHits();info.textContent=''
      if(!e.isComposing && query.value.trim())timer=setTimeout(search,350)
    }
    query.oncompositionend=()=>{clearTimeout(timer);timer=setTimeout(search,350)}
    matches.onclick=change
    board.onclick=e=>{
      if(e.target.dataset.q){query.value=e.target.dataset.q;search()}
      else change(e)
    }
    window.addEventListener('hashchange',switchView)
    window.addEventListener('etf-alert',()=>update())
    window.addEventListener('etf-rules',e=>{
      if(latest)latest.alerts=e.detail
      renderRules(e.detail)
    })
    navigator.serviceWorker?.addEventListener('message',e=>{if(e.data==='open-watchlist')location.hash='watchlist'})
    switchView()
  }
  return {init,receive}
})()
