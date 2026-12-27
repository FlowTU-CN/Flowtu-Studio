// 只分流明确的对话和咨询。含糊的创作描述仍交给原 auto，避免丢失 MIDI 或音频草稿。
export function dialogueMode(text:string){
    const s=text.trim()
    if(/^(?:请问一下|请问)?你能帮我做什么[？?。！!]*$/.test(s))return 'chat'
    // 不抢占已有执行请求，尤其是带寒暄或问号的复合指令。
    if(/^(?!怎么|如何|为什么|为啥|请问如何|请问怎么|how |what |why ).*(?:帮我|给我|替我|麻烦|生成|创作|编写|写一|做一|来一|加一|改成|改为|重命名|降低|调高|调低|添加|删除|剪掉|撤销|重做|把.+(?:调|改|静音|独奏|加|关|开)|(?:打开|关掉|播放|暂停|停止|静音|独奏)(?:第|这|那|全部|所有)|\b(?:make|create|write|generate|change|rename|add|remove|undo)\b)/i.test(s))return
    if(/^(?:(?:ola|欧拉)[，,！!。\s]*)?(?:你好[啊呀哇]?|您好|嗨|哈[喽啰]|在吗|早[安啊]|早上好|下午好|晚上好|晚安|谢谢你?|多谢|不客气|再见|hello|hey|hi|thanks?|thank you|hola|こんにちは|안녕하세요)(?:[，,！!。\s]*ola)?[\s！!。.,，？?~～]*$/i.test(s))return 'chat'
    if(/^(?:请问|那|所以|再)?(?:你是谁|你叫什么|你能做什么|你能干什么|你会什么|你有哪些功能|你是哪个模型|介绍一下自己|介绍下自己|who are you|what can you do)/i.test(s))return 'chat'
    // 请求执行的疑问句也留给专业入口，例如“能帮我写一段钢琴吗”。
    if(/(?:帮我|给我|替我|麻烦你|请你|可否|能不能|可不可以|能否|可以|能|想要|需要)(?:先|再|把|给|将|帮我|为我|给我|直接|一起|一下)*\s*(?:加|写|改|调|做|换|编|混|删|拆|分离|生成|创建|播放|制作|处理|提取|识别|校准|导出|转|静音|重绘|续|录)|\b(?:can|could|would) you (?:add|make|create|write|generate|change|edit|set|mute|mix|move|split|play)\b/i.test(s))return
    const question=/^(?:请问|想问|为什么|为啥|怎么|如何|解释|介绍|聊聊|说说|举个例子|举例|详细说|具体说|展开讲|继续说|再讲|再说|你觉得|你认为|你知道|我想了解|我想知道|我想问|我想聊|我叫|我有个问题|我想和你|我很|我有点|我觉得|我最近|我喜欢|我今天|我不太|我不懂|我不明白|我没听懂|我听不懂|我的名字|我想听听|我想学|随便聊|陪我聊|没听懂|明白了|举例说明|再具体|说详细|说人话|还有别的|换个例子|能详细|你呢|今天天气|今天心情|你好吗|你好|您好|谢谢|在吗|早安|晚安|hello\b|hi\b|你还记得|记住|然后呢)|是什么|什么意思|有什么区别|有什么建议|有哪些|适合什么|适合哪|怎么样|怎么用|怎么做|有何|如何|为什么|[吗呢][?？。!！]*$|[？?]$|^(?:why|how|what|where|when|who|explain|tell me|describe|i am|my name is)\b/i.test(s)
    if(!question)return
    if(/这首|这段|这条|这个工程|我的工程|当前|选区|这支曲|这曲|这个项目|我这|我这首歌|这首曲子|这个片段|刚才的歌|\b(?:this|my|current) (?:song|track|project|selection|music|clip)\b/i.test(s))return 'project'
    return 'chat'
}
