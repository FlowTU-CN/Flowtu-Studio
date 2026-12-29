# Studio 本机音乐分析

独立 Studio 的分析层由 `analysis-local/studio-analysis.mjs` 和 `src/flowtu/analysis/` 提供。前端直连当前工程的音频引擎。工作台自己的 Vite 开发和预览进程都注册了此插件。无需启动旧工作台、极简配乐或专业版。

## 调用入口

在编曲窗口用选择工具单击音频块，或从片段菜单选择“节奏校准台”，会在编曲区下方打开音频编辑栏。拖动编辑栏标题可以调整高度。Shift + 单击波形只选中，拖动标题移动片段，拖动波形可框选。MIDI 片段沿用双击编辑。

工程上方的速度轨只编辑 BPM。双击拍号轨可从所在小节设置拍号，双击已有标记可修改或删除拍号变化。左右拖动小节线或拍点，会调整相邻两段的速度，首拍固定。时间轴设置中可以分别隐藏这四条轨道。工程网格修改和撤销会同步到下栏，未应用的校准可在当前窗口点“恢复草稿”找回。

左上角“总轨”可以重新显示隐藏的轨道。单击拍号轨左侧，在弹窗中选择“隐藏拍号轨”不会提交拍号修改。

每次打开校准台都会按片段在工程中的位置读取当前速度、拍号、小节和拍点。可直接编辑，无需上传或检测。“工程原始”用于核对打开时的网格。主动点“检测节奏”才会发起分析，成功后切换到检测结果，失败时保留当前编辑。

切换到“输入速度”后，连续点中最高速度比最低速度高出不超过 8% 时归为一段。从下拉框选择范围后，可整段减半、加倍或输入自定义倍率。各点按比例变化，双击单点仍可独立修改。

先核对实际网格的拍点是否对准音频，必要时检测节奏或拖动标记校准。校准后可直接选择下面任一操作。关窗后可在工程中一次撤销音频和网格修改。

- 输入目标速度，单击“Warp”。目标默认取片段起点的工程 BPM，可改为 30 至 300 BPM。Studio 按当前实际网格的主拍和拍长保调拉伸整个片段，同步写入拍号，将片段范围设为目标速度，结束后恢复原速度。同一时段的 MIDI 会跟随工程速度。波形选区只用于编辑网格，不能限定 Warp 的渲染范围。
- 单击“轨道设置应用到工程”。保留音频原速，工程速度和拍号跟随校准后的网格。单独修改 Warp 目标 BPM 不会启用这个按钮。
- 若工程已是目标速度且网格未改动，Warp 会提示无需处理。Warp 不会自动检测音频，也无需先应用轨道设置。

橙色标记表示主拍，灰白三角表示未对齐的输入拍点，薄荷绿竖线表示实际小节。按住波形或实际网格轨上的绿线左右拖动，可移动小节线及与它吸附的拍点。在波形空白处拖动可框选音频。双击波形或实际网格轨的空白处新增小节线。单击绿线后按 Delete 或 Backspace，或点检查器中的“删除小节线”，即可合并两侧小节。起始边界没有前一小节可合并。原有“校准速度”入口仍可使用 A/B 试听。

### 平台测速接口

官网的“检测节奏”和“校准速度”共用 [analysis-jobs.ts](../src/flowtu/analysis/analysis-jobs.ts)。选中音频块时，前端按片段完整范围渲染 44.1 kHz、16 位 PCM WAV。时间相对片段开头，单位为秒。请求前缀为 `/api/e/me/studio/`，成功响应从 `data` 里取值。

| 请求 | 输入 | 输出和用途 |
| --- | --- | --- |
| GET `analysis-capabilities` | 当前登录会话 | 核实 `tempo`、`direct`、启用、免费及上传和时长上限 |
| POST `analysis-audios` | `Content-Type: audio/wav`，请求体为 WAV 字节 | `audioKey`、`sha256`、`durationSeconds`、`expiresAt`。同一会话内校验过的相同音频可复用上传 |
| POST `audio-analyses` | JSON，含 `audioKey`、`clientRequestId`（UUID）、`kind: "tempo"`、`mode: "direct"` | `analysisKey` 和任务状态 |
| GET `audio-analyses/{analysisKey}` | 当前任务编号 | 等待 `status=succeeded`，从 `data.result` 读取完整结果 |
| DELETE `audio-analyses/{analysisKey}` | 用户主动取消尚未完成的任务 | 取消该任务 |

节拍点来自 `beats`，小节起点来自 `downbeats`，拍号来自 `meters`，速度来自 `tempos` 和 `bpm`。另有 `confidence`、`detector` 和 `warnings`。在校准台底部打开“原始 JSON”可核对 `result`。手动编辑、按拍号分组、局部倍速以及曲尾推算会影响实际网格。

本地联调可在 Studio 的 `.env.local` 中将 `STUDIO_TEMPO_AUTH_FILE` 指向已有的测试环境登录配置文件，重启 Vite。开发服务只为这两个测速入口转发上述请求，目标固定为 `https://test0629.flowtu.cn`。登录信息留在服务端，前端仅取得本地临时会话编号。生产站使用网站自身的登录态。平台请求失败直接显示错误，校准台不自动改用浏览器估算或离线识别缓存。

### 其他分析操作

| 操作 | 使用的组件 | 结果 |
| --- | --- | --- |
| 单击 Chords | 本机 ChordFormer Full 和 OpenKeyScan 3，纯 MIDI 或无本机组件时使用浏览器内 StudioHarmony | 识别选区、片段、当前轨或完整工程，写入可编辑和弦轨。无有效和弦时不改动工程。 |
| Chords 右侧更多菜单 | 手动添加、分析全曲、校准速度 | 双击已有和弦即可修改。分析保留手改区间，手改覆盖完整范围时可明确选择替换。 |
| 音频片段或轨道 → 校准速度 | Beat This!、速度和拍号图、Signalsmith | 以选中的完整片段为基准，试听工程跟随音频或按固定 BPM 保调拉伸。应用后支持撤销。 |
| 按乐器拆分 → 多乐器 MIDI | Dettato 2.0.1、GM 音色匹配 | 按原工程速度图将乐器音符放在选区下方新轨道，起止截取到选区内。自动优先使用工程中已加载的匹配 GM 音色。 |
| 按乐器拆分 → 音频分轨 | Lyria 生成面板 | 使用独立的云端分轨流程，需要对应模型凭据。 |
| 按乐器拆分 → 拆分 MIDI 文件 | 本地 MIDI 读取、GM 通道、Program Change | 自动拆轨，鼓组按第 10 通道识别。拖入新轨道时，仅对有明确乐器信息的文件自动拆轨，拖入已有轨道时保留原音源。 |
| MIDI 轨 → 自动匹配音色 | 内置 TimGM6mb | 按导入时记录的 GM 编号或中英文轨道名匹配。保留原来的轨道、片段和效果器。 |

工程中音符、和弦起止均使用 PPQN，回写以原选区为基准。由用户操作触发，切换工程、失去编辑权限或分析取消时放弃未提交的结果。识别可能有误，尤其是复杂和弦、鼓声与多声部重叠的素材。

## 本机环境

`~/.config/flowtu-workbench/analysis/` 独立保存 Python 环境与模型，不打包进静态网站。仅本机分析需要另行安装 Python 3.12、组件依赖和模型权重。无需安装全局 pip 包。仅复制前端构建文件到另一台电脑不会同时安装这些模型。

`GET /api/flowtu/analysis/status` 返回 `chord-analysis`、`beat-calibration`、`dettato` 三项布尔值，检测脚本、Python 入口和模型文件是否存在。实际推理可用性需用音频验证。音频分析接口只接受同源、回环地址发起的 `POST`，固定参数调用相应 worker，输入为 44.1 kHz、16 位单声道或双声道 PCM WAV。拒绝跨站、反向代理主机头、未知路径及非 WAV。单任务上限 112 MiB、8 分钟，支持取消。临时目录在任务完成后删除。推理不请求云服务。

- `/api/chord-analysis` 返回和弦区间、调性和可用时的同音异名。
- `/api/beat-calibration` 返回拍点、重拍、速度和拍号变化。
- `/api/dettato` 返回各声部 GM 编号、鼓组标记和以片段起点为零点的音符。
- `Accept: application/x-ndjson` 返回进度、结果或错误，不向浏览器透出依赖日志。

## 新设备安装

仅在全新环境运行。以下安装过程会从各组件配置的上游下载软件和模型，部署前检查包版本、授权与可用存储。权重的校验值和来源记录在各组件安装脚本。首次安装步骤未在空白新设备上验证。

```bash
RUNTIME="$HOME/.config/flowtu-workbench/analysis"
mkdir -p "$RUNTIME"
chmod 700 "$RUNTIME"
python3.12 analysis-local/chord-analysis/setup.py
python3.12 analysis-local/beat-calibrate/setup.py
python3.12 -m venv "$RUNTIME/dettato/venv"
"$RUNTIME/dettato/venv/bin/python" -m pip install -r analysis-local/dettato/requirements.txt
"$RUNTIME/dettato/venv/bin/python" analysis-local/dettato/fetch_weights.py
```

本机检查可在项目根目录运行。

```bash
RUNTIME="$HOME/.config/flowtu-workbench/analysis"
node --test tests-flowtu/studio-analysis.test.mjs tests-flowtu/media-import.test.mjs tests-flowtu/studio-midi.test.mjs
for COMPONENT in beat-calibrate chord-analysis
do
  (cd "analysis-local/$COMPONENT" && TORCH_FORCE_WEIGHTS_ONLY_LOAD=1 "$RUNTIME/$COMPONENT/venv/bin/python" -B -s -E -m unittest discover -v)
done
```

TimGM6mb 的授权和署名随音色库放在 `public/instruments/`。其他模型与依赖保留原组件声明和许可证。发布模型、权重或音色库前请核对各自授权及分发要求。
