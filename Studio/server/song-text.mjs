// Only public model output. The signature and the complete audio Part stay opaque.
export function songText(result){
    const parts=result?.candidates?.[0]?.content?.parts??
        (result?.steps??[]).filter(s=>s?.type==='model_output').flatMap(s=>s.content??[])
    const plan=parts.filter(p=>!p?.thought&&typeof p?.text==='string'&&
        (!p.type||p.type==='text'||p.type==='output_text')).map(p=>p.text).join('\n').trim().slice(0,24000)
    if(!plan)return
    // Lyria's Markdown plan separates arrangement notes (>) from sung lines
    // below ## section headings. Leave unfamiliar formats in the original plan.
    const lines=plan.split(/\r?\n/),at=lines.findIndex(s=>/^##\s+/.test(s))
    const verses=at<0?[]:lines.slice(at+1).filter(s=>!/^ *(?:#|>|\x60{3})/.test(s))
    const lyrics=verses.map(line=>line.replace(/^\s*\[\d+:\d+(?:\.\d+)?\]\s*/,'').replace(/<unchanged_lyrics>/ig,'')).join('\n').replace(/\n{3,}/g,'\n\n').trim()
    return {plan,...lyrics?{lyrics}:{}}
}
