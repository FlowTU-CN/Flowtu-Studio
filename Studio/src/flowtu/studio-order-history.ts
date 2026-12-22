import {lookupMusicOrder,recentOrders} from './studio-quotes.ts'
import {musicAction} from './studio-quote-dialog.ts'

async function downloadableFiles(response:Response){
    if(!response.ok)throw Error('无法取回音频，请核对原单。')
    const files=new Map<string,Blob>()
    if(response.headers.get('Content-Type')?.startsWith('multipart/form-data')){
        for(const [name,file] of await response.formData()){
            if(!(file instanceof Blob)||file.type!=='audio/wav'||!file.size||!/^[\w -]{1,48}$/.test(name)||files.has(name))
                throw Error('分轨包异常，请核对原单。')
            files.set(name,file)
        }
    }else{
        const file=await response.blob()
        if(file.size)files.set('音频',file)
    }
    if(!files.size)throw Error('音频为空，请核对原单。')
    return files
}

// This tab's orders may outlive a project. Never insert a recovered take
// into the current timeline or resume a paid action automatically.
export function renderMusicOrders(root:HTMLElement){
    const orders=recentOrders()
    root.replaceChildren()
    root.hidden=!orders.length
    if(!orders.length)return
    const select=document.createElement('select')
    select.ariaLabel='本标签页最近的音乐报价'
    orders.forEach(({quoteId,provider,kind},i)=>{
        select.add(new Option((provider==='lyria'?'Lyria':'Mureka')+' · '+musicAction(kind)+' · '+quoteId.slice(-8),String(i)))
    })
    const action=document.createElement('button')
    action.type='button'
    const message=document.createElement('p'),links=document.createElement('div')
    message.role='status'
    root.append(select,action,message,links)
    let current:AbortController|undefined
    const reset=()=>{
        current?.abort()
        for(const link of links.querySelectorAll('a'))URL.revokeObjectURL(link.href)
        links.replaceChildren()
        message.textContent=''
        action.disabled=false
        action.textContent='查询原单'
    }
    select.onchange=reset
    reset()
    action.onclick=async()=>{
        reset()
        const order=orders[select.selectedIndex]
        current=new AbortController()
        const {signal}=current
        const run=async(task:()=>Promise<void>)=>{
            action.disabled=true
            try{await task()}
            catch(error){if(!signal.aborted)message.textContent=error instanceof Error?error.message:'查单失败，请稍后重试。'}
            finally{if(!signal.aborted)action.disabled=false}
        }
        await run(async()=>{
            message.textContent='正在查询原报价…'
            const info=await lookupMusicOrder(order,signal)
            signal.throwIfAborted()
            message.textContent=info.message
            const download=info.download
            if(!download)return
            const button=document.createElement('button')
            button.type='button'
            button.textContent='取回结果'
            links.append(button)
            button.onclick=()=>run(async()=>{
                button.disabled=true
                try{
                    const files=await downloadableFiles(await download())
                    signal.throwIfAborted()
                    button.remove()
                    for(const [name,file] of files){
                        const link=document.createElement('a')
                        link.textContent='下载'+name
                        link.href=URL.createObjectURL(file)
                        link.download=order.quoteId+'-'+name+(file.type==='audio/wav'?'.wav':'.mp3')
                        links.append(link)
                    }
                    message.textContent='请选择要保存的音频。'
                }finally{button.disabled=false}
            })
        })
    }
    return reset
}
