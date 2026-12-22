import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {existsSync,readFileSync,realpathSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const require=createRequire(realpathSync(root+'node_modules/vite/package.json'))
const chromium=(()=>{try{return createRequire(process.execPath)('playwright').chromium}catch{try{return require('playwright').chromium}catch{return null}}})()
const executablePath=[process.env.CHROME_BIN,chromium?.executablePath(),'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>p&&existsSync(p))

test('Community preview confines unlisted items to direct links, plays WAV and gates remix controls',{
    skip:!chromium||!executablePath?'Requires Playwright and Chromium':false,timeout:30000
},async t=>{
    const html=readFileSync(root+'community.html','utf8')
    const assets=require('esbuild').buildSync({
        stdin:{contents:html.match(/<script type="module">([\s\S]+?)<\/script>/)[1],resolveDir:root},
        write:false,bundle:true,outfile:'gallery.js'
    }).outputFiles
    const web=html.replace(/<script type="module">[\s\S]*?<\/script>/,
        '<link rel="stylesheet" href="/gallery.css"><script src="/gallery.js"></script>')
    const browser=await chromium.launch({executablePath})
    t.after(()=>browser.close())
    const page=await browser.newPage({viewport:{width:360,height:740}})
    page.setDefaultTimeout(4000)
    const errors=[], urls=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>window.share=v}}))
    const site='http://127.0.0.1:38172', path='/api/e/me/studio/templates'
    const demo={id:'0'.repeat(32),title:'<img src=x onerror=alert(1)>',description:'<b>Preview</b>',access:'demo',listed:true,seconds:60,bpm:98,key:'Em'}
    const hidden={...demo,id:'b'.repeat(32),access:'remix',title:'Not listed',listed:false}
    const project={...hidden,id:'d'.repeat(32),title:'My song',access:'project',originalAccess:'project'}
    let author=false,expired=false
    const writes=[]
    const audio=Buffer.alloc(16044)
    for(const [offset,text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])audio.write(text,offset)
    for(const [offset,value] of [[4,16036],[16,16],[20,65537],[24,8000],[28,16000],[32,1048578],[40,16000]])audio.writeUInt32LE(value,offset)
    await page.context().addCookies([{name:'session',value:'fixture',url:site,httpOnly:true}])
    const authenticated=[]
    await page.route('**/*',async route=>{
        const {origin,pathname,search}=new URL(route.request().url())
        urls.push(route.request().url())
        if(origin!==site)return route.abort()
        if(pathname==='/community.html')return route.fulfill({contentType:'text/html',body:web})
        if(pathname==='/flowtu-wordmark.png')return route.fulfill({path:root+'public/flowtu-wordmark.png'})
        if(pathname==='/gallery.js'||pathname==='/gallery.css')return route.fulfill({body:assets.find(a=>a.path.endsWith(pathname)).text,
            contentType:pathname.endsWith('.css')?'text/css':'text/javascript'})
        if(pathname.startsWith(path)){
            authenticated.push([pathname,(await route.request().allHeaders()).cookie])
            if(expired)return route.fulfill({status:401,body:'sign in'})
        }
        if(pathname===path&&search==='?mine=1')return route.fulfill(author?{json:{canPublish:true,items:[demo,hidden,project]}}:{status:403})
        if(pathname===path)return route.fulfill({json:{items:[demo,hidden,project,{...demo,id:'../bad'}]}})
        if([demo,hidden,project].some(item=>pathname===path+'/'+item.id+'/demo.wav'))return route.fulfill({contentType:'audio/wav',body:audio})
        const entry=[demo,hidden,project].find(item=>pathname===path+'/'+item.id)
        if(entry&&route.request().method()!=='GET'){
            const req=route.request(),data=req.method()==='PATCH'?req.postDataJSON():{}
            writes.push({method:req.method(),token:req.headers()['x-flowtu-template'],origin:req.headers().origin,data})
            if(author)return route.fulfill({json:Object.assign(entry,data)})
            return route.fulfill({status:403})
        }
        return route.fulfill(entry?{json:entry}:{status:404})
    })
    await page.goto(site+'/community.html')
    await page.waitForSelector('.cg-card')
    assert.equal(await page.locator('.cg-card').count(),1)
    assert.equal(await page.locator('h2').textContent(),demo.title)
    assert.equal(await page.locator('.cg-card img,.cg-card b').count(),0)
    assert.equal(urls.filter(url=>url.endsWith('.wav')).length,0)
    await page.locator('.cg-card').click()
    await page.waitForSelector('audio')
    assert.equal(await page.locator('.cg-use,.cg-download').count(),0)
    await page.locator('audio').evaluate(el=>el.play())
    await page.waitForFunction(()=>document.querySelector('audio')?.currentTime>0)
    for(const lang of ['en','zh','es','pt','ja','ko']){
        await page.goto(site+'/community.html?template='+hidden.id+'&lang='+lang+'&token=omit#private')
        await page.waitForSelector('.cg-use')
        assert.equal(await page.locator('html').getAttribute('lang'),lang)
        assert.equal(await page.locator('.cg-use').getAttribute('href'),'/create?template='+hidden.id+'&lang='+lang)
        assert.match(await page.locator('.cg-use').getAttribute('rel'),/noopener/)
        assert.equal(await page.locator('.cg-download').getAttribute('href'),path+'/'+hidden.id+'/remix.zip')
        assert.equal(await page.locator('.cg-back').getAttribute('href'),'/community.html?lang='+lang)
        await page.locator('.cg-share').click()
        assert.equal(await page.evaluate(()=>window.share),site+'/community.html?template='+hidden.id+'&lang='+lang)
        assert.ok(await page.locator('.ft-community').evaluate(el=>el.scrollWidth<=el.clientWidth))
    }
    await page.goto(site+'/community.html?template=../other')
    await page.waitForSelector('.cg-notice')
    assert.equal(await page.locator('audio').count(),0)
    await page.goto(site+'/community.html?template='+'f'.repeat(32))
    await page.getByText('此作品不存在或已取消分享。').waitFor()
    assert.equal(await page.locator('audio,.cg-actions').count(),0)
    await page.goto(site+'/community.html?view=mine')
    await page.getByText('当前账号没有模板发布权限。').waitFor()
    assert.equal(await page.locator('.cg-card').count(),0)
    author=true
    await page.reload()
    await page.waitForSelector('.cg-manage')
    assert.equal(await page.locator('.cg-card').count(),3)
    const card=page.locator('.cg-card').filter({hasText:project.title})
    await card.locator('summary').click()
    const controls=card.locator('select')
    await controls.first().selectOption('listed')
    await controls.last().selectOption('demo')
    await card.locator('.cg-use').click()
    await card.getByText('已保存').waitFor()
    assert.deepEqual(writes[0],{method:'PATCH',token:'1',origin:site,data:{access:'demo',listed:true}})
    await page.reload()
    await card.locator('summary').click()
    await controls.last().selectOption('project')
    assert.ok(await card.locator('.cg-warning').isVisible())
    await card.locator('.cg-use').click()
    await card.getByText('已保存').waitFor()
    assert.equal(writes[1].data.access,'project')
    await card.locator('.cg-preview').click()
    await page.waitForSelector('audio')
    assert.equal(await page.locator('.cg-download').getAttribute('href'),path+'/'+project.id+'/project.flowtu')
    assert.equal(await page.locator('.cg-use').getAttribute('href'),'/create?template='+project.id+'&lang=zh')
    await page.locator('.cg-share').click()
    assert.equal(await page.evaluate(()=>window.share),site+'/community.html?template='+project.id+'&lang=zh')
    await page.locator('.cg-nav a').first().click()
    await card.locator('summary').click()
    page.once('dialog',dialog=>dialog.accept())
    await card.locator('.cg-remove').click()
    await card.waitFor({state:'detached'})
    assert.equal(writes.at(-1).method,'DELETE')
    assert.ok(!urls.some(url=>!url.startsWith(site+'/')||new URL(url).pathname.endsWith('/other')))
    assert.ok(authenticated.some(([url])=>url===path))
    assert.ok(authenticated.some(([url])=>url.endsWith('/demo.wav')))
    assert.ok(authenticated.every(([,cookie])=>cookie==='session=fixture'))
    expired=true
    await page.goto(site+'/community.html')
    await page.getByText('请登录 FlowTU 后重试。').waitFor()
    assert.equal(await page.locator('.cg-card').count(),0)
    assert.deepEqual(errors,[])
})

test('The publisher keeps the selected preview separate from the uncut project and lists the author’s assets',{
    skip:!chromium||!executablePath?'Requires Playwright and Chromium':false,timeout:30000
},async t=>{
    const mocks={
        '@opendaw/studio-adapters':'export const MetaData={read:()=>"Em"}',
        '@opendaw/lib-dsp':'export const PPQN={Bar:4000}',
        './StudioConductor':'export const keyName=k=>k,pickupInfo=()=>({first:0}),songKeyId="key",tempoAt=()=>96',
        './studio-language':'export const studioLanguage=()=>"zh-CN",watchStudioLanguage=()=>()=>{}',
        './work-area':'export const projectExtent=()=>({end:180000})',
        './work-area-render':`
            export const areaFrames=(p,a)=>({from:a.start*48,to:a.end*48}),exportTracks=()=>[{}]
            export async function exportArea(snapshot,range,mode){
                window.rendered={snapshot,range,mode}
                return new Blob(['demo'],{type:'audio/wav'})
            }`,
        './TemplateProject':`
            export const templateLimit=512*1024*1024
            export async function exportTemplateProject(service,snapshot){
                if(snapshot!==window.rendered.snapshot||service.project===snapshot)throw Error()
                window.packed++
                return new Blob([String(snapshot.duration)])
            }`
    }
    const {outputFiles}=await require('esbuild').build({
        stdin:{contents:'import * as panel from "./CommunityTemplatePanel";window.panel=panel',resolveDir:root+'src/flowtu'},
        write:false,bundle:true,outfile:'panel.js',plugins:[{name:'fixture',setup(build){
            build.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined)
            build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path]}))
        }}]
    })
    const browser=await chromium.launch({executablePath})
    t.after(()=>browser.close())
    const page=await browser.newPage()
    page.setDefaultTimeout(3500)
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id=panel></div><div id=library></div>'}))
    await page.goto('http://127.0.0.1:38172/')
    await page.addScriptTag({content:outputFiles.find(file=>file.path.endsWith('.js')).text})
    await page.evaluate(()=>{
        const project={tempoMap:{secondsToPPQN:v=>v*1000,ppqnToSeconds:v=>v/1000,intervalToSeconds:(a,b)=>(b-a)/1000},
            copy:()=>({tempoMap:project.tempoMap,timelineBoxAdapter:{signatureTrack:{signatureAt:()=>[4,4],floorToBar:v=>v}},
                duration:180,terminate(){}})}
        const items=[]
        window.posted=[]
        window.packed=0
        window.fetch=async(path,options)=>{
            if(options.credentials!=='same-origin'||options.headers.get('X-Flowtu-Template')!=='1')throw Error('session')
            if(path==='/api/e/me/studio/templates?mine=1')return Response.json({canPublish:true,items})
            if(path!=='/api/e/me/studio/templates'||options.method!=='POST'||options.headers.has('content-type'))throw Error()
            const form=options.body,entry={...JSON.parse(form.get('meta')),id:String(items.length).repeat(32)}
            window.posted.push({access:entry.access,seconds:entry.seconds,fields:[...form.keys()],archive:await form.get('project')?.text()})
            items.push(entry)
            return Response.json(entry,{status:201})
        }
        window.publisher=window.panel.mountTemplatePanel(document.getElementById('panel'),{project,profile:{meta:{name:'Untitled'}}},
            ()=>({start:12,end:22}),()=>true)
    })
    assert.deepEqual(await page.locator('[name=access] option').evaluateAll(opts=>opts.map(o=>o.value)),['demo','project'])
    await page.locator('.fp-render').click()
    await page.locator('.fp-publish').click()
    assert.equal(await page.evaluate(()=>window.packed),0)
    await page.selectOption('[name=access]','project')
    assert.match(await page.locator('.fp-warning').textContent(),/剪裁前/)
    await page.locator('.fp-render').click()
    await page.locator('.fp-publish').click()
    await page.waitForFunction(()=>window.posted.length===2)
    assert.deepEqual(await page.evaluate(()=>window.rendered.range),{start:12000,end:22000})
    assert.equal(await page.evaluate(()=>window.rendered.mode),'mix')
    assert.deepEqual(await page.evaluate(()=>window.posted),[
        {access:'demo',seconds:10,fields:['meta','demo'],archive:undefined},
        {access:'project',seconds:10,fields:['meta','demo','project'],archive:'180'}
    ])
    await page.evaluate(()=>{window.dispose=window.panel.mountMyTemplates(document.getElementById('library'))})
    await page.waitForSelector('.ft-my-templates')
    assert.equal(await page.locator('.ft-my-templates [href*="view=mine"]').count(),1)
    assert.equal(await page.locator('.ft-my-templates [href^="/community.html?template="]').count(),2)
    assert.equal(await page.locator('.ft-my-templates [href^="/create?template="]').count(),1)
    await page.evaluate(()=>{window.dispose();window.publisher.dispose()})
    assert.equal(await page.locator('.ft-my-templates,.ft-publish').count(),0)
})
