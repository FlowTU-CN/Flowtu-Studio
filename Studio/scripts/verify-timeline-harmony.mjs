// Verify a local /studio-next/ preview with generated audio and a simulated analysis service.
// NODE_PATH=... node scripts/verify-timeline-harmony.mjs http://127.0.0.1:4268/studio-next/
// Append --long to exercise the 5/10 minute limits with full-length synthetic WAVs.
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {chromium}=createRequire(import.meta.url)('playwright')
const base=new URL(process.argv[2])
assert.equal(base.hostname,'127.0.0.1')
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome',args:['--mute-audio']})
const tones={C:[60,64,67],G7:[55,59,62,65],Cmaj7:[60,64,67,71],Am7:[57,60,64,67],Dm7:[62,65,69,72]}
const endpoint='/api/e/me/studio/analysis/'
async function drop(page,names,seconds=names.length*2){
    await page.evaluate(({names,tones,seconds})=>{
        const sr=44100,samples=seconds*sr,bytes=new ArrayBuffer(44+2*samples),v=new DataView(bytes)
        const text=(offset,s)=>new Uint8Array(bytes).set(new TextEncoder().encode(s),offset)
        text(0,'RIFF');v.setUint32(4,bytes.byteLength-8,true);text(8,'WAVEfmt ')
        v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true)
        v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true)
        text(36,'data');v.setUint32(40,2*samples,true)
        const out=new Int16Array(bytes,44)
        names.forEach((name,index)=>{
            const frequencies=tones[name].map(note=>2*Math.PI*440*2**((note-69)/12)/sr)
            for(let i=0;i<sr*2;i++){
                const fade=Math.min(1,i/500,(2*sr-i)/500)
                out[sr*2*index+i]=Math.round(frequencies.reduce((x,f,j)=>x+Math.sin(f*i)*[1.2,1,1,.45][j],0)*6000*fade)
            }
        })
        for(let written=names.length*sr*2;written<samples;written*=2)
            out.copyWithin(written,0,Math.min(written,samples-written))
        const dataTransfer=new DataTransfer()
        dataTransfer.items.add(new File([bytes],names.join('-')+'.wav',{type:'audio/wav'}))
        document.querySelector('.fs-empty').dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
    },{names,tones,seconds})
}
async function run(names,localNames,midi=false,seconds=0){
    const context=await browser.newContext({viewport:{width:1440,height:960},serviceWorkers:'block'})
    const calls=[],errors=[],uploads=[]
    let mode='ok',release,mixResponse
    const result={detector:'Fixture Full',keyDetector:'Fixture Key',tonality:{root:'C',mode:'major'},
        chords:names.map((label,i)=>({label,start:2*i,end:2*i+2}))}
    await context.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url())
        if(url.origin!==base.origin)return route.abort()
        if(url.pathname===endpoint+'status'){
            calls.push(req.method())
            if(mode==='expired')return route.fulfill({status:401,json:{}})
            if(mode==='html')return route.fulfill({contentType:'text/html',body:'<html>Sign in</html>'})
            return route.fulfill({json:{'chord-analysis':mode!=='local'}})
        }
        if(url.pathname===endpoint+'chord-analysis'){
            calls.push(req.method())
            const body=req.postDataBuffer()
            uploads.push([req.headers()['content-type'],body.readUInt32LE(24),body.readUInt16LE(22),body.readUInt16LE(34),body.length])
            const stream=body=>route.fulfill({contentType:'application/x-ndjson',body})
            if(['add-key','add-chords','partial'].includes(mode)){
                const primary=calls.length===2
                if(primary)return route.fulfill({json:mode==='add-chords'?{...result,chords:[],keyDetector:'Lead Key',tonality:{root:'A'}}:{...result,tonality:null}})
                if(mode==='partial')return route.fulfill({status:503,json:{}})
                if(mode==='add-key')await mixResponse
                return route.fulfill({json:{detector:'Mix Full',keyDetector:'Mix Key',tonality:{root:'F'},
                    chords:[{label:'Dm7',start:0,end:2},{label:'F',start:2,end:4}]}})
            }
            if(mode==='cancel'){
                await new Promise(resolve=>{release=resolve})
                // A late result must not change either the project or a newer dialog.
                return route.fulfill({json:{...result,tonality:{root:'B'},chords:[{label:'B',start:0,end:4}]}}).catch(()=>{})
            }
            if(mode==='timeout')return route.fulfill({status:504,json:{error:'Gateway timeout'}})
            if(mode==='cut')return stream('{"type":"stage","stage":"starting"}\n')
            if(mode==='empty')return route.fulfill({json:{chords:[]}})
            if(mode==='bad')return route.fulfill({json:{chords:'oops'}})
            if(mode==='stream')return stream('{"type":"stage","stage":"starting"}\n'+JSON.stringify({type:'result',result}))
            if(mode==='key')return route.fulfill({json:{...result,tonality:{root:'D',mode:'minor'},chords:[]}})
            return route.fulfill({json:result})
        }
        if(url.pathname.startsWith('/api/'))return route.fulfill({status:401,json:{}})
        if(req.method()!=='GET')return route.abort()
        return route.continue()
    })
    const page=await context.newPage()
    page.setDefaultTimeout(seconds?120000:15000)
    page.on('pageerror',e=>errors.push(e.message))
    const dialog=page.locator('.ft-harmony-dialog')
    const trigger=page.locator('.ft-st-guide-label').first()
    const toast=page.locator('.fs-toast')
    const parts=page.locator('.ft-st-guide').first().locator('.ft-st-section')
    const clips=page.locator('.ft-st-clip')
    const menu=label=>page.getByText(label,{exact:true}).filter({visible:true}).last().click()
    const close=()=>dialog.locator('header button').click()
    async function checkTrack(labels,key){
        await parts.first().waitFor()
        const width=await clips.first().evaluate(el=>el.getBoundingClientRect().width)
        const observed=await parts.evaluateAll((els,width)=>{
            const left=els[0].parentElement.getBoundingClientRect().left
            return els.map(el=>{
                const box=el.getBoundingClientRect()
                return {label:el.textContent,start:(box.left-left)/width,end:(box.right-left)/width}
            })
        },width)
        const centers=labels.map((_,i)=>(i+.5)/labels.length)
        assert.deepEqual(centers.map(t=>observed.find(x=>x.start<=t&&x.end>t)?.label),labels)
        if(key)assert.equal(await trigger.locator('.ft-st-key').textContent(),key)
    }
    const message=async pattern=>{
        await toast.filter({hasText:pattern}).waitFor()
        await dialog.waitFor({state:'hidden'})
    }
    const expectCalls=(...expected)=>assert.deepEqual(calls.splice(0),expected)
    const report=async(pattern,scopes=1)=>{
        await trigger.click({button:'right'})
        await menu('查看上次和声分析')
        await dialog.getByText('上次和声分析',{exact:true}).waitFor()
        assert.equal(await dialog.locator('.ft-harmony-scope').count(),scopes)
        const text=await dialog.innerText()
        assert.match(text,pattern)
        assert.match(text,/分析用时 \d+:\d\d/)
        assert.match(text,/时长 00:\d\d\.\d\d/)
        await close()
        expectCalls()
        return text
    }
    try{
        await page.goto(new URL('create?lang=zh',base).href)
        await page.locator('.fs-name').waitFor()
        await page.locator('.fs-empty').waitFor()
        if(seconds){
            await drop(page,names,seconds)
            await clips.first().waitFor()
            await page.locator('.wb-length[data-autosave=saved]').waitFor()
            // Inspect the full renderer output before fetch copies the 100 MiB body.
            // Only metadata crosses the browser boundary. No audio is sent.
            await page.evaluate(({endpoint,seconds})=>{
                const original=window.fetch
                window.longUploads=[]
                window.fetch=async(path,init)=>{
                    if(path!==endpoint+'chord-analysis')return original(path,init)
                    const pcm=new DataView(init.body)
                    window.longUploads.push([init.body.byteLength,pcm.getUint32(24,true),pcm.getUint16(22,true),
                        pcm.getUint16(34,true),pcm.getUint32(40,true)])
                    return Response.json({detector:'Long fixture',tonality:{root:'C'},
                        chords:[{label:'C',start:0,end:seconds/2},{label:'G7',start:seconds/2,end:seconds}]})
                }
            },{endpoint,seconds})
            const started=Date.now()
            mode=seconds<600?'local':'ok'
            await trigger.click({button:'right'})
            await menu('分析全曲和声')
            if(seconds===300){
                await dialog.getByText(/本地基础分析/).click()
                await message(/StudioHarmony/)
                assert.ok(await parts.count()>0)
                expectCalls('GET')
            }else if(seconds===600){
                await message(/Long fixture/)
                await checkTrack(names,'C')
                expectCalls('GET')
            }else{
                await dialog.getByText(seconds>600?/不超过 10 分钟/:/最长支持 5 分钟/).first().waitFor()
                assert.equal(await dialog.getByText(/本地基础分析/).count(),0)
                assert.equal(await parts.count(),0)
                expectCalls(...(seconds>600?[]:['GET']))
                await close()
            }
            const body=seconds*44100*4
            const observed=await page.evaluate(()=>window.longUploads)
            assert.deepEqual(observed,seconds===600?[[44+body,44100,2,16,body]]:[])
            assert.deepEqual(errors,[])
            console.log('Long WAV passed',{seconds,elapsedMs:Date.now()-started,observed})
            return
        }
        if(midi){
            await page.evaluate(()=>{
                const track=[]
                for(const notes of [[60,64,67],[55,59,62,65]]){
                    for(const n of notes)track.push(0,144,n,96)
                    notes.forEach((n,i)=>track.push(...(i===0?[131,0]:[0]),128,n,0))
                }
                track.push(0,255,47,0)
                const bytes=new Uint8Array([77,84,104,100,0,0,0,6,0,0,0,1,0,96,77,84,114,107,0,0,0,track.length,...track])
                const dataTransfer=new DataTransfer()
                dataTransfer.items.add(new File([bytes],'chords.mid',{type:'audio/midi'}))
                document.querySelector('.fs-empty').dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
            })
            await clips.first().waitFor()
            await page.locator('.wb-length[data-autosave=saved]').waitFor()
            await trigger.click()
            await message(/本地 MIDI 分析/)
            expectCalls()
            await report(/0 条音频轨和 1 条 MIDI 轨/)
            assert.deepEqual(await parts.allTextContents(),['C','G'])
            await drop(page,names)
            await clips.nth(1).waitFor()
            await page.locator('.wb-length[data-autosave=saved]').waitFor()
            await trigger.click({button:'right'})
            await menu('分析全曲和声')
            await message(/和弦来自全曲 · Fixture Full/)
            expectCalls('GET','POST')
            await report(/1 条音频轨和 1 条 MIDI 轨/)
            console.log('Mixed full song passed')
            await clips.first().click({button:'right'})
            await menu('分析和声')
            await message(/本地 MIDI 分析/)
            expectCalls()
            console.log('Selected MIDI with neighboring audio stays local')
            assert.deepEqual(errors,[])
            return
        }
        await drop(page,names)
        await clips.first().waitFor()
        await page.locator('.wb-length[data-autosave=saved]').waitFor()
        await trigger.click()
        await message(/Fixture Full/)
        assert.match(await toast.textContent(),/Fixture Key/)
        await checkTrack(names,'C')
        expectCalls('GET','POST')
        assert.deepEqual(uploads[0],['audio/wav',44100,2,16,44+names.length*2*44100*4])
        console.log('Simulated platform labels at segment centers',names)
        assert.ok((await report(/Fixture Key/)).includes(names.join(' → ')))
        if(names.length===2){
            mode='stream'
            // Pause a single NDJSON response after its first model window.
            // Playwright route.fulfill normally delivers the entire body at once.
            await page.evaluate(endpoint=>{
                const original=window.fetch
                window.fetch=async(path,init)=>{
                    const response=await original(path,init)
                    if(path!==endpoint+'chord-analysis')return response
                    window.fetch=original
                    const result=await response.arrayBuffer()
                    const body=new ReadableStream({
                        start(controller){
                            const stage={type:'stage',stage:'chords',completed:1,total:4}
                            controller.enqueue(new TextEncoder().encode(JSON.stringify(stage)+'\n'))
                            window.finishWindows=()=>{
                                controller.enqueue(new Uint8Array(result))
                                controller.close()
                            }
                        }
                    })
                    return new Response(body,{headers:response.headers})
                }
            },endpoint)
            await clips.first().click({button:'right'})
            await menu('分析和声')
            await dialog.locator('progress[value="1"][max="4"]').waitFor()
            assert.match(await dialog.locator('.ft-stages').innerText(),/已处理 1 \/ 4 个模型窗口 · 25%/)
            assert.match(await dialog.locator('.ft-harmony-scope').innerText(),/选区 · 00:00.00 – 00:04.00/)
            await dialog.locator('.ft-harmony-elapsed').filter({hasText:/分析用时 (?!0:00)\d+:\d\d/}).waitFor()
            await page.evaluate(()=>window.finishWindows())
            await message(/和弦未变化/)
            await checkTrack(names,'C')
            expectCalls('GET','POST')
            await trigger.click({button:'right'})
            await menu('分析全曲和声')
            await message(/和弦来自全曲/)
            expectCalls('GET','POST')
            for(const [test,reason] of [['timeout','Gateway timeout'],['bad','格式异常'],['cut','连接中断'],['empty','未检测到稳定'],['expired','重新登录']]){
                mode=test
                await trigger.click()
                await dialog.getByText(reason,{exact:false}).first().waitFor()
                assert.equal(await dialog.locator('.ft-analysis-choices button').count(),0)
                await close()
                await checkTrack(names,'C')
                if(test==='expired')expectCalls('GET')
                else expectCalls('GET','POST')
            }
            mode='html'
            await trigger.click()
            await dialog.getByText('重新检查').waitFor()
            mode='key'
            await dialog.getByText('重新检查').evaluate(b=>{b.click();b.click()})
            await message(/已更新调号 Dm/)
            await checkTrack(names,'Dm')
            expectCalls('GET','GET','POST')
            await page.locator('[data-do=undo]:visible').first().click()
            await page.waitForFunction(()=>document.querySelector('.ft-st-key')?.textContent==='C')
            await checkTrack(names,'C')
            mode='cancel'
            const pending=page.waitForRequest(r=>r.url().endsWith(endpoint+'chord-analysis'))
            await trigger.evaluate(el=>{el.click();el.click()})
            await pending
            assert.equal(await dialog.locator('progress').isVisible(),false)
            assert.doesNotMatch(await dialog.locator('.ft-stages').innerText(),/%/)
            await close()
            mode='local'
            await trigger.click()
            await dialog.getByText('重新检查').waitFor()
            assert.equal(typeof release,'function')
            release()
            await checkTrack(names,'C')
            expectCalls('GET','POST','GET')
            await dialog.getByText('取消',{exact:true}).click()
            await report(/已更新调号 Dm/)
            console.log('Context menu, full song, stream, errors, recheck, key only, undo and cancellation passed')
        }
        mode='local'
        await trigger.click()
        await dialog.getByText(/本地基础分析/).evaluate(b=>{b.click();b.click()})
        await message(/StudioHarmony/)
        expectCalls('GET')
        await checkTrack(localNames)
        await report(/StudioHarmony/)
        console.log('Browser StudioHarmony labels at segment centers',localNames)
        if(names.length===2){
            for(let i=0;i<2;i++){
                await parts.nth(i).dblclick()
                const edit=page.locator('.ft-st-popover input')
                await edit.fill(['Dm7','Fm'][i])
                await edit.press('Enter')
                await parts.nth(i).filter({hasText:['Dm7','Fm'][i]}).waitFor()
            }
            await checkTrack(['Dm7','Fm'])
            mode='ok'
            const full=async()=>{
                await trigger.click({button:'right'})
                await menu('分析全曲和声')
            }
            await full()
            await dialog.getByText(/保留和弦，仅应用调号/).click()
            await message(/保留 2 段手改和弦/)
            await checkTrack(['Dm7','Fm'],'C')
            expectCalls('GET','POST')
            await report(/保留 2 段手改和弦/)
            await full()
            await dialog.getByText('使用分析结果替换此范围').click()
            await message(/已替换 2 段和弦/)
            await checkTrack(names,'C')
            expectCalls('GET','POST')
            await page.locator('[data-do=undo]:visible').first().click()
            await page.waitForFunction(()=>document.querySelector('.ft-st-section')?.textContent==='Dm7')
            await checkTrack(['Dm7','Fm'],'C')
            await page.locator('[data-do=redo]:visible').first().click()
            await page.waitForFunction(()=>document.querySelector('.ft-st-section')?.textContent==='C')
            console.log('Manual chords, key-only update, explicit replacement and undo passed')
            await drop(page,['Am7','Dm7'])
            await clips.nth(1).waitFor()
            await page.locator('.wb-length[data-autosave=saved]').waitFor()
            const single=async()=>{
                await clips.first().click({button:'right'})
                await menu('分析和声')
            }
            mode='add-key'
            mixResponse=new Promise(resolve=>{release=resolve})
            let requests=0
            const supplement=page.waitForRequest(req=>req.url().endsWith(endpoint+'chord-analysis')&&++requests===2)
            await single()
            await supplement
            await dialog.getByText(/正在使用同段合奏补充调号/).waitFor()
            assert.match(await dialog.locator('.ft-harmony-scope').innerText(),/2 条音频轨和 0 条 MIDI 轨/)
            assert.match(await dialog.locator('.ft-harmony-notice').innerText(),/额外上传/)
            assert.equal(typeof release,'function')
            release()
            await message(/调号 F 来自同段合奏/)
            assert.match(await toast.textContent(),/和弦来自选区 · Fixture Full/)
            await checkTrack(names,'F')
            expectCalls('GET','POST','POST')
            await report(/调号 F 来自同段合奏 · Mix Key/,2)
            mode='add-chords'
            await single()
            await message(/和弦来自同段合奏/)
            assert.match(await toast.textContent(),/调号 A 来自选区 · Lead Key/)
            await checkTrack(['Dm7','F'],'A')
            expectCalls('GET','POST','POST')
            mode='partial'
            await single()
            await dialog.getByText('仅应用已识别的和弦').click()
            await message(/原调号已保留/)
            await checkTrack(names,'A')
            expectCalls('GET','POST','POST')
            await report(/同段合奏分析失败，缺少调号/,2)
            mode='ok'
            await single()
            await message(/已更新调号 C/)
            expectCalls('GET','POST')
            console.log('One preflight, both mix directions, failed mix recovery and no redundant mix passed')
        }
        assert.deepEqual(errors,[])
    }catch(e){
        console.log('Failed scenario',mode,calls,errors,await toast.allTextContents(),await dialog.allTextContents())
        throw e
    }finally{release?.();await context.close()}
}
try{
    if(process.argv.includes('--long')){
        for(const seconds of [300,301,600,601])await run(['C','G7'],[],false,seconds)
    }else{
        await run(['C','G7'],[],true)
        await run(['C','G7'],['C','G'])
        await run(['Cmaj7','Am7','Dm7','G7','C'],['C','Am','Dm','G','C'])
    }
}finally{await browser.close()}
