import {request} from 'node:http'
import {readFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'

// Forward only the room protocol. Neither browser cookies nor personal model
// credentials are part of this channel. Other preview ports stay isolated.
const remote=join(homedir(),'.config/flowtu-workbench/remote')
export async function runningGateway(){
    try {
        const [address,pid]=await Promise.all(['address.txt','gateway.pid'].map(k=>readFile(join(remote,k),'utf8')))
        if(!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(address.trim())||!/^\d{1,9}$/.test(pid.trim())||Number(pid)<2)return
        process.kill(Number(pid),0)
        return address.trim()
    } catch {return}
}
export function bridgeRooms(resolveGateway=runningGateway,port=4194) {
    return async (req,res,next)=>{
        const path=req.url??''
        if(!/^\/api\/flowtu\/rooms\/[a-z]+(?:\/[A-Za-z0-9_-]{1,128})?(?:\?take=\d+)?$/.test(path))return next()
        const {host,origin,'sec-fetch-site':site}=req.headers
        if(!/^(127\.0\.0\.1|localhost|\[::1\]):4189$/.test(host)||
            !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||
            (site&&site!=='same-origin'&&site!=='none')||
            !(origin==='http://'+host||(!origin&&req.method==='GET'))||
            !['GET','POST','PUT'].includes(req.method)){
            res.writeHead(403);res.end();return
        }
        const address=await resolveGateway()
        if(req.aborted||res.destroyed)return
        if(!address)return next()
        const headers={host:new URL(address).host,origin:address,'sec-fetch-site':'same-origin','x-forwarded-proto':'https'}
        if(/^Bearer [A-Za-z0-9_-]{43}$/.test(req.headers.authorization))headers.authorization=req.headers.authorization
        for(const key of ['content-type','content-length']){
            if(req.headers[key])headers[key]=req.headers[key]
        }
        const relay=request({hostname:'127.0.0.1',port,path,method:req.method,headers},response=>{
            const copy={}
            for(const key of ['cache-control','content-type','content-length','x-flowtu-sender','x-flowtu-batch','x-accel-buffering','retry-after','x-content-type-options','cross-origin-resource-policy','referrer-policy']){
                if(response.headers[key])copy[key]=response.headers[key]
            }
            res.writeHead(response.statusCode??502,copy)
            response.on('error',()=>res.destroy())
            response.pipe(res)
        })
        relay.setTimeout(90000,()=>relay.destroy(Error('Room connection timed out')))
        relay.on('error',()=>{
            if(!res.headersSent&&!res.destroyed)res.writeHead(502).end()
            else res.destroy()
        })
        res.on('close',()=>{if(!res.writableFinished)relay.destroy()})
        req.on('aborted',()=>relay.destroy())
        req.pipe(relay)
    }
}
export function studioRoomBridgePlugin(){
    function install(server){
        const bridge=bridgeRooms()
        server.middlewares.use((req,res,next)=>{
            if(req.socket.localPort!==4189)return next()
            void bridge(req,res,next).catch(next)
        })
    }
    return {name:'flowtu-studio-room-bridge',configureServer:install,configurePreviewServer:install}
}
