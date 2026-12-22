# FlowTU Studio · Mureka 接入手册

## 按制作目标选择

- **把哼唱写成一首歌**。选中 5 到 60 秒自己录制或获授权的哼唱，尽量只保留一条清晰的旋律。选择 Mureka 的哼唱成歌，填入歌词。有歌词时直接按旋律写歌。留空时会先用提示词调用一次写词服务，可能额外计费。原旋律用于引导新歌，原唱的音色和逐音符复现没有保证。
- **保留现有演唱，配一条伴奏**。把人声当作参考，使用单轨生成的 Instrumental 类型。要单独生成吉他、贝斯等声部也使用单轨生成。已有歌曲中提取吉他用分轨。
- **想听不同编曲**。选择 Remix。当前接入的 9.5 模型接受 10 秒以上的纯人声、伴奏、纯音乐或歌曲，生成一个新版本。想模仿风格并写新歌时选择参考创作，取明确的 30 秒选区。
- **从末尾向后写**。选区末尾就是续写点。提交音频片段时从片段起点计时。Mureka 的歌曲续写使用歌词，适合延长已有歌曲。只哼了几句、需要从头制作完整歌曲的情况优先使用哼唱成歌。
- **只改一句词**。选中至少 3 秒，提供这段的新歌词。Mureka 的局部编辑接收歌词和时间范围。若想改吉他的节奏或演奏法，选单轨生成，或用可用的 Lyria 器乐编辑流程。

这些操作均受所选平台的授权范围与内容规则约束。Studio 不因某个平台拒绝而自动改投其他服务。不会为外部参考伪造 Lyria 续编身份。

## 工作台请求与边界

本地状态接口为 `GET /api/flowtu/music/status`。检查 `mureka.configured` 和 `mureka.capabilities`，分轨另看 `separation`。配置状态只反映有无凭据。所有 Mureka 创作操作发给 `POST /api/flowtu/music/generate`，显式写入 `provider: "Mureka"`，分轨仍用 `POST /api/flowtu/music/separate`。服务端返回音频字节，浏览器不接触云端文件签名地址及本机默认密钥。

本机直连客户端沿用 `X-FlowTU-Local-Stems: 1`，公网网关不转发这一标记。优先使用当前会话在「模型与账号」中提供的密钥。仅本机直连可回退到 `FLOWTU_MUREKA_KEY` 或 `~/.config/flowtu-workbench/mureka.key`。Studio 使用 `https://api.mureka.cn`，不将凭据或音频发往另一地区的端点。不要把密钥写进项目、工程链接或测试日志。

| 本地 kind | 输入和位置 | 云端参数 |
| --- | --- | --- |
| `song-gen` | 有歌词时可附 1024 字符提示词。无歌词时用最多 2000 字符提示词 | 有词用 `song/generate`，无词用 `song/easy-generate` |
| `song-gen` 且 `instrumental: true`，或 `instrumental` | 纯音乐提示词最多 1024 字符 | `instrumental/generate` |
| `melody` | 5–60 秒哼唱。歌词最多 5000 字符。提示词只用于可选写词 | `purpose=melody`，`song/generate` 只使用 `melody_id`、歌词、模型和数量 |
| `inspire` | 风格参考按 30 秒处理。服务会裁掉超出的部分 | 歌曲用 `reference_id`，有词时保留歌词并省去风格文字。纯音乐只用 `instrumental_id` |
| `stem` | 选择乐器，提供 1–1024 字符提示词。支持指定输入片段内的起止位置 | `track/generate`，`generate_type`，可附 `upload_audio_id`、`generate_start` 和 `generate_end`。人声可附歌词 |
| `arrange` | Remix 提示词 1–1024 字符，可附歌词。平台上限 480 秒，本工作台上限 307 秒 | `purpose=remix`，`song/remix`，`mureka-9.5` |
| `extend` | 默认从上传片段末尾续写，传 `end` 时以该位置为准。歌词最多 3000 字符，留空先调用写词 | `purpose=audio`，`song/extend`，`mureka-8`，`extend_type=tail` 和毫秒 `extend_at` |
| `replace` | 片段内 `start` 到 `end`，最短 3 秒。新歌词 1–3000 字符 | `purpose=audio`，`song/region-edit`，`edit_start` 和 `edit_end` |
| `separate` | 一次提交多个要保留的声部。分轨包只包含模型实际识别的乐器 | `song/stem`，`audio-separation-2`，读取 WAV 分轨包 |

- 传入 `reference: {mimeType, data}`，`data` 是不带前缀的 Base64。工作台支持 MP3、M4A 和 WAV，参考副本上限 10 MiB、长度 3–307 秒，各模式另有上表限制。WAV 在 Mac 上转成临时 M4A，使用后清理。官方上传接口另支持 MIDI 作为旋律，这个音频入口尚不接受 MIDI 文件。
- 单轨类型为 `Vocals`、`Instrumental`、`Drums`、`Bass`、`Guitar`、`Keyboard`、`Percussion`、`Strings`、`Synth`、`FX`、`Brass`、`Woodwinds`。Studio 的 Keys 和 Piano 映射为 Keyboard。
- 本地起止参数用秒，相对**实际上传的音频**。例如工程上选择 9.7 至 19.3 秒，仅上传这 9.6 秒时，续写点为 9600 毫秒。若上传另含上一小节，偏移必须包含该小节。服务返回完整候选文件，本地应先核对时长与覆盖位置再取片段，不能把任务的时长字段当成新增部分长度。
- 允许选择数量的生成接口固定 `n=1`。原创歌曲和纯音乐后端支持可选 `targetSeconds` 控制 120–300 秒整曲。短选区的 `duration` 不会误写成该字段。音频参考模式不传这个参数。HI-FI 优先取服务返回的 WAV，无 WAV 时取标准音频。保留原始文件及平台水印。
- 生成中会轮询歌曲或纯音乐任务，等待上限 15 分钟。进度、用户取消与断开连接只影响本地等待，云端可能已经计费。只对部分临时网络错误重试读取，不重发付费请求。审核拒绝会停下并提示检查授权与平台规则。下载时只接受 Mureka 的 HTTPS CDN 地址，不发送账户凭据。

## 官方 API 索引

2026-12-20 对照 [中文文档](https://platform.mureka.cn/docs/cn/quickstart.html)、[英文文档](https://platform.mureka.ai/docs/api/operations/post-v1-song-generate.html) 和两站的 OpenAPI 定义。共 29 个公开定义的路径，含侧栏未列出的两个微调路径。下表链接直达中文参考页。版本、账户权限和地区可影响实际可用性，详见 [更新日志](https://platform.mureka.cn/docs/cn/changelog.html)、[错误代码](https://platform.mureka.cn/docs/cn/error-codes.html) 和 [计费与水印说明](https://platform.mureka.cn/docs/cn/faq.html)。

### 本次工作台采用的接口

| 官方接口 | 对接位置 |
| --- | --- |
| [POST /v1/files/upload](https://platform.mureka.cn/docs/api/operations/post-v1-files-upload.html) | 参考音频与哼唱。用 multipart 的 purpose 和 file 获取文件 ID |
| [POST /v1/lyrics/generate](https://platform.mureka.cn/docs/api/operations/post-v1-lyrics-generate.html) | 哼唱或续写未提供歌词时写词 |
| [POST /v1/song/generate](https://platform.mureka.cn/docs/api/operations/post-v1-song-generate.html) | 歌词、旋律或风格参考成歌 |
| [POST /v1/song/easy-generate](https://platform.mureka.cn/docs/api/operations/post-v1-song-easy-generate.html) | 提示词成歌 |
| [POST /v1/instrumental/generate](https://platform.mureka.cn/docs/api/operations/post-v1-instrumental-generate.html) | 纯音乐 |
| [POST /v1/track/generate](https://platform.mureka.cn/docs/api/operations/post-v1-track-generate.html) | 新增配套单轨 |
| [POST /v1/song/extend](https://platform.mureka.cn/docs/api/operations/post-v1-song-extend.html) | 歌曲续写 |
| [POST /v1/song/region-edit](https://platform.mureka.cn/docs/api/operations/post-v1-song-region-edit.html) | 局部换词 |
| [POST /v1/song/remix](https://platform.mureka.cn/docs/api/operations/post-v1-song-remix.html) | 重新编曲 |
| [POST /v1/song/stem](https://platform.mureka.cn/docs/api/operations/post-v1-song-stem.html) | 已有声部分离 |
| [GET /v1/song/query/{task_id}](https://platform.mureka.cn/docs/api/operations/get-v1-song-query-%7Btask_id%7D.html) | 歌曲、单轨、续写、换词、Remix 查询 |
| [GET /v1/instrumental/query/{task_id}](https://platform.mureka.cn/docs/api/operations/get-v1-instrumental-query-%7Btask_id%7D.html) | 纯音乐查询 |
| [GET /v1/account/billing](https://platform.mureka.cn/docs/api/operations/get-v1-account-billing.html) | 模型账号只读验证，不向客户端返回账单 |

### 已定位、当前未接入工作台的接口

| 官方接口 | 对应用途 |
| --- | --- |
| [POST /v1/lyrics/extend](https://platform.mureka.cn/docs/api/operations/post-v1-lyrics-extend.html) | 文本歌词接写 |
| [POST /v1/song/recognize](https://platform.mureka.cn/docs/api/operations/post-v1-song-recognize.html) | 时间戳歌词，不提供曲库版权检索 |
| [POST /v1/song/describe](https://platform.mureka.cn/docs/api/operations/post-v1-song-describe.html) | 配器、风格和听感标签 |
| [POST /v1/song/transcribe](https://platform.mureka.cn/docs/api/operations/post-v1-song-transcribe.html) | 乐谱、PDF 与带时间戳的歌词 |
| [POST /v1/song/vocal-clone](https://platform.mureka.cn/docs/api/operations/post-v1-song-vocal-clone.html) | 经授权的音色资源 |
| [POST /v1/soundtrack/generate](https://platform.mureka.cn/docs/api/operations/post-v1-soundtrack-generate.html) | 图片或视频配乐 |
| [POST /v1/video/generate](https://platform.mureka.cn/docs/api/operations/post-v1-video-generate.html) | 制作音乐视频 |
| [GET /v1/video/query/{task_id}](https://platform.mureka.cn/docs/api/operations/get-v1-video-query-%7Btask_id%7D.html) | 视频任务进度 |
| [POST /v1/lyrics-video/generate](https://platform.mureka.cn/docs/api/operations/post-v1-lyrics-video-generate.html) | 歌词视频 |
| [POST /v1/tts/generate](https://platform.mureka.cn/docs/api/operations/post-v1-tts-generate.html) | 文本配音 |
| [POST /v1/tts/podcast](https://platform.mureka.cn/docs/api/operations/post-v1-tts-podcast.html) | 对话播客 |
| [POST /v1/uploads/create](https://platform.mureka.cn/docs/api/operations/post-v1-uploads-create.html) | 创建分块上传对象 |
| [POST /v1/uploads/add](https://platform.mureka.cn/docs/api/operations/post-v1-uploads-add.html) | 写入分块 |
| [POST /v1/uploads/complete](https://platform.mureka.cn/docs/api/operations/post-v1-uploads-complete.html) | 完成分块上传 |
| [POST /v1/finetuning/create](https://platform.mureka.cn/docs/api/operations/post-v1-finetuning-create.html) | 创建微调任务，权限需另行核对 |
| [GET /v1/finetuning/query/{task_id}](https://platform.mureka.cn/docs/api/operations/get-v1-finetuning-query-%7Btask_id%7D.html) | 微调任务进度 |

## 复测

运行 `node --test tests-flowtu/workbench-mureka*.test.mjs`。自动化用项目示例音频、本地 HTTP 中间件及模拟上游，验证用途、参数组合、任务、音频读取和会话隔离。不会读取个人密钥或产生外部费用。

### 本轮真实音频结果

| 测试 | 输入与结果 | 可以确认的内容 |
| --- | --- | --- |
| 哼唱成歌 | 10.00 秒合成单声部旋律，输出 MP3 解码后 86.77 秒，平均 −13.5 dB，峰值 −0.7 dB | 写成了可播放的音频。输入为 96 BPM，输出估计约 98 BPM。未能在混音中确认原旋律的 17 个音符全部复现。未使用真人录音 |
| 尾部续写 | 20.00 秒音频，输出 MP3 解码后 173.574 秒，平均 −16.7 dB，峰值 −0.6 dB | 输出含重合成的前缀。取 20.00 秒之后的内容，余长约 153.57 秒，含可能的服务尾标。保留原始候选供试听 |

时长按 FFmpeg 解码采样数计算，音量来自双声道 `volumedetect`。续写参考和结果混为 12 kHz 单声道后，用 100 毫秒 Hann 窗、10 毫秒步长对照对数幅度谱。前 20 个逐秒区间的最佳匹配均落在零偏移，虽然振幅波形有变化，仍可确认两者的节拍对应。两次测试仅验证这两份样本，未证明其他输入的音色、节奏或音符保留程度。
