import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {hashSync} from 'bcryptjs'
import {createAccess,sendHtml} from './access.mjs'

const site='https://example.org/etf/'
async function fixture(t){
  const store={'site-auth':{username:'test',hash:hashSync('sample-password',4)}}
  let now=1000000
  const start=()=>createAccess({origin:site,load:k=>store[k],save:(k,v)=>store[k]=v,now:()=>now})
  let access=start()
  const server=createServer(async(req,res)=>{
    const path=req.url.split('?')[0]
    if(!await access.allow(req,res,path))return
    sendHtml(res,200,'<p>application</p>')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const request=(path,headers={},method='GET',body)=>fetch('http://127.0.0.1:'+server.address().port+path,
    {headers,method,redirect:'manual',body})
  const submit=(path,headers={},password='sample-password')=>request(path,{origin:'https://example.org',...headers},
    'POST',new URLSearchParams({username:'test',password}))
  return {request,submit,store,restart:()=>access=start(),expire:()=>now+=8*86400000}
}

test('手机首页和 HEAD 都声明 HTML，无系统密码挑战或附件下载',async t=>{
  const {request}=await fixture(t)
  for(const path of ['/','/?from=mobile','/index.html']){
    const res=await request(path)
    assert.equal(res.status,200)
    assert.match(res.headers.get('content-type'),/^text\/html/)
    assert.equal(res.headers.get('content-disposition'),'inline')
    assert.equal(res.headers.get('www-authenticate'),null)
    assert.match(await res.text(),/登录看板/)
  }
  const head=await request('/',{},'HEAD')
  assert.match(head.headers.get('content-type'),/^text\/html/)
  assert.equal(await head.text(),'')
})

test('登录前保护行情与提醒接口，错误密码留在表单，同源校验和频率限制生效',async t=>{
  const {request,submit}=await fixture(t)
  for(const path of ['/api/state','/api/events','/api/close','/api/volume','/api/security/600519','/charts.mjs']){
    const res=await request(path)
    assert.equal(res.status,401)
    assert.equal(res.headers.get('www-authenticate'),null)
  }
  assert.equal((await submit('/login',{origin:'https://example.net'})).status,403)
  for(let n=0;n<6;n++){
    const res=await submit('/login',{},'wrong')
    assert.equal(res.headers.get('set-cookie'),null)
    assert.match(await res.text(),/用户名或密码不正确/)
  }
  assert.match(await (await submit('/login')).text(),/尝试过于频繁/)
})

test('登录凭据只用于校验，Cookie 限定目录、HTTPS 和七天有效，退出及到期立即失效',async t=>{
  const {request,submit,store,restart,expire}=await fixture(t)
  const login=async()=>{
    const res=await submit('/login')
    assert.equal(res.status,303)
    assert.equal(res.headers.get('location'),'/etf/')
    const cookie=res.headers.get('set-cookie')
    assert.match(cookie,/Path=\/etf\/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800/)
    assert.ok(!JSON.stringify(store).includes(cookie.split(';')[0].split('=')[1]))
    return {cookie:cookie.split(';')[0]}
  }
  const session=await login()
  restart()
  assert.equal((await request('/api/state',session)).status,200)
  assert.match(await (await request('/',session)).text(),/application/)
  const out=await submit('/logout',session)
  assert.match(out.headers.get('set-cookie'),/Max-Age=0/)
  assert.equal((await request('/api/state',session)).status,401)
  const second=await login()
  expire()
  assert.equal((await request('/api/state',second)).status,401)
})

test('非浏览器 API 兼容显式 Basic，校验配置缺失时拒绝启动',async t=>{
  const {request}=await fixture(t)
  const authorization='Basic '+Buffer.from('test:sample-password').toString('base64')
  assert.equal((await request('/api/state',{authorization})).status,200)
  assert.equal((await request('/api/state',{authorization,'sec-fetch-site':'same-origin'})).status,401)
  assert.throws(()=>createAccess({origin:site,load:()=>null}),/云端登录配置/)
})
