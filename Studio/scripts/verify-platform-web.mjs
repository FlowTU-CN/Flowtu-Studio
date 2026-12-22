// Run after pnpm build. Both the preview and the fake gateway bind only to
// loopback. Never use the developer's configured gateway, profile or credentials.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createRequire} from 'node:module'
import {readFileSync, readdirSync} from 'node:fs'
import {preview} from 'vite'

const {chromium}=createRequire(import.meta.url)('playwright')
const host='127.0.0.1'
const base='/api/e/me/studio/'
const quotes=base+'quotes'
const errors=[],requests=[],drafts=[]
const audio=readFileSync('public/flowtu-simple/drums.mp3')
const template={id:'b'.repeat(32),title:'Local test',description:'',listed:false,access:'project',originalAccess:'project',seconds:8,bpm:90,key:'C'}
const templateURL=base+'templates/'+template.id
const originOf=server=>'http://'+host+':'+server.address().port
const oldRoute=/\/api\/(?:flowtu\/(?:agent|models|score-vision|music|suno|templates)\b|e\/me\/studio\/(?:music\/(?:generations|separations|progress)|model-credentials\/suno\/verify)\b)/
let quote

function builtEntries(){
    for(const entry of ['index','community','source','overlay-preview']){
        const html=readFileSync('dist/'+entry+'.html','utf8')
        const scripts=[...html.matchAll(/<script[^>]* src="(\/assets\/[^"]+\.js)"/g)]
        assert.ok(scripts.length,'Build missing scripts for '+entry)
        for(const [,path] of scripts){
            assert.ok(readFileSync('dist'+path).length>0)
            console.log(entry,path)
        }
    }
    for(const name of readdirSync('dist/assets').filter(name=>name.endsWith('.js'))){
        const match=readFileSync('dist/assets/'+name,'utf8').match(oldRoute)
        assert.ok(!match,'Legacy API in '+name+' '+match?.[0])
    }
}

async function serve(req,res){
    const route=req.method+' '+req.url
    const session=req.headers.cookie
    const author=session==='session=author'
    const json=(data,status=200)=>{
        res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'})
        res.end(JSON.stringify(data))
    }
    const ok=data=>json({ok:true,data})
    requests.push(route)
    if(!author&&session!=='session=member')return json({error:'expired'},401)
    if(route==='GET '+base+'model-credentials')return json({personal:{gpt:author,deepseek:false,lyria:false,mureka:false,suno:false}})
    // Music must work even when the FlowTU chat model is offline.
    if(route==='GET '+base+'assistant/status')return json({auto:true,gpt:author,deepseek:false,flowtu:false})
    if(route==='GET '+base+'model-credentials/suno/status')return json({configured:false,connected:false,mode:'none'})
    if(route==='GET '+base+'music/status')return json({
        provider:'Lyria',model:'lyria-4',configured:false,capabilities:[],
        mureka:{configured:author,model:'mureka-9.5',capabilities:author?['song-gen']:[]}
    })
    if(route==='GET '+base+'templates')return json({canPublish:author,items:[]})
    if(route==='GET '+base+'templates?mine=1')return author?json({canPublish:true,items:[template]}):json({error:'forbidden'},403)
    if(route==='GET /api/e/me/studio-models')return ok({studioV1:{providers:[{provider:'mureka',enabled:author,kinds:['song-gen']}]}})
    assert.ok(author,'Unexpected member request '+route)
    if(req.method!=='GET')assert.equal(req.headers.origin,originOf(server.httpServer))
    if(req.url===templateURL){
        assert.equal(req.headers['x-flowtu-template'],'1')
        if(req.method==='DELETE')return json({})
        assert.equal(req.method,'PATCH')
    }
    if(req.method==='POST'||req.method==='PATCH'){
        assert.match(req.headers['content-type'],/^application\/json/)
        const chunks=[]
        for await(const chunk of req)chunks.push(chunk)
        const data=JSON.parse(Buffer.concat(chunks))
        if(req.url===templateURL){
            assert.deepEqual(data,{listed:true,access:'demo'})
            return json({...template,...data})
        }
        if(req.url===quotes){
            const {executionId,...fields}=data
            assert.deepEqual(fields,{provider:'mureka',kind:'song-gen',prompt:'爵士钢琴',targetSeconds:180})
            assert.ok(executionId&&!drafts.includes(executionId))
            drafts.push(executionId)
            quote={executionId,quoteId:'order-'+drafts.length,provider:'mureka',kind:'song-gen',
                unitCredits:15,maxCredits:15,status:'quoted',steps:[{kind:'song-gen',step:1,status:'pending'}]}
            return ok(quote)
        }
        assert.equal(quote?.status,'quoted')
        if(req.url===quotes+'/'+quote.quoteId+'/cancel'){
            quote.status='cancelled'
            return ok({})
        }
        if(req.url===quotes+'/'+quote.quoteId+'/confirm'){
            assert.deepEqual(data,{accepted:true,maxCredits:15,step:1})
            quote.status='succeeded'
            Object.assign(quote.steps[0],{status:'succeeded',songKey:'demo'})
            return ok({})
        }
    }
    if(route==='GET '+quotes+'/'+quote?.quoteId)return ok(quote)
    if(route==='GET /api/e/me/songs/demo/audio'){
        assert.equal(quote?.status,'succeeded')
        res.writeHead(200,{'Content-Type':'audio/mpeg','Cache-Control':'no-store'})
        return res.end(audio)
    }
    assert.fail('Unexpected gateway request '+route)
}

const startPreview=()=>preview({
    configFile:'flowtu.vite.config.ts',preview:{host,port:0},logLevel:'error'
})

async function verifyNoGateway(){
    delete process.env.STUDIO_API_ORIGIN
    const server=await startPreview()
    try{
        for(const path of [quotes,'/api/e/me/studio-models','/api/e/me/references','/api/e/me/songs/demo/audio','/api/e/lyria-songs/lyria-demo']){
            const response=await fetch(originOf(server.httpServer)+path,{redirect:'error'})
            assert.equal(response.status,503,path)
            assert.match(response.headers.get('content-type'),/^application\/json/)
            assert.ok((await response.json()).error)
        }
    }finally{await server.close()}
}

async function openSession(browser,site,role){
    const context=await browser.newContext({locale:'zh-CN',serviceWorkers:'block'})
    context.setDefaultTimeout(12000)
    await context.addCookies([{name:'session',value:role,url:site,httpOnly:true}])
    context.on('weberror',e=>errors.push(e.error()))
    await context.route('**/*',route=>{
        const url=new URL(route.request().url())
        if(url.origin!==site)return route.abort()
        if(url.pathname==='/api/flowtu/analysis/status')return route.fulfill({json:{}})
        if(url.pathname.startsWith('/api/')&&!url.pathname.startsWith('/api/e/')){
            errors.push(Error('Unexpected API '+url.pathname))
            return route.abort()
        }
        return route.continue()
    })
    return context
}

async function workbench(context,site,author){
    const page=await context.newPage()
    await page.goto(site+'/create?lang=zh',{waitUntil:'domcontentloaded'})
    await page.locator('.ft-simple').waitFor()
    assert.ok(await page.evaluate(()=>crossOriginIsolated))
    await page.getByRole('button',{name:'模型与账号',exact:true}).first().click()
    const dialog=page.locator('dialog.ft-accounts[open]')
    await dialog.locator('[data-music=mureka]').filter({hasText:author?'已开通':'当前账号未开通'}).waitFor()
    assert.deepEqual(await dialog.locator('input[type=password]').evaluateAll(inputs=>inputs.map(el=>el.id)),['fm-gpt','fm-deepseek'])
    assert.equal(await dialog.locator('label[for=fm-gpt] small').textContent(),author?'个人 Key':'未配置')
    await dialog.locator('header button').first().click()
    return page
}

async function verifyMusic(page){
    const openSong=()=>page.getByRole('button',{name:'原创歌曲',exact:true}).first().click()
    await openSong()
    const panel=page.locator('.ft-gen:visible').first()
    await panel.locator('[data-engine=mureka]').click()
    await panel.locator('.fg-custom textarea').fill('爵士钢琴')
    await panel.locator('[data-g=settings]').click()
    const seconds=panel.locator('.fg-length input')
    await seconds.fill('180')
    await seconds.press('Tab')
    const submit=panel.locator('[data-g=submit]')
    const dialog=page.locator('dialog.ft-music-quote[open]')
    await submit.click()
    await dialog.waitFor()
    assert.match(await dialog.innerText(),/最多 15 积分/)
    assert.equal(await page.evaluate(()=>document.activeElement.textContent),'取消')
    assert.equal(requests.some(r=>r.endsWith('/confirm')),false)
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    await submit.filter({hasNotText:'取消'}).waitFor()
    assert.equal(quote.status,'cancelled')
    await submit.click()
    // Two rapid clicks must never approve a second step or another order.
    await dialog.getByText('确认生成').evaluate(button=>{button.click();button.click()})
    await page.locator('.ft-st-clip').first().waitFor()
    assert.equal(drafts.length,2)
    assert.equal(quote.status,'succeeded')
    await page.reload({waitUntil:'domcontentloaded'})
    await openSong()
    await panel.locator('[data-g=history]').click()
    await panel.getByText('查询原单').click()
    await panel.getByRole('button',{name:'取回结果',exact:true}).click()
    const link=panel.getByText('下载音频',{exact:true})
    await link.waitFor()
    assert.equal(await link.evaluate(async a=>(await (await fetch(a.href)).blob()).size),audio.length)
    assert.deepEqual(requests.filter(r=>r.includes('/quotes')||r.endsWith('/audio')),[
        'POST '+quotes,'POST '+quotes+'/order-1/cancel',
        'POST '+quotes,'POST '+quotes+'/order-2/confirm','GET '+quotes+'/order-2','GET /api/e/me/songs/demo/audio',
        'GET '+quotes+'/order-2','GET /api/e/me/songs/demo/audio'
    ])
}

async function verifyPages(browser,site){
    const author=await openSession(browser,site,'author')
    const member=await openSession(browser,site,'member')
    const page=await workbench(author,site,true)
    const second=await workbench(author,site,true)
    await second.close()
    const ordinary=await workbench(member,site,false)
    await ordinary.goto(site+'/community.html?view=mine&lang=zh')
    await ordinary.getByText('当前账号没有模板发布权限。').waitFor()
    await page.bringToFront()
    await verifyMusic(page)
    await page.goto(site+'/community.html?lang=zh')
    await page.getByText('还没有公开的作品。').waitFor()
    await page.goto(site+'/community.html?view=mine&lang=zh')
    const card=page.locator('.cg-card').filter({hasText:template.title})
    await card.locator('summary').click()
    const choices=card.locator('.cg-manage select')
    await choices.first().selectOption('listed')
    await choices.last().selectOption('demo')
    await card.locator('.cg-use').click()
    await card.getByText('已保存').waitFor()
    page.once('dialog',dialog=>dialog.accept())
    await card.locator('.cg-remove').click()
    await card.waitFor({state:'detached'})
    assert.deepEqual(requests.filter(r=>r.endsWith(templateURL)),['PATCH '+templateURL,'DELETE '+templateURL])
    await author.clearCookies()
    await page.reload()
    await page.getByText('请登录 FlowTU 后重试。').waitFor()
    assert.equal(requests.filter(r=>r.endsWith('/confirm')).length,1)
}

builtEntries()
await verifyNoGateway()
const gateway=createServer((req,res)=>serve(req,res).catch(error=>{
    errors.push(error)
    res.writeHead(500).end()
}))
gateway.listen(0,host)
await once(gateway,'listening')
let server,browser
try{
    process.env.STUDIO_API_ORIGIN=originOf(gateway)
    server=await startPreview()
    browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome',args:['--mute-audio']})
    await verifyPages(browser,originOf(server.httpServer))
    assert.deepEqual(errors,[])
    console.log('Passed: preview routing, account isolation, quote cancellation and confirmation, audio placement, recovery and community access.')
}finally{
    if(errors.length)console.error(errors)
    await browser?.close()
    await server?.close()
    gateway.close()
}
