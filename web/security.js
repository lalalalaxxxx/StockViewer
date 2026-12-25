const stockPage=(()=>{
  const match=()=>location.hash.match(/^#quote\/((?:sh|sz)?\d{6})(?:\/(watch|close|dividends))?$/)
  const active=()=>!!match()
  const link=(code,name,from='')=>`<a class="securityLink" href="#quote/${esc(code)}${from?'/'+from:''}" title="查看行情和技术指标">${name}</a>`
  const periods={day:'日',week:'周',month:'月',year:'年',minute:'分钟'}
  const colors=['#ffd177','#7db9ff','#e497ef','#5ee4ce','#ff9687','#b4c4da']
  const enabled=new Set([5,10,20,30])
  const up='#ff8074',down='#4dd6a3'
  const pct=n=>Number.isFinite(n)?fmt(n,2,true)+'%':'—'
  const price=n=>fmt(n,digits)
  const volume=n=>n==null?'—':n>=1e8?fmt(n/1e8)+' 亿手':n>=1e4?fmt(n/1e4)+' 万手':fmt(n,0)+' 手'
  const multiple=n=>n==null?'—':fmt(n)+' 倍'
  let key='',data,lib,calc,sequence=0,period='day',sub='volume',digits=2
  let chart,rows=[],values,times,overlays,series,indexByTime,hover
  const stamp=t=>Date.parse(t.replace(' ','T')+(t.length>10?':00Z':'T00:00:00Z'))/1000
  function info(s){$('securityInfo').textContent=s}
  function head(){
    const {q,warnings,phase,now,source,frames}=data
    const {symbol,kind,name,benchmark}=q
    const fund=kind==='ETF',index=kind==='指数',venue={sh:'沪',sz:'深',bj:'北'}[symbol.slice(0,2)]
    const late=phase==='交易时段'&&when(now)-when(q.time)>90000
    info([...warnings,...(late?['最新报价已超过 90 秒']:[])].join(' · '))
    digits=fund?3:2
    document.title=`${name} · ${symbol.slice(2)} | 宽基雷达`
    $('securityClock').textContent=phase+'　'+q.time
    $('securityCode').textContent=`${venue} ${symbol.slice(2)}　${kind}　${index?'点':'元'}`
    $('securityName').textContent=name
    $('securityPrice').innerHTML=`<strong>${price(q.price)}</strong> ${fmt(q.pre?q.price-q.pre:null,digits,true)}　${pct(q.pct)}`
    $('securityPrice').className=tone(q.pct)
    $('securityVolume').textContent='当日成交量　'+volume(q.volume)
    const pe=benchmark?multiple(benchmark.pe):multiple(q.pe)
    const facts=[['今开',price(q.open)],['最高',price(q.high)],['最低',price(q.low)],['昨收',price(q.pre)],
      ['成交额',q.amount==null?'—':(q.amount>=1e8?yi(q.amount)+' 亿':fmt(q.amount/1e4)+' 万')],
      ['换手率',q.turnover==null?'—':fmt(q.turnover)+'%'],
      [fund?'跟踪指数 PE':'市盈率 PE',pe],kind==='A股'?['市净率 PB',multiple(q.pb)]:['振幅',q.amplitude==null?'—':fmt(q.amplitude)+'%']]
    $('securityFacts').innerHTML=facts.map(([title,v])=>`<div><span>${title}</span><b>${v}</b></div>`).join('')
    if(benchmark){
      $('securityFacts').children[6].firstChild.innerHTML=link(benchmark.code,esc(benchmark.name)+' PE')
    }
    const daily=calc.technical(frames.day).ma
    $('dailyAsOf').textContent='截至 '+(frames.day.at(-1)?.[0]??'—')
    $('dailyMeans').innerHTML=calc.windows.map(n=>{
      const mean=daily[n].at(-1),diff=mean?(q.price/mean-1)*100:null
      return `<div><span>${n} 日均线</span><b>${price(mean)}</b><small class="${tone(diff)}">${pct(diff)}</small></div>`
    }).join('')
    const note=fund?benchmark?`PE 为跟踪指数 ${benchmark.name} 的市盈率（${benchmark.time}）。`:'ETF 不直接计算公司市盈率，暂无对应指数估值。':
      'PE 为行情源提供的最新市盈率。'+(q.pe<0?'负值表示亏损。':'')
    $('securitySource').textContent=`${source}，时间为北京时间。${note} 日均线下方显示最新价相对均线的偏离幅度。分红、拆分等会影响不复权走势。`
  }
  function readout(i){
    if(!rows.length)return
    const [d,o,c,h,l,v]=rows[i]
    const prev=period==='minute'?data.q.pre:rows[i-1]?.[2]
    const move=prev?(c/prev-1)*100:null
    const stats=period==='minute'?[['价格',c]]:[['开',o],['高',h],['低',l],['收',c]]
    $('barDetails').innerHTML=`<b>${esc(d)}</b>`+stats.map(([t,n])=>`<span>${t} <b>${price(n)}</b></span>`).join('')+
      `<span class="${tone(move)}">${pct(move)}</span>`
    for(const n of calc.windows)$('line'+n).textContent=price(values.ma[n][i])
    const decimals=digits+1
    $('subValue').textContent=sub==='volume'?'成交量　'+volume(v):sub==='macd'?
      `DIF ${fmt(values.dif[i],decimals)}　DEA ${fmt(values.dea[i],decimals)}　MACD ${fmt(values.macd[i],decimals)}`:
      `RSI (14)　${fmt(values.rsi[i])}`
  }
  function reset(){
    if(!chart||!rows.length)return
    const count=period==='minute'?rows.length:Math.min(rows.length,innerWidth<600?55:115)
    chart.timeScale().setVisibleLogicalRange({from:rows.length-count-.5,to:rows.length+.5})
  }
  function dispose(){
    chart?.remove()
    chart=null
    hover=null
    $('pricePlot').replaceChildren()
  }
  function plot(keep=false){
    const range=keep?chart?.timeScale().getVisibleLogicalRange():null
    const tracking=range&&range.to>=rows.length-1
    const oldLength=rows.length
    dispose()
    setTabs('periods',period)
    setTabs('subIndicators',sub)
    const minute=period==='minute'
    rows=data.frames[period]
    $('barDetails').textContent=$('subValue').textContent=$('maLines').textContent=''
    $('chartHelp').textContent=(minute?'按分钟结束时间标记，当前分钟会更新。涨跌幅相对昨收，省略午休。':'不复权 · '+rows.length+' 根'+periods[period]+' K。')+
      `MA5 表示 5 ${periods[period]}均线，点击均线可显示或隐藏。拖动查看历史，滚轮或双指缩放。`
    if(!rows.length){
      $('pricePlot').innerHTML='<div class="empty">该周期暂无行情</div>'
      return
    }
    values=calc.technical(rows)
    times=rows.map(r=>stamp(r[0]))
    indexByTime=new Map(times.map((t,i)=>[t,i]))
    const label=t=>{
      const d=new Date(t*1000).toISOString()
      return minute?d.slice(11,16):period==='year'?d.slice(0,4):period==='month'?d.slice(0,7):d.slice(2,10)
    }
    const priceFormat={type:'price',precision:digits,minMove:10**-digits}
    chart=lib.createChart($('pricePlot'),{
      autoSize:true,layout:{background:{type:'solid',color:'#101f32'},textColor:'#a1b6cd',fontSize:11,
        panes:{separatorColor:'#2b415b',separatorHoverColor:'#486487'}},
      grid:{vertLines:{color:'#1b3046'},horzLines:{color:'#24374d'}},
      crosshair:{mode:lib.CrosshairMode.Normal},
      rightPriceScale:{borderColor:'#2e445d',minimumWidth:60},
      localization:{locale:'zh-CN',timeFormatter:label},
      timeScale:{borderColor:'#2e445d',timeVisible:minute,secondsVisible:false,minBarSpacing:.25,
        tickMarkFormatter:label,rightOffset:1,fixLeftEdge:true,fixRightEdge:true},
      handleScroll:{vertTouchDrag:false}
    })
    const main=chart.addSeries(minute?lib.AreaSeries:lib.CandlestickSeries,minute?
      {priceFormat,lineColor:'#79baff',lineWidth:2,topColor:'#548fee50',bottomColor:'#419cfe04'}:
      {priceFormat,upColor:up,downColor:down,wickUpColor:up,wickDownColor:down,borderVisible:false})
    main.setData(rows.map(([,open,close,high,low],i)=>minute?{time:times[i],value:close}:{time:times[i],open,close,high,low}))
    if(minute&&data.q.pre)main.createPriceLine({price:data.q.pre,color:'#9badc4',lineWidth:1,lineStyle:2,axisLabelVisible:true,title:'昨收'})
    const line=(arr,color,pane=0,visible=true)=>{
      const curve=chart.addSeries(lib.LineSeries,{color,lineWidth:pane?2:1,priceLineVisible:false,lastValueVisible:false,
        crosshairMarkerVisible:false,visible,priceFormat:pane?{type:'price',precision:sub==='macd'?digits+1:2,minMove:sub==='macd'?10**(-digits-1):.01}:priceFormat},pane)
      curve.setData(arr.map((value,i)=>({time:times[i],value})).filter(r=>Number.isFinite(r.value)))
      return curve
    }
    overlays=new Map()
    $('maLines').innerHTML=calc.windows.map((n,j)=>{
      const can=rows.length>=n
      if(can)overlays.set(n,line(values.ma[n],colors[j],0,enabled.has(n)))
      return `<button data-n="${n}" aria-pressed="${can&&enabled.has(n)}" style="--ma:${colors[j]}" ${can?'':'disabled'}>MA${n} <b id="line${n}"></b></button>`
    }).join('')
    if(sub==='volume'||sub==='macd'){
      series=chart.addSeries(lib.HistogramSeries,{priceLineVisible:false,lastValueVisible:false,priceFormat:sub==='volume'?{type:'volume'}:
        {type:'price',precision:digits+1,minMove:10**(-digits-1)}},1)
      series.setData(rows.flatMap((r,i)=>{
        const v=sub==='volume'?r[5]:values.macd[i]
        const rise=sub==='macd'?v>=0:minute?r[2]>=(rows[i-1]?.[2]??data.q.pre):r[2]>=r[1]
        return v==null?[]:[{time:times[i],value:v,color:rise?'#f57e70c4':'#49c49ec4'}]
      }))
      if(sub==='macd'){line(values.dif,colors[0],1);line(values.dea,colors[1],1)}
    }else{
      const curve=line(values.rsi,colors[2],1)
      for(const price of [30,70])curve.createPriceLine({price,color:'#859bb7',lineWidth:1,lineStyle:2,axisLabelVisible:false})
    }
    chart.panes()[0].setStretchFactor(3)
    chart.panes()[1].setStretchFactor(1)
    if(range&&tracking&&rows.length!==oldLength){
      const delta=rows.length-oldLength
      chart.timeScale().setVisibleLogicalRange({from:range.from+delta,to:range.to+delta})
    }else if(range)chart.timeScale().setVisibleLogicalRange(range)
    else reset()
    chart.subscribeCrosshairMove(e=>{
      hover=indexByTime.get(e.time)
      readout(hover??rows.length-1)
    })
    readout(rows.length-1)
  }
  async function refresh(){
    if(!active()||!key)return
    const id=++sequence
    try{
      const [response,library,formulas]=await Promise.all([
        fetch('./api/security/'+key,{signal:AbortSignal.timeout(15500)}),
        import('./charts.mjs'),import('./indicators.mjs')
      ])
      if(!response.ok)throw Error('HTTP '+response.status)
      const res=await response.json()
      if(id!==sequence||!active())return
      const same=data?.q.symbol===res.q.symbol&&data.q.time.slice(0,10)===res.q.time.slice(0,10)
      const changed=!same||!chart||JSON.stringify(data.frames[period])!==JSON.stringify(res.frames[period])
      lib=library;calc=formulas;data=res
      $('securityBody').hidden=false
      fundFlow.security(key)
      head()
      if(changed)plot(same)
    }catch(e){
      if(id!==sequence)return
      info(data?'更新失败，保留最近行情，稍后自动重试。':'暂时无法载入证券详情，请检查代码或点击刷新。')
      console.warn('证券详情',e.message)
    }
  }
  function route(){
    const m=match()
    sequence++
    if(!m){
      if(key){
        dispose();data=null;key=''
        const target=location.hash.slice(1)
        if(['detail','sources','sub'].includes(target))requestAnimationFrame(()=>$(target).scrollIntoView())
      }
      return
    }
    key=m[1]
    data=null;period='day'
    dispose()
    $('securityBody').hidden=true
    $('securityClock').textContent=''
    const [href,title]=({watch:['#watchlist','我的自选'],close:['#close','收盘总结'],dividends:['#dividends','红利股']})[m[2]]??['#detail','ETF 明细']
    $('securityBack').href=href
    $('securityBack').textContent='‹ 返回 '+title
    window.scrollTo({top:0,behavior:'instant'})
    document.title='证券详情 | 宽基雷达'
    info('正在载入走势和技术指标…')
    refresh()
  }
  function init(){
    document.addEventListener('click',e=>{
      if(e.target.closest('a,button,input,select')||window.getSelection()?.toString())return
      const a=e.target.closest('tr,.watchRow,.hitRow')?.querySelector('a.securityLink')
      if(a)location.hash=a.hash
    })
    $('periods').onclick=e=>{
      const b=e.target.closest('button')
      if(b&&data&&period!==b.dataset.key){period=b.dataset.key;plot()}
    }
    $('subIndicators').onclick=e=>{
      const b=e.target.closest('button')
      if(b&&data&&sub!==b.dataset.key){sub=b.dataset.key;plot(true)}
    }
    $('maLines').onclick=e=>{
      const b=e.target.closest('button')
      if(!b)return
      const n=+b.dataset.n
      if(enabled.has(n))enabled.delete(n)
      else enabled.add(n)
      b.setAttribute('aria-pressed',String(enabled.has(n)))
      overlays.get(n)?.applyOptions({visible:enabled.has(n)})
    }
    $('chartActions').onclick=e=>{
      if(!chart)return
      const action=e.target.dataset.zoom,s=chart.timeScale(),range=s.getVisibleLogicalRange()
      if(action==='reset')return reset()
      if(!action||!range)return
      const width=Math.min(rows.length+1,Math.max(6,(range.to-range.from)*(action==='in' ? .67 : 1.5)))
      const from=Math.max(-.5,range.to-width)
      s.setVisibleLogicalRange({from,to:from+width})
    }
    setInterval(()=>{if(active()&&!document.hidden)refresh()},15000)
    document.addEventListener('visibilitychange',()=>{if(active()&&!document.hidden)refresh()})
  }
  return {init,active,link,route,refresh}
})()
