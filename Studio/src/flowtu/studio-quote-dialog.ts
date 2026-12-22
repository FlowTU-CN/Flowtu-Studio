import type {QuoteInput} from './studio-quote-input.ts'

const actions:Record<string,string>={
    'song-gen':'原创歌曲', instrumental:'纯音乐', sample:'循环采样', separate:'音频分轨',
    melody:'哼唱成歌', extend:'续写', replace:'局部重绘', edit:'自由编辑', arrange:'重新编曲',
    inspire:'参考创作', stem:'新增独立声部', 'add-part':'添加声部', isolate:'提取声部', remove:'移除声部', swap:'替换乐器'
}
export const musicAction=(kind:string)=>Object.hasOwn(actions,kind)?actions[kind]:kind
export type Price={maxCredits:number,unitCredits:number,steps:{kind:string}[]}
export type AskMusicPermission=(input:QuoteInput,signal:AbortSignal,price?:Price)=>Promise<boolean>

// Use plain text, including for model-supplied instrument names. Escape and
// aborted edits close the dialog without granting permission.
export const askMusicPermission:AskMusicPermission=async(input,signal,price)=>{
    signal.throwIfAborted()
    const provider=input.provider==='lyria'?'Lyria':'Mureka'
    const parts=input.instruments?.join(' / ')||input.instrument
    const name=[provider,musicAction(input.kind),input.instrumental?'纯音乐':parts,
        input.targetSeconds&&input.targetSeconds+' 秒'].filter(Boolean).join(' · ')
    const title=price?'确认音乐报价':'上传参考音频'
    const detail=price?price.steps.map(step=>musicAction(step.kind)).join(' → '):
        '确认你有权将所选音频上传至 FlowTU。确认报价后，平台会将音频交给 '+provider+' 处理。'
    const total=price?price.steps.length+' 步 × '+price.unitCredits+' 积分，最多 '+price.maxCredits+' 积分':''
    const notes=price?[
        input.provider==='lyria'?(input.history==='signed'?'使用账号签名版本。':'使用账号云端历史。'):'',
        input.hifi?'请求 WAV 音频。':'',
        input.provider==='mureka'&&['melody','extend'].includes(input.kind)&&!input.lyrics?'自动写词已包含在本次报价中。':'',
        '确认后按步骤提交。取消只能阻止后续步骤，已提交的任务仍可能计费。'
    ].join(''):input.provider==='lyria'?'请确认所选参考为纯器乐，不含人声。':'上传参考音频不会扣除积分。'
    if(typeof HTMLDialogElement==='undefined'){
        return typeof globalThis.confirm==='function'&&globalThis.confirm([title,name,detail,total,notes].filter(Boolean).join('\n'))
    }
    const dialog=document.createElement('dialog')
    dialog.className='ft-music-quote'
    dialog.ariaLabel=title
    const line=(tag:string,text:string)=>{
        const el=document.createElement(tag)
        el.textContent=text
        dialog.append(el)
    }
    line('small',name)
    line('h2',title)
    line('p',detail)
    if(total)line('strong',total)
    line('p',notes)
    const buttons=document.createElement('footer')
    const cancel=document.createElement('button'), accept=document.createElement('button')
    cancel.type=accept.type='button'
    cancel.textContent='取消'
    accept.textContent=price?'确认生成':'确认上传'
    cancel.autofocus=true
    buttons.append(cancel,accept)
    dialog.append(buttons)
    document.body.append(dialog)
    try{
        const answer=await new Promise<boolean>(resolve=>{
            const abort=()=>dialog.close()
            dialog.onclose=()=>{
                signal.removeEventListener('abort',abort)
                resolve(!signal.aborted&&dialog.returnValue==='accepted')
            }
            cancel.onclick=()=>dialog.close()
            accept.onclick=()=>{accept.disabled=true;dialog.close('accepted')}
            dialog.onkeydown=event=>event.stopPropagation()
            dialog.showModal()
            signal.addEventListener('abort',abort,{once:true})
        })
        signal.throwIfAborted()
        return answer
    }finally{dialog.remove()}
}
