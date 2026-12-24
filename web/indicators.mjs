export const windows=[5,10,20,30,60,120]

export function sma(values,n){
  let total=0
  return values.map((x,i)=>{
    total+=x
    if(i>=n)total-=values[i-n]
    return i+1<n?null:total/n
  })
}
function ema(values,n){
  let prev=values[0]
  return values.map(v=>prev=prev+(v-prev)*2/(n+1))
}
export function technical(rows){
  const prices=rows.map(r=>r[2])
  const ma=Object.fromEntries(windows.map(n=>[n,sma(prices,n)]))
  const slow=ema(prices,26)
  const dif=ema(prices,12).map((v,i)=>v-slow[i])
  const dea=ema(dif,9)
  const macd=dif.map((v,i)=>2*(v-dea[i]))
  let gain=0,loss=0
  const rsi=prices.map((v,i)=>{
    if(!i)return null
    const delta=v-prices[i-1]
    gain=(i<=14?gain:gain*13/14)+Math.max(0,delta)/14
    loss=(i<=14?loss:loss*13/14)+Math.max(0,-delta)/14
    return i<14?null:gain+loss===0?50:100*gain/(gain+loss)
  })
  return {ma,dif,dea,macd,rsi}
}
