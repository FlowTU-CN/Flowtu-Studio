import type {DawPlan} from './StudioDawTools'

// 只识别语法完整、目标唯一的指令。其他表达留给专业流程或 Agent，绝不截取半句话执行。
const colors:Record<string,string>={红:'#ef4444',橙:'#f97316',黄:'#eab308',绿:'#22c55e',青:'#06b6d4',蓝:'#3b82f6',紫:'#a855f7',粉:'#ec4899',白:'#ffffff',黑:'#000000',灰:'#808080',深蓝:'#1e40af',浅蓝:'#7dd3fc'}
const num='[0-9一二三四五六七八九十两]+'
const target=new RegExp('^(?:把|给|将)?(?:第?('+num+')(?:号|条|个)?(?:音轨|轨道|轨|通道)|(?:轨道|音轨|track)('+num+')|((?:当前|选中|这条)(?:的)?(?:音轨|轨道|轨|通道)))(?:的)?','i')
const forbidden=/不要|别|禁止|不想|不需要|不改|不用|如何|为什么|能否|能不能|可否|可以|怎么|是否|如果|假如|例如|比如|[吗呢?？]|\b(?:not|don't|except)\b/i
export function ordinal(token:string){
    if(/^\d+$/.test(token))return Number(token)
    if(!/^(?:[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])$/.test(token))return 0
    const digit=(s:string)=>'零一二三四五六七八九'.indexOf(s.replace('两','二'))
    const [high,low]=token.split('十')
    return low===undefined?digit(high):(high?digit(high):1)*10+(low?digit(low):0)
}
type Channel={track:number,selected:boolean,volume:number}
type Step=DawPlan['steps'][number]
const prefix=(s:string)=>s.trim().replace(/^(?:麻烦帮我|请帮我|帮我|请|麻烦)\s*/,'').replace(/[。!！]+$/,'').trim()

// 明确的静音、音量、外观和声像修改共用 DAW 工具事务，支持单一撤销。
export function localEdit(raw:string,channels:Channel[]):DawPlan|undefined{
    const text=prefix(raw)
    if(forbidden.test(text)||/[\n\r]/.test(text)||text.length>512)return
    const parts=text.split(/[,，;；、]\s*(?:然后|并且|同时|并(?=改|设|调|将|把|给|涂|染))?|然后|并且|同时|并(?=改|设|调|将|把|给|涂|染)/)
    let track:number|undefined
    const steps:Step[]=[]
    const keys=new Set<string>()
    for(const part of parts){
        const line=part.trim().replace(/^(?:再|然后|并且|并|同时)\s*/,'')
        const block=line.replace(/\s/g,'')
        const found=target.exec(block)
        if(found)track=found[3]?channels.find(c=>c.selected)?.track:ordinal(found[1]||found[2])
        else if(steps.length===0)return
        const body=block.slice(found?.[0].length??0)
        const rename=body.match(/^(?:改名|重命名|命名|改叫)(?:为|成|叫)?(.+)$/)
        const color=body.match(/^(?:颜色|色彩)?(?:改成|改为|设为|设置为|设成|换成|染成|涂成|换为|调成)(#[a-f0-9]{6}|[\u4e00-\u9fa5]{1,3}色)$/i)
        const volume=body.match(/^(?:音量|推子|声音)?(降低|调低|提高|调高|设为|设置为|调至|调到|设到)([+-]?\d+(?:\.\d+)?)(?:db|分贝)$/i)
        const toggle=body.match(/^(取消|解除|关闭|开启|打开)?(静音|独奏)$/)
        const pan=body.match(/^声像(?:改成|设为|调到|调至|设置为)?(居中|偏左|偏右|左|右)(\d{1,3})?%?$/)
        if(!rename&&!color&&!volume&&!toggle&&!pan)return
        if(!track||!Number.isSafeInteger(track)||!channels[track-1])throw Error(found?.[3]?'请先选择一条音轨。':'未找到指定轨道，请核对轨号。')
        let step:Step
        if(rename){
            const name=line.slice(line.search(/改名|重命名|命名|改叫/)).replace(/^(?:改名|重命名|命名|改叫)\s*(?:为|成|叫)?\s*/,'').trim()
            const quoted=name.match(/^(?:“([^”]+)”|「([^」]+)」|"([^"]+)")$/)
            if(!quoted&&(!/^[\p{L}0-9 _.-]{1,64}$/u.test(name)||/再|并|然后|以及|之后|接着|颜色|改成|打开|加上|音量|静音|独奏|调低|降低|删除|复制|改为|不要|改名|混响/.test(name)))return
            const clean=(quoted?.[1]??quoted?.[2]??quoted?.[3]??name).trim()
            if(!clean||clean.length>96||/[\p{Cc}\p{Cf}]/u.test(clean))return
            step={op:'rename',name:clean,track}
        }else if(color){
            const hex=color[1].startsWith('#')?color[1].toLowerCase():colors[color[1].slice(0,-1)]
            if(!hex)return
            step={op:'color',hex,track}
        }else if(volume){
            const n=Number(volume[2]),relative=/低|高/.test(volume[1])
            const value=relative?channels[track-1].volume+(/低/.test(volume[1])?-n:n):n
            if(relative&&n<0||value< -96||value>6)throw Error('音量超出 −96 至 +6 dB 范围，请核对。')
            step={op:'volume',track,value}
        }else if(toggle){
            step={op:toggle[2]==='静音'?'mute':'solo',track,value:!['取消','解除','关闭'].includes(toggle[1])}
        }else{
            if(!pan||pan[1]==='居中'&&pan[2]||pan[1]!=='居中'&&!pan[2]||Number(pan[2])>100)return
            step={op:'panning',track,value:pan[1]==='居中'?0:(pan[1].includes('左')?-1:1)*Number(pan[2])/100}
        }
        const key=track+'/'+step.op
        if(keys.has(key))throw Error('同一轨道的同一参数重复指定，请确认最终值。')
        keys.add(key);steps.push(step)
    }
    return steps.length?{kind:'tools',steps}:undefined
}

// 保留原有具名轨道及全轨控制。先完整匹配，避免将混合命令拆成部分修改。
export const localMixer=(s:string)=>!forbidden.test(s)&&
    /^(?:(?:取消|解除|关闭)(?:全部|所有)(?:轨道)?(?:独奏|静音)|(?:把|将|给)?(?:第?[一二三四五六七八九十两0-9]+(?:号|条)?(?:音轨|轨道|轨)|所有轨道|全部轨道|当前轨道|选中轨道)?(?:取消|解除|关闭)?(?:静音|独奏)(?:第?[一二三四五六七八九十两0-9]+(?:号|条)?(?:音轨|轨道|轨)|全部|全部轨道|所有轨道)?)$/.test(prefix(s).replace(/\s/g,''))
