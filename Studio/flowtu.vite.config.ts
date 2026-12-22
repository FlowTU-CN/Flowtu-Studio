import {videoBriefPlugin} from './server/video-brief.mjs'
import {defineConfig, type Plugin} from 'vite'
import {resolve, dirname} from 'node:path'
import {readFileSync,writeFileSync,cpSync,mkdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {buildOfflineWorker, realtimeProcessorAlias} from './engine/build-offline-worker.mjs'
import {studioRoomBridgePlugin} from './server/studio-room-bridge.mjs'
import {studioRoomsPlugin} from './server/studio-rooms.mjs'
import {communityTemplatesPlugin} from './server/community-templates.mjs'
import {studioAgentPlugin} from './server/studio-agent.mjs'
import {musicPlugin} from './server/music-provider.mjs'
import {studioModelsPlugin} from './server/studio-models.mjs'
import {studioAnalysisPlugin} from './analysis-local/studio-analysis.mjs'
const require = createRequire(import.meta.url)
const wasmEntry = require.resolve('@opendaw/studio-core-wasm')
const wasmDist = dirname(wasmEntry)
const soundfontEntry = createRequire(wasmEntry).resolve('soundfont2/lib/SoundFont2.js')
mkdirSync('public/wasm-engine', {recursive:true})
cpSync(resolve(wasmDist, 'wasm'), 'public/wasm-engine/wasm', {recursive:true})
cpSync('engine/engine.wasm', 'public/wasm-engine/wasm/engine.wasm')
cpSync('engine/airwindows-LICENSE.txt','public/wasm-engine/airwindows-LICENSE.txt')
buildOfflineWorker(wasmDist, import.meta.dirname)
const uuid = 'flowtu-studio-independent-1.0'
// Opt in only for local dev/preview. Production serves the API at the
// platform gateway, ahead of the static site. Never embed a host or a token.
function platformApi():Plugin {
  const origin = process.env.STUDIO_API_ORIGIN
  const platform = /^\/api\/e\/(?:me\/(?:studio\/|studio-models(?:\?|$)|references(?:\/|\?|$)|songs\/[\w-]+\/audio(?:\?|$))|lyria-songs\/[\w-]+(?:\?|$))/
  if (origin) {
    const target = new URL(origin)
    const local = ['localhost','127.0.0.1','[::1]'].includes(target.hostname)
    if (target.origin !== origin.replace(/\/$/, '') ||
        !(target.protocol === 'https:' || local && target.protocol === 'http:')) {
      throw Error('STUDIO_API_ORIGIN must be a trusted HTTPS origin or a loopback HTTP origin')
    }
    const proxy = {[platform.source]:{target:target.origin, changeOrigin:true, followRedirects:false}}
    return {name:'studio-platform-api', apply:'serve', config:()=>({server:{proxy},preview:{proxy}})}
  }
  // Prevent Vite's SPA fallback from answering API requests with index.html.
  function unavailable(server: {middlewares:import('vite').Connect.Server}) {
    server.middlewares.use((req,res,next) => {
      if (!platform.test(req.url ?? '')) return next()
      res.writeHead(503, {'Content-Type':'application/json','Cache-Control':'no-store'})
      res.end(JSON.stringify({error:'未连接平台服务，请检查同源网关或 STUDIO_API_ORIGIN 配置。'}))
    })
  }
  return {name:'studio-platform-api', apply:'serve', configureServer:unavailable, configurePreviewServer:unavailable}
}
writeFileSync('public/build-info.json', JSON.stringify({date:Date.now(),uuid,env:'development',studioVersion:'0.9'}))
export default defineConfig({
  plugins:[platformApi(), communityTemplatesPlugin(), studioModelsPlugin(), videoBriefPlugin(), studioRoomBridgePlugin(), studioRoomsPlugin(), musicPlugin(), studioAgentPlugin(), studioAnalysisPlugin(), {name:'external-optional-onnx-binary', generateBundle(_options, bundle) {
    for (const name of Object.keys(bundle)) if (/ort-wasm.*\.wasm$/.test(name)) delete bundle[name]
  }}],
  define:{'import.meta.env.BUILD_UUID':JSON.stringify(uuid),'import.meta.env.FLOWTU_STANDALONE':'true'},
  resolve:{alias:[
    realtimeProcessorAlias(wasmDist, import.meta.dirname),
    {find:'@', replacement:resolve(import.meta.dirname,'src')},
    {find:/^soundfont2$/, replacement:resolve(import.meta.dirname,'src/flowtu/soundfont-parser.mjs')},
    {find:'soundfont2-umd', replacement:soundfontEntry}
  ]},
  optimizeDeps:{exclude:['@ffmpeg/ffmpeg','@ffmpeg/util','monaco-editor','onnxruntime-web','@opendaw/studio-icons','@opendaw/studio-markdown','@opendaw/studio-scrollbars']},
  build:{target:'esnext',sourcemap:false,modulePreload:false,rollupOptions:{input:{main:resolve(import.meta.dirname,'index.html'),community:resolve(import.meta.dirname,'community.html'),source:resolve(import.meta.dirname,'source.html'),'overlay-preview':resolve(import.meta.dirname,'overlay-preview.html')}}},
  esbuild:{target:'esnext'},
  server:{host:'127.0.0.1',port:4173,strictPort:true,headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}},
  preview:{host:'127.0.0.1',port:4173,strictPort:true,headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}}
})
