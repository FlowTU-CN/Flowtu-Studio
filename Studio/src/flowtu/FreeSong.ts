import {creativeRequest,smartIntent,splitSongBrief} from './smart-music.ts'

// The Create bar may contain just a style or lyrics. Keep editing, transport,
// questions and source-dependent requests on their existing (non-song) routes.
export function freeSongPrompt(raw:string){
    const {text,lyrics}=splitSongBrief(raw.trim())
    if(!text)return !!lyrics
    if(/^(?:你好|您好|帮助|谢谢|好的?|测试|继续|在吗|明白|确定|收到|yes|ok(?:ay)?|no|hello|hey|hi|help|test|thanks?|thank you|hola|olá|こんにちは|안녕(?:하세요)?)[！!。.,，\s]*$/i.test(text))return false
    if(!creativeRequest(text)||smartIntent(text,false))return false
    return !/suno|匹配音色|插入|回到开头|撤回|重做|参考这|选区|扩写|续写|重绘|替换|录音|哼唱|变速|变调|导入|保存|轨道|音轨|效果器|转成|播放头|\b(?:redo|save|import|rewind|record|replace|edit|selection|track \d|extend|inpaint|transcrib\w*|humming)\b/i.test(text)
}
