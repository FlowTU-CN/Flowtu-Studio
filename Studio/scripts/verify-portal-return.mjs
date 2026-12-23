// node scripts/verify-portal-return.mjs http://127.0.0.1:4268/studio-next/
import {createServer,get} from 'node:http'
import {createStudioRooms} from '../server/studio-rooms.mjs'
// Run against a local production preview. No external portal or platform is used.
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('playwright')
const base=new URL(process.argv[2])
assert.equal(base.hostname,'127.0.0.1')
assert.equal(base.pathname,'/studio-next/')
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome',
    args:['--mute-audio','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})

async function checkLayout(page,back,lang){
    const text={zh:'返回主站',en:'Back to FlowTU',ja:'FlowTU に戻る',es:'Volver a FlowTU',pt:'Voltar ao FlowTU',ko:'FlowTU로 돌아가기'}
    await page.getByRole('button',{name:text[lang],exact:true}).waitFor()
    assert.equal(await back.getAttribute('title'),text[lang])
    await page.evaluate(()=>document.fonts.ready)
    const widths=[1920,1821,1820,1661,1641,1600,1521,1520,1461,1440,1391,1341,1301,1280,1241,1181,1170,1169,1100,1061,
        1024,991,990,936,900,846,845,768,651,650,611,610,521,520,476,430,390,375,360,320]
    for(const width of widths){
        await page.setViewportSize({width,height:820})
        const result=await page.locator('.fs-bar').evaluate(bar=>{
            const buttons=['portal','mode','project','start','play','rec','more'].map(
                name=>bar.querySelector('[data-do="'+name+'"]'))
            const boxes=buttons.map(button=>button.getBoundingClientRect())
            return {
                overflow:bar.scrollWidth-bar.clientWidth,
                ordered:boxes.every((b,i)=>b.width>0&&b.left>=0&&b.right<=innerWidth&&
                    (!i||boxes[i-1].right<=b.left+.5)),
                clickable:boxes.every((b,i)=>document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.closest('button')===
                    buttons[i])
            }
        })
        assert.deepEqual(result,{overflow:0,ordered:true,clickable:true},lang+' '+width+'px '+JSON.stringify(result))
    }
    await page.setViewportSize({width:1440,height:880})
    await page.locator('.ft-logo').click()
    await page.locator('.wb-menu [data-workbench-language]').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.wb-project [data-do=project]').click()
    await page.locator('.wb-menu [data-do=save]').waitFor()
}

async function run(scenario,lang='zh'){
    const context=await browser.newContext({viewport:{width:1440,height:880},serviceWorkers:'block'})
    const page=await context.newPage()
    const errors=[],visits=[]
    page.setDefaultTimeout(14000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',async dialog=>{errors.push(dialog.type());await dialog.dismiss()})
    await context.route('**/*',route=>{
        const url=new URL(route.request().url())
        if(url.origin!==base.origin)return route.abort()
        if(url.pathname==='/'){
            visits.push(url.href)
            return route.fulfill({contentType:'text/html',body:'<h1>Local portal</h1>'})
        }
        if(url.pathname.startsWith('/api/'))return route.fulfill({status:401,json:{}})
        return route.continue()
    })
    const back=page.locator('.fs-bar [data-do=portal]')
    const title=page.locator('.fs-name')
    const failed=page.locator('dialog[data-portal=failed]')
    const home=async()=>{
        await page.getByRole('heading',{name:'Local portal'}).waitFor()
        assert.equal(page.url(),base.origin+'/')
        assert.deepEqual(visits,[base.origin+'/'])
        assert.equal(context.pages().length,1)
        assert.equal(await page.evaluate(()=>localStorage.getItem('portal-test-session')),'unchanged')
        assert.deepEqual(errors,[])
    }
    const drafts=()=>page.evaluate(async()=>{
        const read=request=>new Promise((resolve,reject)=>{
            request.onsuccess=()=>resolve(request.result)
            request.onerror=()=>reject(request.error)
        })
        const db=await read(indexedDB.open('flowtu.project-library.v1'))
        const tx=db.transaction(['projects','archives'])
        const [entries,archives]=await Promise.all(['projects','archives'].map(name=>read(tx.objectStore(name).getAll())))
        db.close()
        return entries.filter(item=>item.autosaved).map((item,i)=>[item.name,archives[i].size>0])
    })
    try{
        await page.goto(new URL('create?lang='+lang+'&source=portal-test',base).href)
        await back.waitFor()
        await page.locator('.fs-empty').waitFor()
        await page.evaluate(()=>localStorage.setItem('portal-test-session','unchanged'))
        if(scenario==='layout'){
            await checkLayout(page,back,lang)
            assert.deepEqual(visits,[])
            assert.deepEqual(errors,[])
            return
        }
        if(scenario==='export'){
            // Hold the native file picker promise. No real file is selected.
            await page.evaluate(()=>{
                window.showSaveFilePicker=()=>new Promise(()=>{window.exportStarted=true})
            })
            await page.locator('.wb-project [data-do=project]').click()
            await page.locator('.wb-menu [data-do=export-project]').click()
            await page.waitForFunction(()=>window.exportStarted)
            await back.click()
            const tasks=page.locator('dialog[data-portal=tasks]')
            await tasks.getByText('取消',{exact:true}).click()
            assert.deepEqual(visits,[])
            await back.click()
            await tasks.getByText('继续返回',{exact:true}).click()
            await home()
            return
        }
        if(scenario==='record'){
            const mic=page.locator('.fs-transport [data-do=rec]')
            await mic.click()
            await page.locator('[data-do=rec][data-phase=recording]').waitFor()
            await back.click()
            await page.locator('.fs-toast').filter({hasText:'请先结束录音'}).waitFor()
            assert.equal(await mic.getAttribute('data-phase'),'recording')
            assert.deepEqual(visits,[])
            await mic.click()
            await page.locator('[data-do=rec][data-phase=idle]').waitFor()
            assert.deepEqual(errors,[])
            return
        }
        if(scenario==='clean'){
            await back.focus()
            await page.keyboard.press('Enter')
            await home()
            return
        }
        if(scenario==='save'){
            await title.fill('First draft')
            await title.press('Enter')
            await page.locator('.wb-length[data-autosave=saved]').waitFor()
            await title.fill('Latest edit')
            await back.click()
            await home()
            assert.deepEqual(await drafts(),[['Latest edit',true]])
            return
        }
        if(scenario==='retry'||scenario==='discard'){
            // Abort only test recovery writes, without changing browser quotas.
            await page.evaluate(()=>{
                const put=IDBObjectStore.prototype.put
                window.abortDraft=true
                IDBObjectStore.prototype.put=function(...args){
                    const result=put.apply(this,args)
                    if(this.name==='archives'&&window.abortDraft)this.transaction.abort()
                    return result
                }
            })
            await title.fill('Recover this draft')
            await back.click()
            await failed.waitFor()
            assert.equal(await failed.locator('footer button').count(),3)
            await page.keyboard.press('Escape')
            await failed.waitFor({state:'hidden'})
            assert.equal(await title.inputValue(),'Recover this draft')
            assert.deepEqual(visits,[])
            await back.click()
            await failed.waitFor()
            if(scenario==='retry'){
                await page.evaluate(()=>{window.abortDraft=false})
                await failed.getByText('重试保存').click()
            }else await failed.getByText('放弃修改并返回').click()
            await home()
            assert.deepEqual(await drafts(),scenario==='retry'?[['Recover this draft',true]]:[])
        }
    }catch(error){
        console.error(scenario,lang,page.url(),errors,visits,await page.locator('.fs-toast,dialog[open]').allTextContents())
        throw error
    }finally{await context.close()}
}

// Use a disposable local collaboration service, independent of any platform
// configuration on the preview server. Serve only the built UI from the preview.
async function collaboration(){
    const relay=createStudioRooms()
    const server=createServer((req,res)=>relay(req,res,()=>{
        if(req.url==='/'){
            res.writeHead(200,{'Content-Type':'text/html'}).end('<h1>Local portal</h1>')
            return
        }
        const url=new URL(req.url,base)
        if(req.method!=='GET'||url.origin!==base.origin||!url.pathname.startsWith(base.pathname)){
            res.writeHead(401,{'Content-Type':'application/json'}).end('{}')
            return
        }
        // Worklets load outside Playwright routing, so proxy static files here.
        get(url,source=>{
            res.writeHead(source.statusCode,source.headers)
            source.pipe(res)
        }).on('error',()=>res.writeHead(502).end())
    }))
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const origin='http://127.0.0.1:'+server.address().port
    const contexts=[],errors=[]
    async function open(){
        const context=await browser.newContext({viewport:{width:1440,height:880},serviceWorkers:'block'})
        contexts.push(context)
        const page=await context.newPage()
        page.setDefaultTimeout(15000)
        page.on('pageerror',error=>errors.push(error.message))
        page.on('dialog',async dialog=>{errors.push(dialog.type());await dialog.dismiss()})
        await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
        await page.goto(origin+base.pathname+'create?lang=zh')
        await page.locator('.fs-empty').waitFor()
        await page.locator('.fs-bar [data-do=collaborate]').click()
        return page
    }
    async function exit(page,role){
        const back=page.locator('.fs-bar [data-do=portal]')
        const prompt=page.locator('dialog[data-portal='+role+']')
        await back.click()
        await prompt.waitFor()
        if(role==='member'){
            await page.keyboard.press('Escape')
            await prompt.waitFor({state:'hidden'})
            await back.click()
        }
        await prompt.getByText('取消',{exact:true}).click()
        assert.equal(await page.locator('[data-do=collaborate]').first().getAttribute('data-live'),'true')
        await back.click()
        await prompt.getByText(role==='owner'?'结束协作并返回':'退出协作并返回').click()
        await page.getByRole('heading',{name:'Local portal'}).waitFor()
        assert.equal(page.url(),origin+'/')
    }
    try{
        const host=await open()
        await host.locator('.ft-room [name=display]').fill('Host')
        await host.locator('.ft-room [type=submit]').click()
        await host.locator('.ft-room [data-r=invite]').click()
        const code=host.locator('.ft-room .fr-code input')
        await code.waitFor()
        const invitation=await code.inputValue()
        assert.ok(invitation)
        await host.locator('.ft-room [data-r=close]').click()
        const guest=await open()
        await guest.locator('.ft-room [data-r=join]').click()
        await guest.locator('.ft-room [name=display]').fill('Viewer')
        await guest.locator('.ft-room [name=invite]').fill(invitation)
        await guest.locator('.ft-room [type=submit]').click()
        await guest.locator('.ft-simple[data-readonly] [data-do=collaborate][data-live=true]').waitFor()
        await guest.locator('dialog.ft-room').waitFor({state:'hidden'})
        await exit(guest,'member')
        assert.equal(await guest.evaluate(async()=>(await indexedDB.databases()).some(db=>db.name==='flowtu.project-library.v1')),false)
        await exit(host,'owner')
        assert.deepEqual(errors,[])
        console.log('Passed local collaboration exit for viewer and host')
    }catch(error){
        for(const context of contexts)for(const page of context.pages()){
            console.error('Room state',await page.locator('.ft-room output,.fs-toast,dialog[open] h2').allTextContents(),errors)
        }
        throw error
    }finally{
        for(const context of contexts)await context.close()
        relay.close()
        server.close()
        server.closeAllConnections()
    }
}

try{
    await collaboration()
    for(const lang of ['zh','en','es','ja','ko','pt']){
        await run('layout',lang)
        console.log('Passed layout',lang)
    }
    for(const scenario of ['record','export','clean','save','retry','discard']){
        await run(scenario)
        console.log('Passed',scenario)
    }
}finally{await browser.close()}
