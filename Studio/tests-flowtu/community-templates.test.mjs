import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer,request} from 'node:http'
import {once} from 'node:events'
import {mkdtemp,readdir,rm,symlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import JSZip from 'jszip'
import {createCommunityTemplates} from '../server/community-templates.mjs'
import {createStudioOnline} from '../server/studio-online.mjs'

const base='/api/flowtu/templates'
const meta={title:'夜航',description:'试唱\n吉他',bpm:100,key:'Em',seconds:.125,access:'demo',listed:true}
const wav=Buffer.alloc(44+48000)
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16)
wav.writeUInt16LE(3,20);wav.writeUInt16LE(2,22);wav.writeUInt32LE(48000,24);wav.writeUInt32LE(384000,28)
wav.writeUInt16LE(8,32);wav.writeUInt16LE(32,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40)
wav.writeFloatLE(.25,44)
const makeZip=(files,compression='STORE')=>{
    const zip=new JSZip()
    for(const [key,bytes] of Object.entries(files))zip.file(key,bytes,{createFolders:false})
    return zip.generateAsync({type:'nodebuffer',compression,comment:'private metadata'})
}
const form=(fields={},remix,demo=wav)=>{
    const body=new FormData()
    body.set('meta',JSON.stringify({...meta,...fields}))
    body.set('demo',new Blob([demo],{type:'audio/wav'}),'demo.wav')
    if(remix)body.set('remix',new Blob([remix],{type:'application/zip'}),'remix.zip')
    return body
}
async function setup(t,maxBytes){
    const dir=await mkdtemp(join(tmpdir(),'flowtu-community-'))
    t.after(()=>rm(dir,{force:true,recursive:true}))
    const directory=join(dir,'templates')
    await writeFile(join(dir,'index.html'),'Studio')
    await writeFile(join(dir,'community.html'),'Community')
    const listen=async server=>{
        server.listen(0,'127.0.0.1')
        await once(server,'listening')
        t.after(()=>{if(server.shutdown)server.shutdown();else server.close();server.closeAllConnections()})
        return 'http://127.0.0.1:'+server.address().port
    }
    const serve=async()=>{
        const handler=createCommunityTemplates({author:true,directory,maxBytes})
        return listen(createServer((req,res)=>handler(req,res,()=>{res.writeHead(404);res.end()})))
    }
    const local=await serve(),online=await listen(createStudioOnline({dist:dir,templateDir:directory}))
    const headers={Origin:local,'X-Flowtu-Template':'1'}
    const post=(body,extra={})=>fetch(local+base,{method:'POST',headers:{...headers,...extra},body})
    const remove=(id,where=local)=>fetch(where+base+'/'+id,{method:'DELETE',headers:{...headers,Origin:where}})
    const patch=(id,data,where=local,extra={})=>fetch(where+base+'/'+id,{method:'PATCH',
        headers:{...headers,Origin:where,'Content-Type':'application/json',...extra},body:JSON.stringify(data)})
    return {directory,local,online,serve,post,remove,patch,headers}
}

test('Only local authors can publish. Public reads are independent of the editor and revocable',async t=>{
    const {post,local,online,serve,remove,directory}=await setup(t)
    const reply=await post(form({hidden:'private'}))
    assert.equal(reply.status,201)
    const item=await reply.json(),url=base+'/'+item.id
    assert.match(item.id,/^[a-f0-9]{32}$/)
    assert.ok(item.createdAt>0)
    assert.deepEqual(item,{...meta,id:item.id,createdAt:item.createdAt})
    assert.deepEqual(await (await fetch(local+base)).json(),{canPublish:true,items:[item]})
    assert.deepEqual(await (await fetch(online+base)).json(),{canPublish:false,items:[item]})
    assert.equal(await (await fetch(online+'/community.html')).text(),'Community')
    assert.equal((await fetch(online+'/api/flowtu/music/status')).status,404)
    assert.equal((await fetch(online+base,{method:'POST',headers:{Origin:online,'X-Flowtu-Template':'1'},body:form()})).status,403)
    assert.equal((await remove(item.id,online)).status,403)
    const restarted=await serve()
    assert.deepEqual(await (await fetch(restarted+url)).json(),item)
    const demo=online+url+'/demo.wav'
    const part=await fetch(demo,{headers:{Range:'bytes=0-3'}})
    assert.equal(part.status,206)
    assert.equal(part.headers.get('content-range'),'bytes 0-3/'+wav.length)
    assert.equal(await part.text(),'RIFF')
    const head=await fetch(demo,{method:'HEAD'})
    assert.equal(head.headers.get('content-type'),'audio/wav')
    assert.equal(head.headers.get('content-length'),String(wav.length))
    assert.equal((await fetch(demo,{headers:{Range:'bytes=90000-'}})).status,416)
    assert.deepEqual(Buffer.from(await (await fetch(demo)).arrayBuffer()),wav)
    assert.deepEqual((await readdir(join(directory,item.id))).sort(),['demo.wav','meta.json'])
    // Even an unexpected file cannot grant remix permission.
    await writeFile(join(directory,item.id,'remix.zip'),'private')
    for(const name of ['remix.zip','meta.json','demo.wav/extra','%2e%2e%2fsecret'])
        assert.equal((await fetch(online+url+'/'+name)).status,404)
    assert.equal((await remove(item.id)).status,200)
    assert.equal((await fetch(demo)).status,404)
    assert.equal((await fetch(online+url)).status,404)
    assert.equal((await remove(item.id)).status,404)
    assert.deepEqual(await readdir(directory),[])
})

test('Unlisted remix: author history only, direct link serves just the WAV stems, no metadata',async t=>{
    const {post,local,online}=await setup(t)
    const names=['01 - 鼓组.wav','02 - 贝斯.wav']
    const archive=await makeZip({[names[0]]:wav,[names[1]]:wav})
    const response=await post(form({listed:false,access:'remix',onset:.1,meter:[6,8]},archive))
    assert.equal(response.status,201)
    const item=await response.json()
    assert.equal(item.onset,.1)
    assert.deepEqual(item.meter,[6,8])
    for(const server of [local,online])assert.deepEqual((await (await fetch(server+base)).json()).items,[])
    assert.equal((await fetch(online+base+'?mine=1')).status,403)
    assert.deepEqual((await (await fetch(local+base+'?mine=1')).json()).items,[{...item,originalAccess:'remix'}])
    const url=online+base+'/'+item.id
    assert.deepEqual(await (await fetch(url)).json(),item)
    const remix=await fetch(url+'/remix.zip')
    assert.match(remix.headers.get('content-disposition'),/attachment/)
    const zip=await JSZip.loadAsync(await remix.arrayBuffer(),{checkCRC32:true})
    assert.deepEqual(Object.keys(zip.files),names)
    assert.ok(!zip.comment)
    for(const name of names)assert.deepEqual(await zip.file(name).async('nodebuffer'),wav)
})

test('Bad origins, forwarded traffic, missing authorization and oversized bodies fail before writing',async t=>{
    const {local,post,headers}=await setup(t)
    for(const more of [{Origin:'https://invalid.example'},{'Sec-Fetch-Site':'cross-site'},
        {'X-Flowtu-Template':'0'},{'X-Forwarded-For':'127.0.0.1'},{Forwarded:'for=192.0.2.1'}])
        assert.equal((await post(form(),more)).status,403)
    assert.equal((await fetch(local+base,{method:'POST',headers:{'X-Flowtu-Template':'1'},body:form()})).status,403)
    assert.equal((await fetch(local+base+'?mine=1',{headers:{'X-Forwarded-Proto':'https'}})).status,403)
    const status=await new Promise((resolve,reject)=>{
        const req=request(local+base,{method:'POST',headers:{...headers,'Content-Type':'multipart/form-data; boundary=x',
            'Content-Length':600*1024*1024}},res=>{res.resume();resolve(res.statusCode)})
        req.once('error',reject)
        req.end()
    })
    assert.equal(status,413)
    assert.deepEqual((await (await fetch(local+base)).json()).items,[])
})

test('Invalid metadata, permission mismatches, compressed or non-audio ZIP entries are rejected',async t=>{
    const {post,local}=await setup(t)
    const remix={access:'remix'}
    for(const data of [form({bpm:29}),form({bpm:1001}),form({title:' '}),form({listed:'false'}),form({access:'public'}),
        form({seconds:62}),form({seconds:7}),form({},null,Buffer.from('not wav')),form(remix),
        form({onset:-1}),form({onset:1}),form({onset:null}),form({meter:[4,3]}),form({meter:[1.5,8]}),
        form({meter:[33,16]}),form({meter:[1,64]}),form({meter:[4,4,4]}),form({meter:'4/4'}),
        form({},await makeZip({'drum.wav':wav})),form(remix,await makeZip({'a.wav':wav},'DEFLATE')),
        form(remix,await makeZip({'a.wav':'not a wav'})),form(remix,await makeZip({'../audio.wav':wav})),
        form(remix,await makeZip({'project.odb':wav})),form(remix,await makeZip({'a.wav':wav,'secret.txt':'private'})),
        form(remix,await makeZip(Object.fromEntries(Array.from({length:65},(_,i)=>[i+'.wav',wav]))))])
        assert.equal((await post(data)).status,400)
    assert.deepEqual((await (await fetch(local+base)).json()).items,[])
})

test('Concurrent publishers share a hard quota. No partial item or linked file is readable',async t=>{
    const {post,local,online,remove,directory}=await setup(t,wav.length*2+5000)
    const results=await Promise.all([1,2,3].map(i=>post(form({title:'Take '+i}))))
    assert.deepEqual(results.map(r=>r.status).sort(),[201,201,507])
    const items=(await (await fetch(online+base)).json()).items
    assert.equal(items.length,2)
    assert.equal((await readdir(directory)).length,2)
    const key=items[0].id,file=join(directory,key,'demo.wav')
    await rm(file)
    await symlink(join(directory,key,'meta.json'),file)
    assert.equal((await fetch(online+base+'/'+key+'/demo.wav')).status,404)
    const withdrawals=await Promise.all([remove(key),remove(key)])
    assert.deepEqual(withdrawals.map(r=>r.status).sort(),[200,404])
    assert.equal((await post(form())).status,201)
    assert.equal((await (await fetch(local+base)).json()).items.length,2)
})

const sample='18000000-abcd-4800-9800-000000000001'
function projectManifest(extra={}){
    const boxes=Object.fromEntries(['RootBox','TimelineBox','AudioBusBox','AudioUnitBox','UserInterfaceBox']
        .map((name,i)=>['10000000-abcd-4800-9800-00000000000'+i,{name,fields:{}}]))
    return {'template.json':JSON.stringify({format:'flowtu-project-v1',boxes:{...boxes,...extra}})}
}
function projectUpload(bytes,data={}){
    const body=form({access:'project',...data})
    body.set('project',new Blob([bytes],{type:'application/octet-stream'}),'project.flowtu')
    return body
}

test('Project authorization and listing are independent. Revoking access blocks bytes, HEAD and Range immediately',async t=>{
    const {local,online,post,patch,remove,serve,directory}=await setup(t)
    const files={...projectManifest({[sample]:{name:'AudioFileBox',fields:{}}}),['samples/'+sample+'.wav']:wav}
    const result=await post(projectUpload(await makeZip(files)))
    assert.equal(result.status,201)
    const item=await result.json()
    assert.equal(item.access,'project')
    const {id}=item,url=online+base+'/'+id,path=url+'/project.flowtu'
    const project=await fetch(path)
    assert.equal(project.status,200)
    assert.equal(project.headers.get('content-type'),'application/octet-stream')
    assert.match(project.headers.get('content-disposition'),/project\.flowtu/)
    const zip=await JSZip.loadAsync(await project.arrayBuffer(),{checkCRC32:true})
    assert.deepEqual(Object.keys(zip.files),Object.keys(files))
    assert.ok(!zip.comment)
    for(const [name,contents] of Object.entries(files))assert.deepEqual(await zip.file(name).async('nodebuffer'),Buffer.from(contents))
    assert.equal((await fetch(url+'/remix.zip')).status,404)
    assert.equal((await patch(id,{access:'demo'},online)).status,403)
    assert.equal((await patch(id,{access:'demo'},local,{'X-Flowtu-Template':'0'})).status,403)
    assert.equal((await patch(id,{listed:false},local,{'Origin':'https://invalid.example'})).status,403)
    assert.equal((await patch(id,{access:'remix'})).status,400)
    const updates=await Promise.all([patch(id,{listed:false}),patch(id,{access:'demo'})])
    for(const r of updates)assert.equal(r.status,200)
    const current={...item,listed:false,access:'demo'}
    assert.deepEqual(await (await fetch(url)).json(),current)
    assert.deepEqual((await (await fetch(online+base)).json()).items,[])
    const restarted=await serve()
    const mine=await (await fetch(restarted+base+'?mine=1')).json()
    assert.deepEqual(mine.items,[{...current,originalAccess:'project'}])
    for(const options of [{},{method:'HEAD'},{headers:{Range:'bytes=0-20'}}])
        assert.equal((await fetch(path,options)).status,404)
    assert.equal((await fetch(url+'/demo.wav')).status,200)
    const restored=await patch(id,{access:'project',listed:true},restarted)
    assert.deepEqual(await restored.json(),{...item,originalAccess:'project'})
    assert.equal((await fetch(path,{headers:{Range:'bytes=0-20'}})).status,206)
    assert.equal((await patch(id,{access:'demo'})).status,200)
    await rm(join(directory,id,'project.flowtu'))
    assert.equal((await patch(id,{access:'project'})).status,404)
    assert.equal((await (await fetch(url)).json()).access,'demo')
    assert.equal((await remove(id)).status,200)
    assert.equal((await patch(id,{access:'demo'})).status,404)
})

test('Original permissions cannot be manufactured or upgraded by clients. Legacy stems are revocable',async t=>{
    const {post,patch,online,directory}=await setup(t)
    const {id}=await (await post(form({originalAccess:'project'}))).json()
    await writeFile(join(directory,id,'project.flowtu'),'unexpected')
    for(const data of [{access:'project'},{access:'remix'},{listed:1},{originalAccess:'remix'},{title:'new title'},{}])
        assert.equal((await patch(id,data)).status,400)
    assert.equal((await fetch(online+base+'/'+id+'/project.flowtu')).status,404)
    const old=await (await post(form({access:'remix'},await makeZip({'01 - 鼓组.wav':wav})))).json()
    // The original schema stored only access, not originalAccess.
    await writeFile(join(directory,old.id,'meta.json'),JSON.stringify(old))
    const file=online+base+'/'+old.id+'/remix.zip'
    assert.equal((await patch(old.id,{access:'demo'})).status,200)
    assert.equal((await fetch(file)).status,404)
    assert.equal((await patch(old.id,{access:'project'})).status,400)
    assert.equal((await patch(old.id,{access:'remix'})).status,200)
    assert.equal((await fetch(file)).status,200)
})

test('Reject project mismatches, missing samples, private extras, unsafe devices and corrupt archives',async t=>{
    const {local,post}=await setup(t)
    const valid=projectManifest(),bytes=await makeZip(valid)
    const forged=Buffer.from(bytes)
    forged[forged.indexOf('flowtu-project-v1')]^=1
    const mismatched=projectUpload(bytes)
    mismatched.set('remix',new Blob([wav]),'remix.zip')
    const noDemo=projectUpload(bytes)
    noDemo.delete('demo')
    for(const body of [form({access:'project'}),projectUpload(bytes,{access:'demo'}),mismatched,noDemo,
        projectUpload(forged),projectUpload(await makeZip(valid,'DEFLATE')),
        projectUpload(await makeZip({...valid,'lyria/private':'do not publish'})),
        projectUpload(await makeZip({...valid,'samples/../project.odb':'secret'})),
        projectUpload(await makeZip(projectManifest({[sample]:{name:'AudioFileBox',fields:{}}}))),
        projectUpload(await makeZip(projectManifest({[sample]:{name:'ApparatDeviceBox',fields:{}}}))),
        projectUpload(await makeZip({...valid,['samples/'+sample+'.wav']:wav}))])
        assert.equal((await post(body)).status,400)
    assert.deepEqual((await (await fetch(local+base)).json()).items,[])
})
