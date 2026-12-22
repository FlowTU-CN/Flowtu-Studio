/** Only capability flags cross the UI boundary. No audio, account IDs, keys or service URLs. */
export type AuditStatus = {
    configured:Partial<Record<string,boolean>>
    reserved?:string[]
    separation?:{configured:boolean,instrumentalOnly:boolean}
}
export const auditStatusEvent='flowtu-model-status'
export const auditLabels={info:'仅说明',extension:'待接服务',model:'未配置',shared:'重复入口',limit:'使用限制'}
export type AuditItem={kind:keyof typeof auditLabels, actions:string[], text:string,tip?:string}
const extensions:Record<string,string>={
    voice:'人声转换',amp:'音箱模拟',mastering:'云端母带',transcription:'转写',
    'voice-training':'声音训练','amp-training':'音箱训练'
}
const providers:Record<string,string>={gpt:'GPT',deepseek:'DeepSeek',flowtu:'自有模型',lyria:'Lyria',mureka:'Mureka',suno:'Suno'}
const names=(ids:string[],labels:Record<string,string>)=>ids.map(id=>labels[id]).join('、')

/** An unavailable status endpoint is not evidence of an unconfigured service. */
export function auditItems(status?:AuditStatus|null):AuditItem[]{
    const items:AuditItem[]=[
        {kind:'info',actions:['community-template'],text:'使用模版会创建独立副本，修改不会同步到原工程。'},
        {kind:'info',actions:['remote'],text:'手机遥控仅提供快捷键说明，尚不能配对设备。'}
    ]
    if(status){
        const {reserved,configured,separation}=status
        if(reserved){
            const pending=Object.keys(extensions).filter(id=>reserved.includes(id))
            if(pending.length)items.push({kind:'extension',actions:pending,
                text:names(pending,extensions)+'已预留接口，目前仅可本机试听。',tip:'接口已预留，目前仅可本机试听。'})
            const jobs=['transcription','voice-training','amp-training'].filter(id=>!reserved.includes(id))
            if(jobs.length)items.push({kind:'limit',actions:jobs,text:names(jobs,extensions)+'仅返回任务编号。',tip:'提交后仅返回任务编号。'})
        }
        const missing=Object.keys(providers).filter(id=>configured[id]===false)
        if(missing.length)items.push({kind:'model',actions:missing,text:names(missing,providers)+'在当前会话中未配置。',tip:'请在模型与账号中查看配置。'})
        if(separation?.configured===false)items.push({kind:'model',actions:['separate'],text:'分轨服务尚未配置。'})
        else if(separation?.instrumentalOnly)items.push({kind:'limit',actions:['separate'],text:'当前分轨服务仅接受纯器乐音频。'})
    }
    items.push(
        {kind:'shared',actions:['library','mix','voice'],text:'左右两侧都能打开素材库和人声转换，顶部和左侧都能打开混音。'},
        {kind:'limit',actions:['guitar','bass','vocals'],text:'添加吉他、贝斯或人声只会创建录音轨，不会加载音色。'}
    )
    return items
}
