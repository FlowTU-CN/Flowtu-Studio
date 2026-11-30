import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer as httpServer} from 'node:http'
import {once} from 'node:events'
import {createServer} from 'vite'
import {studioApiProxy} from '../server/studio-dev-proxy.mjs'

test('Vite proxy streams 12MB upload parts and follows audio redirects without forwarding credentials',async()=>{
    const servers=[]
    const listen=async server=>{servers.push(server);server.listen(0,'127.0.0.1');await once(server,'listening');return server.address().port}
    let mediaHeaders, audioHeaders, received=0
    const mediaPort=await listen(httpServer((req,res)=>{mediaHeaders=req.headers;res.setHeader('Content-Type','audio/mpeg');res.end('fixture audio')}))
    const apiPort=await listen(httpServer((req,res)=>{
        if(req.url==='/api/e/me/songs/fixture/audio') {
            audioHeaders=req.headers
            res.writeHead(302,{Location:`http://localhost:${mediaPort}/song.mp3`}).end()
        } else if(req.method==='PUT') {
            req.on('data',chunk=>received+=chunk.length)
            req.on('end',()=>res.writeHead(204).end())
        } else res.writeHead(404).end()
    }))
    let vite
    try {
        vite=await createServer({configFile:false,logLevel:'silent',optimizeDeps:{noDiscovery:true},
            server:{host:'127.0.0.1',port:0,proxy:studioApiProxy(`http://127.0.0.1:${apiPort}`)}})
        await vite.listen()
        const origin=`http://127.0.0.1:${vite.httpServer.address().port}`
        const upload=await fetch(origin+'/api/e/studio/projects/fixture/uploads/session/0',{method:'PUT',body:new Uint8Array(12*1024*1024)})
        assert.equal(upload.status,204)
        assert.equal(received,12*1024*1024)
        const audio=await fetch(origin+'/api/e/me/songs/fixture/audio',{headers:{Authorization:'Bearer fixture-private',Cookie:'fixture=private'}})
        assert.equal(audio.status,200)
        assert.equal(await audio.text(),'fixture audio')
        assert.equal(audio.redirected,false)
        assert.equal(audioHeaders.authorization,'Bearer fixture-private')
        assert.equal(mediaHeaders.authorization,undefined)
        assert.equal(mediaHeaders.cookie,undefined)
    } finally {
        await vite?.close()
        for(const server of servers){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
    }
})
