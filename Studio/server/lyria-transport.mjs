import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {Agent,request} from 'node:https'
import {Readable} from 'node:stream'
import {setTimeout as pause} from 'node:timers/promises'

const run=promisify(execFile)
const origin='https://generativelanguage.googleapis.com'
export function loopbackProxy(settings){
    const values=new Map(settings.split(/\r?\n/).map(row=>row.trim().split(/\s+:\s+/,2)))
    const port=values.get('HTTPSPort')
    if(values.get('HTTPSEnable')!=='1'||!['127.0.0.1','localhost'].includes(values.get('HTTPSProxy'))||
        !/^[1-9]\d{0,4}$/.test(port)||Number(port)>65535)return
    return 'http://127.0.0.1:'+port
}

// Scope the Mac's existing loopback proxy to Lyria. Do not change proxy settings
// for the local DAW, other providers or unrelated applications.
let checked=0,proxy
async function systemProxy(){
    const [major,minor]=process.versions.node.split('.').map(Number)
    if(process.platform!=='darwin'||major<24||major===24&&minor<5||process.env.FLOWTU_LYRIA_SYSTEM_PROXY==='0'||
        process.env.HTTPS_PROXY||process.env.https_proxy)return
    if(Date.now()-checked<10000)return proxy
    const {stdout}=await run('/usr/sbin/scutil',['--proxy'],{timeout:1500,maxBuffer:65536}).catch(()=>({stdout:''}))
    proxy=loopbackProxy(stdout)
    checked=Date.now()
    return proxy
}
// A new tunnel handshake for each status poll is unreliable on intermittent links.
// Reuse an already verified TLS connection briefly. Request headers remain per call.
let activeAddress,agent
function proxied(url,opts,address){
    return new Promise((resolve,reject)=>{
        if(!agent||activeAddress!==address){
            activeAddress=address
            agent=new Agent({proxyEnv:{HTTPS_PROXY:address},keepAlive:true,maxFreeSockets:2,timeout:6500})
        }
        const {method,headers,signal,body}=opts
        // Node can wait for a proxy CONNECT before assigning a socket. Bound
        // that wait separately and do not queue any headers/body while waiting.
        let submitted=false
        const clear=()=>{
            clearTimeout(timer)
            signal?.removeEventListener('abort',abort)
        }
        function stop(error){
            clear()
            req.destroy(error)
            reject(error)
        }
        const abort=()=>stop(signal.reason)
        const req=request(url,{method,headers,agent,signal},res=>{
            clear()
            if(res.statusCode>=300&&res.statusCode<400){
                res.destroy()
                return reject(new Error('Lyria redirect refused'))
            }
            resolve(new Response([204,205,304].includes(res.statusCode)?null:Readable.toWeb(res),
                {status:res.statusCode,headers:res.headers}))
        })
        const timer=setTimeout(()=>stop(Object.assign(Error('Lyria connection timeout'),{code:'LYRIA_CONNECT_TIMEOUT'})),3200)
        signal?.addEventListener('abort',abort,{once:true})
        req.once('error',error=>{
            clear()
            // After submission only idempotent reads may be repeated.
            reject(submitted&&method==='POST'?new Error('Lyria delivery uncertain'):error)
        })
        req.once('socket',socket=>{
            const submit=()=>{
                if(req.destroyed||signal?.aborted||submitted)return
                clearTimeout(timer)
                socket.setTimeout(0)
                submitted=true
                req.end(body)
            }
            if(socket.secureConnecting)socket.once('secureConnect',submit)
            else submit()
        })
    })
}
export async function lyriaRequest(send,url,opts){
    const target=new URL(url)
    if(target.origin!==origin||target.username||target.password||!target.pathname.startsWith('/v1beta/'))
        throw Error('Invalid Lyria destination')
    const proxyAddress=send===fetch?await systemProxy():undefined
    for(let n=0;;n++){
        opts.signal?.throwIfAborted()
        try{
            return await (proxyAddress?proxied(url,opts,proxyAddress):send(url,opts))
        }catch(error){
            opts.signal?.throwIfAborted()
            // POST may have been billed. Retry only a read or an unambiguous
            // connection failure before the request could have reached Google.
            const cause=error.cause??error
            const pre=['LYRIA_CONNECT_TIMEOUT','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT','ENETUNREACH','EHOSTUNREACH','ECONNREFUSED'].includes(cause.code)||
                cause.message?.includes('before secure TLS connection was established')
            const safeRead=opts.method==='GET'&&['UND_ERR_SOCKET','ECONNRESET','ETIMEDOUT'].includes(cause.code)
            const retries=pre&&cause.code==='ECONNRESET'?7:2
            if(n>=retries||!pre&&!safeRead)throw error
            await pause(Math.min(220*2**n,900),undefined,{signal:opts.signal})
        }
    }
}
