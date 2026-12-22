import {existsSync} from 'node:fs'
import {mkdtemp,open,rm} from 'node:fs/promises'
import {homedir,tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {analysisProgress} from './analysis-progress.mjs'

const root=join(homedir(),'.config','flowtu-workbench','analysis')
const scripts=fileURLToPath(new URL('.',import.meta.url))
const tools=new Map([
    ['/api/chord-analysis',['chord-analysis','analyze.py','ChordFormer']],
    ['/api/beat-calibration',['beat-calibrate','analyze.py','Beat This!']],
    ['/api/dettato',['dettato','transcribe.py','Dettato']]
])
const limit=112*1024*1024
const status='/api/flowtu/analysis/status'
const local=new Set(['127.0.0.1','::1','::ffff:127.0.0.1'])
const required={
    'chord-analysis':['openkeyscan/openkeyscan3.pt','chordformer/flowtu_network.py',
        ...Array.from({length:5},(_,i)=>'chordformer/cache_data/chordformer_head16(1.0,1.0)_s'+i+'.best.sdict')],
    'beat-calibrate':['final0.ckpt'],
    dettato:['dettato','dettato-evidence','dettato-grouper','dettato-drums'].map(name=>'weights/'+name+'/model.safetensors')
}
const ready=([folder,file])=>existsSync(join(scripts,folder,file))&&['venv/bin/python',...required[folder]].every(path=>existsSync(join(root,folder,path)))

// First party localhost only. This middleware and the Python workers stay out of the online bundle.
export function studioAnalysisMiddleware(){
    let active=false
    return async (req,res,next)=>{
        const path=req.url.split('?')[0],entry=tools.get(path)
        if(!entry&&path!==status)return next()
        const {host,origin}=req.headers
        const progress=analysisProgress(req,res)
        const error=(code,message)=>progress.reply(code,{error:message})
        res.setHeader('Cross-Origin-Resource-Policy','same-origin')
        res.setHeader('X-Content-Type-Options','nosniff')
        if(!local.has(req.socket.remoteAddress)||!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)||
            req.headers.forwarded||req.headers['x-forwarded-host']||
            (req.method!=='GET'||origin)&&(origin!=='http://'+host&&origin!=='https://'+host))
            return error(403,'请从本机 Studio 使用分析工具。')
        if(path===status&&req.method==='GET')
            return progress.reply(200,Object.fromEntries([...tools].map(([key,e])=>[key.slice(5),ready(e)])))
        if(req.method!=='POST'||!entry)return error(405,'只接受来自 Studio 的分析请求。')
        if(req.headers['content-type']!=='audio/wav')return error(415,'需要 PCM WAV 音频。')
        if(Number(req.headers['content-length'])>limit)return error(413,'请选择较短的音频。')
        if(active)return error(429,'另一项本机分析正在进行，请稍候。')
        const [folder,file,name]=entry
        if(!ready(entry))return error(503,'当前设备未安装 '+name+' 本机分析器。')
        active=true
        const controller=new AbortController()
        const cancel=()=>{if(!res.writableEnded)controller.abort()}
        res.once('close',cancel)
        let dir
        try{
            dir=await mkdtemp(join(tmpdir(),'ft-studio-'))
            const wav=join(dir,'clip.wav')
            const f=await open(wav,'wx+',0o600)
            let total=0
            try{
                for await(const chunk of req.iterator({destroyOnReturn:false})){
                    if((total+=chunk.length)>limit){req.resume();return error(413,'请选择较短的音频。')}
                    await f.writeFile(chunk)
                }
                const header=Buffer.alloc(44)
                await f.read(header,0,44,0)
                if(total<46||header.toString('ascii',0,4)!=='RIFF'||header.toString('ascii',8,16)!=='WAVEfmt '||
                    header.readUInt32LE(4)!==total-8||header.readUInt32LE(16)!==16||
                    header.toString('ascii',36,40)!=='data'||header.readUInt32LE(40)!==total-44||
                    header.readUInt16LE(20)!==1||header.readUInt16LE(34)!==16||header.readUInt32LE(24)!==44100||
                    ![1,2].includes(header.readUInt16LE(22)))return error(400,'需要 44.1 kHz、16 位 PCM WAV。')
            }finally{await f.close()}
            controller.signal.throwIfAborted()
            progress.stage('starting')
            const python=join(root,folder,'venv/bin/python')
            const {stdout}=await progress.run(python,['-B','-E','-s',join(scripts,folder,file),wav],{
                env:{HOME:homedir(),PATH:'/usr/bin:/bin',TMPDIR:dir,HF_HUB_OFFLINE:'1',TORCH_FORCE_WEIGHTS_ONLY_LOAD:'1',
                    OMP_NUM_THREADS:'4',OPENBLAS_NUM_THREADS:'1',NUMBA_CACHE_DIR:join(root,folder,'numba')},
                cwd:dir,timeout:480000,maxBuffer:32*1024*1024,signal:controller.signal
            })
            progress.reply(200,JSON.parse(stdout))
        }catch(e){
            if(!controller.signal.aborted)error(500,e.killed?'分析超时，请缩短选区。':name+' 本机分析失败，请检查组件或缩短选区。')
        }finally{
            res.off('close',cancel)
            active=false
            if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{})
        }
    }
}

export function studioAnalysisPlugin(){
    const install=server=>{server.middlewares.use(studioAnalysisMiddleware())}
    return {name:'flowtu-local-analysis',configureServer:install,configurePreviewServer:install}
}
