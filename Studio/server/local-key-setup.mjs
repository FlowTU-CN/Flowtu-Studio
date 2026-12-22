// Run explicitly on the Mac. No public route or file serving.
import {createServer} from 'node:http'
import {mkdirSync,writeFileSync,renameSync,rmSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
const host='127.0.0.1:4286', origin='http://'+host
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>连接 GPT · FlowTU Studio</title>
<style>body{min-height:100svh;display:grid;place-items:center;background:#141414;color:#eee;font:15px/1.6 -apple-system,sans-serif;margin:0}main{width:min(28em,78vw);padding:30px 32px;border-radius:22px;background:#202020;border:1px solid #444;box-shadow:0 22px 65px #0004}b{color:#ffb672}p{color:#b8b8b8}input,button{display:block;width:100%;box-sizing:border-box;font:inherit;margin:14px 0;border:1px solid #555;color:inherit;background:#151515;padding:12px;border-radius:12px}button{font-weight:600;background:#ffb672;border:0;color:#171310;cursor:pointer}a{color:#ffd5b1}</style>
<main><b>flowtu　/　Studio</b><h1>连接 GPT</h1>
<p>在 <a target="_blank" rel="noopener noreferrer" href="https://platform.openai.com/api-keys">OpenAI 密钥页</a> 创建或复制完整 Secret key。Tracking ID 和带省略号的缩写无法用于调用。</p>
<form method="post" autocomplete="off"><label>Secret key<input name="token" type="password" placeholder="sk-…" autofocus required autocomplete="new-password" maxlength="1024"></label><button>验证并保存到这台 Mac</button></form>
<p>只向 OpenAI 官方接口验证。密钥保存在你的 Mac 个人配置目录，公开试听页和访客工程无法使用它。</p></main></html>`
let busy=false
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
 const reply=(status,s)=>{res.writeHead(status,{'content-type':'text/html;charset=utf-8'});res.end(s)}
 const show=(code,text)=>reply(code,html.replace('<form method=', '<p role="alert"><b>'+text+'</b></p><form method='))
 if(req.headers.host!==host||req.url!=='/'||req.headers.forwarded||req.headers['x-forwarded-host'])return reply(404,'')
 if(req.method==='GET')return reply(200,html)
 if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/x-www-form-urlencoded')return reply(403,'')
 if(busy)return reply(409,'请稍后再试')
 busy=true
 const temp=join(homedir(),'.config/flowtu-workbench','.gpt-key-'+process.pid)
 try{
  let body=''
  for await(const b of req){body+=b;if(body.length>4096)return reply(413,'输入太长')}
  const key=new URLSearchParams(body).get('token')?.trim()
  if(!key||!/^sk-[A-Za-z0-9_-]{15,1021}$/.test(key))return show(400,'请输入完整 Secret key。')
  const r=await fetch('https://api.openai.com/v1/models/'+encodeURIComponent(process.env.FLOWTU_GPT_MODEL?.trim()||'gpt-5.4-mini'),{headers:{authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(20000)})
  if(!r.ok)return show(422,'OpenAI 返回 HTTP '+r.status+'，请核对密钥和权限。未修改配置。')
  mkdirSync(join(homedir(),'.config/flowtu-workbench'),{recursive:true,mode:0o700})
  writeFileSync(temp,key,{flag:'wx',mode:0o600});renameSync(temp,join(homedir(),'.config/flowtu-workbench/gpt.key'))
  reply(200,html.replace(/<h1>[\s\S]*?<\/form>/,'<h1>已保存</h1><p>模型读取验证通过。<a href="http://127.0.0.1:4189/?example=night">进入本机 Studio</a>，在助手中选择 GPT。</p>'))
  console.log('Verified with OpenAI and stored.');server.close()
 }catch{rmSync(temp,{force:true});show(502,'暂时无法连接或写入，请稍后重试。')}finally{busy=false}
})
server.listen(4286,'127.0.0.1',()=>console.log('Local setup ready'))
setTimeout(()=>server.close(),3600_000).unref()
