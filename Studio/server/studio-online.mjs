import {createServer} from 'node:http'
import {realpathSync,statSync} from 'node:fs'
import {open,realpath} from 'node:fs/promises'
import {extname,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {pipeline} from 'node:stream/promises'
import {createStudioRooms} from './studio-rooms.mjs'
import {createCommunityTemplates} from './community-templates.mjs'

// Serve the application from a read-only production build. Never fall back to
// Vite, a directory listing, the workspace root or an AI provider.
const routes=new Set(['/','/create','/preferences','/storage','/privacy','/imprint','/manifesto','/open-project'])
const files=new Set([
    'night-producer.html','flowtu-simple/night-producer-before.wav','flowtu-simple/night-producer-global.wav',
    'flowtu-simple/night-producer-after.wav','flowtu-simple/night-producer-excerpt.wav',
    'index.html','community.html','night-ferry.html','popout.html','overlay-preview.html','build-info.json','manifesto.md',
    'flowtu-isolation.js','flowtu-icon-live.png','flowtu-icon.png','flowtu-icon.svg','flowtu-wordmark.png',
    'favicon.svg','favicon-live.svg','cover.png','logo.png','grid16.svg','empty.svg',
    'wasm-engine/offline-worker.js','tubular/index.json','wclap-sw.js','wclap-frame.html',
    'studio-vocals/detect.js','studio-vocals/audio_bundle.js','studio-vocals/yamnet.tflite',
    'studio-vocals/wasm/audio_wasm_internal.js','studio-vocals/wasm/audio_wasm_internal.wasm',
    'studio-vocals/LICENSE','studio-vocals/NOTICE','studio-vocals/SOURCES.md'
])
const folders=[
    /^assets\/[a-zA-Z0-9_-][\w.-]*\.(?:css|js|wasm|ttf|woff2|png|webp|jpg|svg)$/,
    /^fonts\/[\w-]+\.(?:woff2|ttf|txt)$/,
    /^images\/[\w-]+\.(?:webp|jpg|png|svg)$/,
    /^wasm-engine\/wasm\/(?:plugins\/)?[\w-]+\.wasm$/,
    /^instruments\/[\w-]+\.(?:sf2|txt)$/,
    /^tubular\/cartridges\/[\w-]+\.syx$/,
    /^flowtu-simple\/[\w-]+\.(?:mp3|mp4|jpg)$/
]
const types={
    '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
    '.json':'application/json; charset=utf-8','.wasm':'application/wasm','.mp3':'audio/mpeg','.wav':'audio/wav','.mp4':'video/mp4',
    '.woff2':'font/woff2','.ttf':'font/ttf','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml',
    '.webp':'image/webp','.txt':'text/plain; charset=utf-8','.md':'text/markdown; charset=utf-8'
}
function headers(res){
    res.setHeader('Cross-Origin-Opener-Policy','same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy','require-corp')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"frame-ancestors 'self'; base-uri 'self'; object-src 'none'")
    res.setHeader('Permissions-Policy','microphone=(self), camera=(), geolocation=()')
    res.setHeader('Cache-Control','no-store')
}
function fail(res,status){
    if(res.headersSent||res.destroyed){res.destroy();return}
    res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8'})
    res.end('Studio '+status)
}
function mediaRange(value,size){
    const m=/^bytes=(\d*)-(\d*)$/.exec(value)
    if(!m||(!m[1]&&!m[2]))return null
    const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]))
    const end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1
    return start<=end?{start,end}:null
}
async function serve(root,req,res){
    const path=req.url.split('?')[0]
    if(!path.startsWith('/')||path.includes('..'))return fail(res,404)
    const file=routes.has(path)?'index.html':path.slice(1)
    if(!files.has(file)&&!folders.some(pattern=>pattern.test(file)))return fail(res,404)
    if(req.method!=='GET'&&req.method!=='HEAD')return fail(res,405)
    const filepath=resolve(root,file)
    if(await realpath(filepath)!==filepath)return fail(res,404)
    const handle=await open(filepath,'r')
    try{
        const stat=await handle.stat()
        if(!stat.isFile())return fail(res,404)
        const {size}=stat
        const range=req.headers.range?mediaRange(req.headers.range,size):undefined
        if(range===null){
            res.setHeader('Content-Range','bytes */'+size)
            return fail(res,416)
        }
        res.setHeader('Content-Type',types[extname(file)]??'application/octet-stream')
        res.setHeader('Cache-Control',file.startsWith('assets/')?'private, max-age=31536000, immutable':'private, no-cache')
        res.setHeader('Accept-Ranges','bytes')
        if(range){
            res.statusCode=206
            res.setHeader('Content-Range',`bytes ${range.start}-${range.end}/${size}`)
        }
        res.setHeader('Content-Length',range?range.end-range.start+1:size)
        if(req.method==='HEAD'||!size){res.end();return}
        await pipeline(handle.createReadStream({...range,autoClose:false}),res)
    }finally{
        await handle.close()
    }
}

export function createStudioOnline({origin,dist=fileURLToPath(new URL('../dist/',import.meta.url)),templateDir}={}){
    const root=realpathSync(dist)
    const index=resolve(root,'index.html')
    if(realpathSync(index)!==index||!statSync(index).isFile())throw Error('请先构建 Studio 前端。')
    const host=origin?new URL(origin).host:null
    const rooms=createStudioRooms({origin,inviteOrigin:origin})
    const templates=createCommunityTemplates({directory:templateDir})
    const server=createServer((req,res)=>{
        headers(res)
        const permitted=host?req.headers.host===host:/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/.test(req.headers.host)
        if(!permitted)return fail(res,403)
        templates(req,res,()=>rooms(req,res,()=>serve(root,req,res))).catch(()=>fail(res,404))
    })
    server.once('close',rooms.close)
    // End the event streams before graceful shutdown waits for active requests.
    server.shutdown=()=>{rooms.close();server.close()}
    return server
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
    const port=Number(process.env.FLOWTU_STUDIO_PORT??4174)
    const origin=process.env.FLOWTU_STUDIO_ORIGIN||undefined
    if(!Number.isInteger(port)||port<1||port>65535)throw Error('FLOWTU_STUDIO_PORT 无效。')
    const server=createStudioOnline({origin})
    server.listen(port,'127.0.0.1',()=>{
        console.log(`FlowTU Studio · 127.0.0.1:${port} · ${origin??'仅本机'}`)
    })
    process.once('SIGINT',server.shutdown)
    process.once('SIGTERM',server.shutdown)
}
