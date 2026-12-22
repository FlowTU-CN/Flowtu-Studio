# Studio 对话模型接入

可直接在本机 Studio 的「模型与账号」面板保存个人密钥。使用同源 POST /api/flowtu/models，字段为 provider 和 key。空串表示删除当前个人密钥。GET 只返回 personal 布尔标志。密钥不会进入工程、前端构建、对话历史或外发协作包。仅本机会话有效。团队默认值可通过启动服务的环境变量提供。

| 模型 | 变量 | 用途 |
| --- | --- | --- |
| GPT | `FLOWTU_GPT_KEY` | 仅供服务端调用 OpenAI Responses API |
| DeepSeek | `FLOWTU_DEEPSEEK_KEY` | [JSON Output](https://api-docs.deepseek.com/guides/json_mode/) 校验音乐方案 |
| DeepSeek 模型 | `FLOWTU_DEEPSEEK_MODEL` | 默认 deepseek-flash |
| GPT | `FLOWTU_GPT_MODEL` | 可选，默认 `gpt-5.4-mini` |
| 自有服务 | `FLOWTU_AGENT_URL` | 接收 POST 的完整地址，默认使用下文的音乐方案协议 |
| 自有服务 | `FLOWTU_AGENT_TOKEN` | 可选，仅发给自有服务的 Bearer 令牌 |
| 自有服务 | `FLOWTU_AGENT_MODEL` | 可选，填写后改用兼容 Chat Completions 的结构化输出协议 |

自有服务可以部署在 HTTPS 地址或本机回环 HTTP 地址。地址里不能包含账号密码、查询串或片段标识。请求不跟随重定向。自有服务若直接提供音乐方案，留空 `FLOWTU_AGENT_MODEL`。若提供兼容的模型服务器，则填写模型名并把 URL 指向完整的接口路径，例如 `http://127.0.0.1:8000/v1/chat/completions`。该服务需要支持 `response_format.type=json_schema`，返回满足 schema 的 `{"plan": …}` 文本。

GPT 适配器默认采用 [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini)，设定 `store=false`。两个结构化输出适配器的请求格式可参阅 [OpenAI 的 Structured Outputs 文档](https://developers.openai.com/api/docs/guides/structured-outputs)。收费和数据保留规则由所选服务决定。服务端不代替用户重试，请先核对用量再重发超时请求。

## 临时试用 GPT

Mac 上双击「临时试用 GPT.command」，终端会隐藏输入。直接回车取消。输入自己获授权的 OpenAI API Key 后，脚本把它作为本次本机服务的进程环境变量传入，脚本不写入工程、浏览器或磁盘配置。按 Control + C 结束。这里需要独立的 API 凭证，不能借用 ChatGPT 会话。模型请求可能产生费用。

临时试用使用端口 4190。点右下角的 OLA，再点当前对话模型（初始为「本机」）选择 GPT。要配置或验证密钥，点同一面板的「模型与账号」。它与默认的 4189 端口各自保存本地工程。若要在同一个工程中试用，请先从原工作台导出工程副本，再在试用窗口导入。密钥存在仅表示已配置，仍需模型有访问权限和可用额度。

本机的常用轨道指令与原轨简化可直接执行。远端规划按所选范围得到曲速、调号、拍号、和弦拍点、声部类别和一段旋律的 MIDI 音高与时值，包含在 prompt 内。本机只接收对话、合法的 MIDI 音符或待确认的音乐描述。局部重绘自动关联同轨前后句或有效的 Lyria 签名音频。其他声部在本机分析，提供和弦走向、音高和节奏特征。60 秒以内的分析窗口最多 16 轨，其中最多 12 条音频轨。更长的窗口最多 8 轨，其中最多 6 条音频轨。已选好底栏功能时，点「创建」或按回车会直接提交，提交前请核对服务名称、音源和计费提示。

## 本机接口

POST /api/flowtu/models/verify 接受 provider 字段 gpt、deepseek 或 lyria。它只用当前会话密钥读取固定供应商的模型元数据，不发起推理。Suno 账号或平台密钥用 POST /api/flowtu/suno/verify。验证通过不代表生成、下载权限或额度足够。

`GET /api/flowtu/agent/status` 返回 `{"gpt":false,"deepseek":false,"flowtu":false}` 这样的配置状态。该检查不发起外部请求，无法判断密钥是否有效、服务是否在线或余额是否充足。

`POST /api/flowtu/agent` 接收本机同源的 JSON。最小请求包含 `provider` 和 `prompt`。以下请求用当前拍号与调性写一小节贝斯。

```json
{
  "provider": "flowtu",
  "mode": "midi",
  "prompt": "用两个疏密不同的动机写一小节贝斯。",
  "context": {"bpm": 96, "meter": "4/4", "key": "F♯m", "instrument": "Bass", "bars": 1, "duration": 2.5},
  "history": []
}
```

- `provider` 必须为 `gpt`、`deepseek` 或 `flowtu`。对话模型只能看到提示词、所选模式、已列出的音乐参数和提交的历史文字。工程路径、整轨、音频片段和其他令牌均不作为附件发送。请避免在对话中填写敏感内容。
- `mode` 省略时为 `auto`，允许模型给出聊天、MIDI 或 Lyria 方案。也可以指定 `chat`、`midi`、`lyria`、`mix` 或 `tools`，服务端会拒绝与指定模式不符的结果。
- `context` 中的 `duration` 以秒计，`meter` 默认为 4/4。每条消息最多 4000 字符，`history` 最多 12 条，记录格式为 `{"role":"user","content":"上一次的请求"}`，角色可选 `user`、`assistant`。整个请求上限 64 KiB。
- 自有服务的音乐方案协议收到上例中除 `provider` 之外的四个字段，直接返回下列任一 JSON 对象。省略的 `context` 和 `history` 将分别变成空对象和空数组。

## 基础方案

聊天回复使用纯文本。

```json
{"kind":"chat","message":"第一拍落在根音，第二拍前留一点空隙。"}
```

可编辑的 MIDI 方案包含音色、小节数和音符列表。

```json
{
  "kind":"midi",
  "message":"第一拍留长音，后半小节用切分回应。",
  "tone":"bass",
  "bars":1,
  "notes":[
    {"beat":0,"length":1.5,"pitch":42,"velocity":0.82},
    {"beat":2.5,"length":0.25,"pitch":49,"velocity":0.58},
    {"beat":3,"length":0.75,"pitch":42,"velocity":0.74}
  ]
}
```

`tone` 可选 keys、bass、pad、pluck、lead、bell。每次 1 至 32 小节、1 至 1024 个音符。起点 `beat` 从片段头的 0 开始，起点与时长 `length` 均以四分音符为单位。音符不能超过对应拍号的小节总时长。音高 `pitch` 是 0 至 127 的整数。力度 `velocity` 大于 0 且不超过 1。

音频方案沿用内部标识 lyria。该标识仅表示音乐制作提示。「自动」模式下，助手把 Lyria 方案填入底栏，可先修改描述、声部或生成设置，再点击「创建」。Suno 沿用独立的确认窗口。局部重绘、扩写等音源编辑使用 Lyria，音频分轨根据来源选择服务。对话和音频分别计费。

```json
{"kind":"lyria","message":"用短促的低音和休止构成节奏。","prompt":"Muted bass guitar, light syncopation, F sharp minor, 96 BPM."}
```

## 失败与测试

失败时返回非 2xx 和 `{"error":"…"}`。常见状态包括 409（上一条请求处理中）、422（拒绝或未完成）、429（限流）、502（响应不符合协议或上游失败）、503（未配置）和 504（超过 90 秒）。在工程根目录执行 `node --test tests-flowtu/studio-agent.test.mjs tests-flowtu/studio-creation.test.mjs`。测试只访问本机 HTTP，并模拟上游模型返回内容。

## 工程工具协议

在 OLA 选择 GPT、DeepSeek 或已接入的自有模型。明确的轨道操作进入 `tools`，单独写音符进入 `midi`。旧版 `mix` 仍支持预览并确认。要求 GPT 听音并制作时沿用制作与复听流程。工具协议只需要工作台的编辑权限。

例如「写两小节钢琴 MIDI，新轨取名夜色，音量设为 -12 dB，挂轻微混响」。模型可同时返回创作与通道操作。下例缩短为一小节、两个音符。

```json
{
  "kind": "tools",
  "message": "钢琴动机，轻混响",
  "steps": [
    {"op":"midi","tone":"keys","bars":1,"notes":[
      {"beat":0,"length":1.5,"pitch":64,"velocity":0.78},
      {"beat":2,"length":1.75,"pitch":67,"velocity":0.64}
    ]},
    {"op":"rename","track":-1,"name":"夜色"},
    {"op":"volume","track":-1,"value":-12},
    {"op":"reverb","track":-1,"wet":-18,"decay":0.25}
  ]
}
```

- 服务端按 server/studio-agent.mjs 中的严格结构验证。GPT 及兼容协议使用 `{"plan": ...}` 外层。自定义方案地址直接返回内层对象。问题、含糊指令和不支持的操作应返回 chat。
- 最多 128 步。1 至 128 对应 context.channels 里的通道，0 代表主输出，只接受音量和效果器。−1 代表同一方案唯一的新 MIDI 乐器。一个通道上的同一操作只允许出现一次，针对不同参数的 control、controlRamp 和 ramp 可以并用。若 context.destination 存在，同批通道操作只写入这个目标。单独创作新乐器时，已有的同类乐器只作参考。context.inventory 提供当前推子、助手插入的效果器参数，以及用户在指令里已写出的匹配轨名。
- 通道操作包括 rename、color、volume、panning、mute、solo。音量为绝对 dB，声像从 −1 到 1。支持 eq、compressor、reverb、delay、maximizer。整套效果器操作用于新建设备或更新助手自己添加的设备。手工插入的设备可以通过下方的单参数指令调整。
- 当前选区决定 MIDI 起止，未选区时第一完整小节从弱起之后开始。已有轨道的音量、声像及设备参数默认按照时间选区写入。取消时间选区后可调整全轨。执行前重新验证工程、选区、编辑和录音状态。工程发生变化或通道冻结会中止。落轨后从真实通道读出回执，一次撤销整组变更。

只有本机预览服务读取个人目录下的 gpt.key。输入个人密钥的会话优先，其次是 FLOWTU_GPT_KEY 和本机配置文件。匿名服务不读取宿主机的配置。通过密钥验证只证明能读取模型，实际生成还取决于项目计费余额和调用权限。

本机可以将 `~/.config/flowtu-workbench/ola-default` 设为 `gpt`。本机提供 GPT 且没有手动选择过模型时，OLA 会默认选择 GPT。手动切换对话模型后以该浏览器的选择为准。此文件仅保存模型名称。

### 原生参数与局部自动化

在 OLA 选择已配置的对话模型，使用「自动」模式。以下指令由工作台生成本次请求的参数表和时间范围。模型只返回目标参数和绝对值，工作台在提交前再次检查当前工程。

- 效果链为空时，输入「给吉他整轨挂一个原生压缩器，阈值设为 −20 dB，压缩比 3∶1」。此时模型使用 compressor 创建压缩器，无需事先提供参数引用。eq、reverb、delay、maximizer 同样可以创建对应效果器。
- 选中一条音轨并取消时间选区，输入「只改第二台压缩器，阈值设为 −30 dB，压缩比 4∶1」。同名设备按效果链顺序编号，从 1 开始。只有一台时可以省略序号。
- 划选时间后，输入「只在选区把音量从 −12 dB 渐强到 −6 dB，声像从左 25% 移到右 25%」。无时间选区时可以指定「第 9 到第 12 小节」或「前两小节」，包含末小节，遵循弱起和变拍。只有时长且缺少起点时请先划选。
- 选中带有 Vaporisateur 的轨道，输入「把滤波器截止频率设为 1500 Hz」。有时间选区时只改这一段。已有曲线、调制、共享事件或冻结状态可能阻止写入。可以修订由此工具创建、范围完全一致且未另外改动的单段曲线。

`context.controls` 按轨道和设备列出 `track`、`device`、`instance`、`instances` 和 `params`。每个参数附带本次请求的短引用 `ref`、名称路径 `path`、当前值 `value`、上下限 `min` 和 `max`、类型 `kind`，还可附带单位 `unit` 和离散选项 `choices`。开关用 0 或 1，`fraction` 的 25% 写作 0.25，负无穷电平用 null 表示当前值。参数表优先包含指定轨和选中轨，受请求容量限制。宿主只开放已绑定的原生乐器、音频效果器和 MIDI 效果器的直接参数。脚本和 WCLAP 不参与这一遍历。

例如本次请求中的第二台压缩器阈值、压缩比分别对应 `p18` 和 `p19` 时，模型可以返回以下方案。每次请求都必须使用当次参数表中的引用。

```json
{
  "kind":"tools",
  "message":"调整第二台压缩器",
  "steps":[
    {"op":"control","track":1,"ref":"p18","value":-30},
    {"op":"control","track":1,"ref":"p19","value":4}
  ]
}
```

`context.range` 由本机解析为 `{source,start,end}`，来源为 selection 或 bars。时间为工程 PPQN，包含起点，不含终点。此时 control 写入区间固定值，controlRamp 写入连续参数的渐变，ramp 用于音量或声像。选区以外恢复原底值，通道推子保持不变。渐变采用引擎原生归一化插值。结束前一 tick 到达目标值，结束时恢复。已指定时间范围时，工作台拒绝将静音、独奏、挂载效果器等全轨操作应用到已有轨道。

```json
{
  "kind":"tools",
  "message":"写入音量和压缩器阈值曲线",
  "steps":[
    {"op":"ramp","track":1,"field":"volume","from":-12,"to":-6},
    {"op":"controlRamp","track":1,"ref":"p18","from":-18,"to":-24}
  ]
}
```

运行 `node --test tests-flowtu/studio-agent.test.mjs tests-flowtu/studio-controls.test.mjs` 可离线验证模型协议、参数读回、撤销及合成测试音的选区内外电平。模型响应由测试提供，不会发起计费请求。

### Airwindows 效果器

在 OLA 选择 GPT、DeepSeek 或自有模型，使用「自动」模式。例如「在选中轨道上挂 DeBess，Intense 设为 35%，Mix 设为 80%」，再说「打开这条轨 DeBess 的差值监听」。可以直接调整手动添加的三款效果器。已有多台同款时请给出同款序号，例如「旁通主输出第二个 ToTape6」或「把主输出 ToTape6 #2 的 Flutter 改成 8%」。

`context.inventory[].air` 按效果链顺序提供这些设备的 `op`、同款序号 `instance`、启用状态 `enabled` 和参数表 `params`。模型返回的 `params` 是只含改动项的数组。所有值均为绝对值，增减时按当前参数换算。

| 工具 | 专用参数 | 通用参数 |
| --- | --- | --- |
| `debess` | `intense`、`sharp`、`depth`、`filter`、`sense` | `input`、`output`、`mix` |
| `totape6` | `soften`、`headBump`、`flutter` | `input`、`output`、`mix` |
| `cliponly2` | 无 | `input`、`output`、`mix` |

- `input` 和 `output` 为 −12 至 +12 dB。`sense` 取 0 正常输出或 1 监听被去除的齿音。其余均为 0 到 100 的百分数。
- `instance: 0` 复用唯一一台同款设备，缺失则插入。正整数从 1 开始，仅操作指定的已有实例。`-1` 用于明确要求再插一台的情况。若同款有多台，用户须明确指定序号。模型响应期间设备顺序、身份或参数改变，本次方案作废。
- `enabled` 取 `true` 启用、`false` 旁通、`null` 保持原状态。新设备默认启用。仅旁通或按默认值添加时传 `params: []`。已写入的参数、启用状态和实例序号会从工程读回。工具只接受白名单参数，不接收脚本。

```json
{
  "kind": "tools",
  "message": "主输出调整第二台磁带机，并加削波处理",
  "steps": [
    {"op":"totape6","track":0,"instance":2,"enabled":null,"params":[{"key":"flutter","value":8}]},
    {"op":"cliponly2","track":0,"instance":0,"enabled":true,"params":[{"key":"input","value":2},{"key":"output","value":-1}]}
  ]
}
```

运行 `node --test tests-flowtu/studio-agent.test.mjs tests-flowtu/studio-midi.test.mjs` 可验证模拟模型返回与真实工程读写。
