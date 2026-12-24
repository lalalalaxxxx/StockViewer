import { randomBytes, createHash } from 'node:crypto'
import { compare } from 'bcryptjs'
import { readFileSync } from 'node:fs'

const cookie='etf_session'
const lifetime=7*86400
const digest=value=>createHash('sha256').update(value).digest('hex')
const loginTemplate=readFileSync(new URL('./web/login.html',import.meta.url),'utf8')

export function sendHtml(res,status,body){
  res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Content-Disposition':'inline',
    'Cache-Control':'private, no-store','Content-Length':Buffer.byteLength(body)}).end(body)
}

export function createAccess({origin,load,save,now=Date.now}){
  const site=new URL(origin),account=load('site-auth')
  if(site.protocol!=='https:'||!site.pathname.endsWith('/')||!account?.username||
    !/^\$2[aby]\$\d{2}\$.{53}$/.test(account.hash))throw Error('云端登录配置缺失或无效')
  const version=digest(account.username+'\n'+account.hash)
  const stored=load('site-sessions')
  const sessions=new Map(stored?.version===version?stored.sessions:[])
  const attempts=new Map()
  let checking=0
  const persist=()=>save('site-sessions',{version,sessions:[...sessions]})
  const valid=id=>!!id&&sessions.get(id)>now()
  const setCookie=(res,token,ttl)=>res.setHeader('Set-Cookie',cookie+'='+token+'; Path='+site.pathname+
    '; HttpOnly; Secure; SameSite=Lax; Max-Age='+ttl)
  function redirect(res){
    res.writeHead(303,{Location:site.pathname,'Content-Type':'text/html; charset=utf-8'}).end()
  }
  function issue(res){
    for(const [key,expiry] of sessions)if(expiry<=now())sessions.delete(key)
    while(sessions.size>=64)sessions.delete(sessions.keys().next().value)
    const token=randomBytes(32).toString('base64url')
    sessions.set(digest(token),now()+lifetime*1000)
    persist()
    setCookie(res,token,lifetime)
    redirect(res)
  }
  async function verify(req,user,password){
    const ip=req.headers['x-etf-client']||req.socket.remoteAddress
    const time=now()
    for(const [k,v] of attempts)if(v.until<=time)attempts.delete(k)
    const limit=attempts.get(ip)??{n:0,until:time+60000}
    if(limit.n>=6||checking>=3||attempts.size>=2048)return 429
    limit.n++
    attempts.set(ip,limit)
    if(!user||!password||Buffer.byteLength(password)>72)return 401
    checking++
    try{
      if(await compare(password,account.hash)&&user===account.username){
        attempts.delete(ip)
        return 200
      }
      return 401
    }finally{checking--}
  }
  function login(res,msg=''){
    // A document request always gets renderable HTML, never an empty Basic challenge.
    sendHtml(res,200,loginTemplate.replace('<!-- MESSAGE -->',msg))
  }
  async function allow(req,res,path){
    if(['/sw.js','/manifest.webmanifest','/icon.png'].includes(path)&&['GET','HEAD'].includes(req.method))return true
    const token=req.headers.cookie?.match(/(?:^|;\s*)etf_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1]
    const id=token?digest(token):null
    if(req.method==='POST'&&(path==='/login'||path==='/logout')){
      if(req.headers.origin!==site.origin){
        sendHtml(res,403,'<p>登录来源无效。请从看板首页重新打开。</p>')
        return false
      }
      if(path==='/logout'){
        if(id&&sessions.delete(id))persist()
        setCookie(res,'',0)
        redirect(res)
        return false
      }
      if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')){
        login(res,'请使用本页表单登录。')
        return false
      }
      let body=''
      req.setEncoding('utf8')
      for await(const chunk of req){
        body+=chunk
        if(body.length>1024){login(res,'输入内容过长。');return false}
      }
      const params=new URLSearchParams(body)
      const status=await verify(req,params.get('username')?.trim(),params.get('password'))
      if(status===200)issue(res)
      else login(res,status===429?'尝试过于频繁，请稍等一分钟再试。':'用户名或密码不正确，请检查后重试。')
      return false
    }
    if(valid(id)){
      if(path==='/api/events')res.sessionActive=()=>valid(id)
      return true
    }
    const api=path.startsWith('/api/')
    // Preserve preemptive Basic for existing non-browser API clients.
    if(api&&!req.headers['sec-fetch-site']&&req.headers.authorization?.startsWith('Basic ')){
      const pair=Buffer.from(req.headers.authorization.slice(6),'base64').toString('utf8')
      const colon=pair.indexOf(':')
      if(colon>0&&await verify(req,pair.slice(0,colon),pair.slice(colon+1))===200)return true
    }
    if(api||path.endsWith('.mjs')){
      res.writeHead(401,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify({error:'请重新登录'}))
    }else if(['GET','HEAD'].includes(req.method)&&['/','/index.html'].includes(path)){
      login(res)
    }else{
      sendHtml(res,404,'<p>未找到页面。</p>')
    }
    return false
  }
  return {allow}
}
