# 1124 期后端联调清单 - Flowtu Studio 云工程与生成主链路

- 读者:主站后端、算法侧、测试。前端侧《1124期前端对接文档-Flowtu Studio.md》(契约定稿 v1.1)已锁定字段;本文档是它的**执行清单**——后端照此实现、双方照此联调。
- 前端状态:三个阶段全部完成并通过 stub E2E(2026-11-26),等待后端端点就绪后进行一轮联调。
- 前端代码 = 协议行为基准,后端实现请对照:
  - 工程云同步客户端:`opendaw/src/flowtu/project-library.ts`(列表/下载/保存/分片/删除)
  - 生成主链路客户端:`opendaw/src/flowtu/studio-generations.ts`(5 端点/包络/轮询/幂等 journal)
  - 参考服务实现(自托管 Worker,与协议同语义,可直接照抄行为):`opendaw/server/project-cloud.mjs`
  - 服务端测试(含 DELETE/分片/并发写):`opendaw/tests-flowtu/project-cloud.test.mjs`

## 一、端点总览

### 生成侧(响应走 `{ok,code,message,logid,data}` 包络;错误 `{ok:false,code,error,message,data:null}`,前端判 `error` 字段)

| # | 方法 | 路径 | 用途 | 前端调用方 |
| --- | --- | --- | --- | --- |
| 1 | POST | `/api/e/me/studio-generations` | 提交生成(计费在此扣) | studio-generations.ts `submitGeneration` |
| 2 | GET | `/api/e/me/studio-generations/:key` | 状态轮询(含签名播放 URL) | `pollGeneration`/`fetchGeneration` |
| 3 | GET | `/api/e/me/studio-generations?projectId=` | 按工程列历史(回填数据源) | `listProjectGenerations` |
| 4 | POST | `/api/e/me/studio-generations/:key/regenerate` | 再生成(无 Body,复用原输入快照) | `regenerateGeneration` |
| 5 | GET | `/api/e/me/studio-models` | 模型列表 + 能力矩阵 + 积分提示 | `fetchStudioModels` |
| 6 | DELETE | `/api/e/studio/projects/:id` | 删除工程(软删 + OSS 清理) | project-library.ts `deleteCloudProject` |

### 工程包同步协议(§二点五;**包络豁免**——二进制流 + HTTP 原生语义,api.md 登记为协议特例)

| 方法 | 路径 | 语义 |
| --- | --- | --- |
| GET | `/api/e/studio/projects` | 列表;响应**裸 JSON** `{accountId, projects:[{id,name,revision,updatedAt,size}]}`(不带 ok 包络);401=未登录 |
| GET | `/api/e/studio/projects/:id` | zip 二进制流;请求 `If-Match: "revision"` + `X-Project-Account`;响应头 `ETag`;size 不符前端报完整性错误 |
| PUT | `/api/e/studio/projects/:id` | 保存;`application/octet-stream`;头 `X-Project-Name`(encodeURIComponent)+ `If-Match`(更新)/`If-None-Match: *`(新建)+ `X-Project-Account`;可选 `X-Studio-Generation-Key`(见 §三 S6);>16MB 先分片 `PUT :id/uploads/:uploadId/:partIndex`(12MB/片),终传带 `X-Project-Upload/Parts/Size`;响应 `{id,name,revision,updatedAt,size}` |
| DELETE | `/api/e/studio/projects/:id` | 见 §二 ⑥ |

> ⚠️ 两套协议并存且前端严格区分:同步端点返回带 `{ok}` 信封的响应会被前端判为格式不符而回退离线模式(已在 E2E 中实测验证)。生成端点必须带信封,同步端点必须不带。

### 鉴权双轨(挂载形态:同 origin,`www.flowtu.cn/studio/`)

- 生成侧 5 端点:`Authorization: Bearer <flowtu_go_jwt>`(前端同域直读主站 localStorage)+ Cookie 会话;401 → 前端提示登录,不跳页
- 同步侧 + DELETE:Cookie 同源会话 + `X-Project-Account` 请求头(值 = 账号 id,服务端须复核与登录态一致,不一致 409)
- 全部同域请求,无 CORS 配置;但播放 URL 跨源下载有例外(见 §三 G10)

## 二、字段级契约要点(以 1124 文档 §三为准,此处列前端已实现的行为细节)

### ① POST /me/studio-generations 请求体

```json
{"clientRequestId":"uuid-v4","prompt":"…","lyrics":"","contentType":"instrumental|withLyrics",
 "model":"mureka-9.5","count":1,"style":"follow|cinematic|electronic|ambient|acoustic",
 "direction":{"melodyArrangement":{"x":30,"y":70},"emotionStyle":{"x":80,"y":20}},
 "inSec":12.350,"outSec":30.000,"refAudioKeys":[],"refMidiKeys":[],"hummingKey":null}
```

前端预检与服务端错误码一一对应(先拦住不发的已在客户端做):`invalid_params`(prompt/歌词空、count 越界)、`invalid_time_range`(out>in≥0,三位小数)、`model_capability`(按 §3.0 capabilities 判)。`direction` 中性时前端省略字段;style 默认 `follow`。前端 prompt 上限 500 字符、歌词 3000。

### ② 幂等与 journal

- `clientRequestId` 重复提交 → 返回既有 `generationKey`,不重复扣费、不重复发起
- 前端把提交体持久化在 localStorage(`flowtu.studio-generations.v1`):**服务端拒绝(4xx)→ 前端清 journal;网络失败 → 保留**,恢复后同 clientRequestId 重试——因此服务端对同一 clientRequestId 的重放必须幂等,不能视为新请求

### ③ 轮询节奏与签名 URL

- 前端 3s × 5 次后步进 5s,终态停止;`succeeded.songs` 1~2 首
- `playUrl` 已签名,前端 `<audio>` 直接播放;**前端另有「加入工程」功能会 fetch 该 URL 下载音频文件**(§三 G10)
- `failed.errorCode` 透传给用户,约定 `generation_failed` 为通用失败

### ④ 历史列表与 projectId

- `projectId` = 工程包 PUT 的路径 id(前端 `crypto.randomUUID()` 生成)
- 前端已把 projectId 持久化进工程元数据(schema `flowtu:cloud-project-id:v1`),刷新/重开工程后仍能按 id 拉历史——**服务端不要更改 PUT 路径 id 语义**
- `input` 快照 = 提交体去 clientRequestId;前端用它回填表单(direction/style 会反向转换,字段名必须与提交体一致)

### ⑤ 模型与能力矩阵(§3.0)

`maxCount` 驱动前端数量下拉;`capabilities` 驱动输入控件显隐;`creditHint` 为提交前积分提示,`billing.credits` 为实扣,两值可不同(口径见 §六)。

### ⑥ DELETE 语义(前端已实现,后端对齐)

- 头:`X-Project-Account`(必)+ `If-Match`(可选;**待对齐项 1**:后端若要求强制,前端一行改动)
- `404` = 已删除,前端按成功处理(幂等);`412` = 存在更新版本;`401` 登录失效
- 软删 + OSS 清理;数据分片(`data/{uid}/studio/{projectId}/…`)一并清理

## 三、联调用例清单(按序执行,✓ 通过 / ✗ 问题记录)

### 同步协议

| # | 用例 | 期望 |
| --- | --- | --- |
| S1 | 未登录 GET `/api/e/studio/projects` | 401;前端工程库回退游客模式 |
| S2 | PUT 新工程(`If-None-Match: *` + X-Project-Name + X-Project-Account) | 201,响应 `{id,name,revision,updatedAt,size}`;OSS 对象落在 `{uid}/studio/{projectId}/…` |
| S3 | 同 id 再 PUT 带 `If-Match: 旧revision` | 412;前端弹「另存副本」流程 |
| S4 | GET 下载带正确/错误 `If-Match` | 正确 → ETag 匹配 + 流完整(size 一致);错误 → 412 |
| S5 | >16MB 工程分片上传(含故意缺一片) | 分片 PUT 204;缺片终传 → 409;完整 → 200 |
| S6 | PUT 带 `X-Studio-Generation-Key: gen-xxx` | `studio_generations.studio_key` = 该工程路径 id;随后 `GET ?projectId=该id` 能查到该次生成 |
| S7 | DELETE(正确 revision / 旧 revision / 第二账号 / 已删后重删) | 204 / 412 / 404 / 404(幂等);对象与分片清理 |
| S8 | 会话过期后保存 | 401;前端提示 "Sign in again…"(文案联调时统一,见 §七) |

### 生成主链路

| # | 用例 | 期望 |
| --- | --- | --- |
| G1 | GET studio-models | models 含 label/maxCount/capabilities/creditHint;实值与 §五矩阵一致 |
| G2 | 提交合法请求 | `running` + `billing.credits` 实扣;积分余额同步扣减 |
| G3 | 同 clientRequestId 重放 | 返回同一 generationKey,不再扣费 |
| G4 | 积分不足提交 | 402 `insufficient_credits`,message 与主站生成页一致 |
| G5 | 越界 inSec/outSec / 哼唱 key(humming=false) | 422 `invalid_time_range` / 422 `model_capability` |
| G6 | 轮询到成功 | songs≤2;playUrl 签名可直接 `<audio>` 播放;有效期 ≥5 分钟,过期后重拉 §3.2 可刷新 |
| G7 | 上游失败 | `failed` + `errorCode`(约定 `generation_failed`);前端展示重试 |
| G8 | regenerate | 新 generationKey;复用原输入快照;计费同新提交 |
| G9 | 历史列表 projectId 正确/无关 id | 返回该工程 generations(含 input 快照)/ 空数组 |
| G10 | **跨源下载 playUrl**(`fetch(playUrl)`) | 需返回 CORS 头允许 Studio 源读取,或提供同源签名下载路径——前端「加入工程」依赖此项;**当前实现若不允许会明确报错,联调时定方案** |
| G11 | 高频提交 | 429 `rate_limit`,前端透传 message |

### 端到端(浏览器,前端已 stub 验证过,联调时换真实后端重跑)

| # | 场景 |
| --- | --- |
| E1 | 极简模式:选范围 → 填 Direction → 生成 → 试听 → 取名 → 工程入库(studio_key 回填) |
| E2 | 专业版:同上 + 方向图两盘坐标随提交上送 |
| E3 | 重新打开工程 → 历史生成显示 → 载入设置回填表单 → 再生成(不弹取名) |
| E4 | 加入工程:生成歌曲下载入素材库、拖入时间线 |
| E5 | 工程多端同步:A 设备保存 → B 设备打开;冲突 412 → 另存副本 |
| E6 | 删除云工程(含确认框、多端一致性) |

## 四、后端待实现清单(排期参考)

1. 生成 5 端点(含计费接入主站口径、clientRequestId 幂等、studio_generations 表与 DDL:input 快照 + studio_key 回填)
2. 同步协议 4 端点(行为基准:`project-cloud.mjs` + `project-library.ts`,含分片校验、onlyIf-ETag 并发保护、流式下载)
3. DELETE 软删 + OSS 清理队列
4. OSS 路径 `{uid}/studio/{projectId}/{revision}.zip`;配额按 zip size 计入用户总配额(402 同现有口径)
5. playUrl 跨源下载方案(G10)——CDN CORS 头或同源下载端点,二选一
6. api.md 登记:同步协议为包络特例

## 五、算法侧确认清单(勾选即可,不阻塞字段开发)

| 项 | 问题 | 影响前端 |
| --- | --- | --- |
| 1 | 参考音频:Mureka 9.5 走 reference 还是 remix 口径?songKey 可直接作参考还是需转 Mureka file id?数量上限? | 参考音频选择器(本期 D 项)的提交体组装 |
| 2 | refMidi 是否支持?key 格式? | 同上 |
| 3 | Lyria:是否支持歌词?maxCount 实值? | capabilities 下发 → 歌词入口/数量下拉 |
| 4 | 生成时长上限(inSec/outSec 合法区间,如最长 60s?) | 422 之外的前端预检提示 |
| 5 | 哼唱/图片参考确认 false | 前端已隐藏入口(现状即正确) |
| 6 | 方向图四象限 → prompt 文案映射措辞(P10) | 前端不感知映射,确认即可 |

## 六、计费口径

- 提交前提示:studio-models 的 `creditHint`(主站前端现有成本表是硬编码,Studio 以接口为准)
- 实扣:提交响应 `billing.credits`
- 402 文案与主站生成页一致;积分余额展示沿用主站 `membership-summary`(Studio 不重复实现)

## 七、文案与体验待对齐(联调时定,前端各一行改动)

1. DELETE `If-Match` 是否强制(前端现状:可选)
2. 401 文案统一主站登录引导(前端现状 "Sign in again…"/"Sign in on flowtu.cn to generate songs.")
3. 后端错误 `message` 为中文,前端直接透传展示——措辞建议与主站错误文案表对齐

## 八、已知边界(非缺陷,联调知悉)

- 前端播放签名 URL 的 `<audio>` 不受 COEP 限制;但 fetch 下载受 CORS 约束(G10 是唯一跨源请求)
- 工程同步为整包覆盖式(zip 黑盒),后端无需理解包内结构(`project.odb` + `flowtu.json` + `media/video-N`)
- 生成范围 inSec/outSec 只做提交快照,前端不要求服务端按秒截取音频

## 九、2026-11-26 后端答复后的前端适配

本节对应后端《1125期-studio后端联调答复-20261126.md》，区分本地验证与真实后端验收。

### 已落实的前端行为

- 生成提交的 HTTP 5xx、网络失败及缺少 generationKey 的异常成功响应保留 journal；明确的 4xx 拒绝清理。错误分类使用真实 HTTP 状态，不把包络业务 code 当作 HTTP 状态。
- journal 新记录绑定账号与工程图 UUID；“恢复生成”复用原 clientRequestId 和完整请求，有 generationKey 时只续接轮询。同一客户端内并行恢复合并提交。旧版没有上下文的 journal 保留但不自动关联账号/工程，避免误重放。
- 已确认落云的工程，新提交携带 projectId；提交前检查当前账号工程列表。再生成保持无 Body 契约，归属继承仍需后端实测确认。
- 两首展示以实际可播放结果为准；兼容可选 partial 标记，并在结果少于请求数量时提示。聚合 failed 时保留已有可播放歌曲，优先显示歌曲 failMessage / failLabel。
- 提交前积分提示为 creditHint × 数量，作为预计值。billing.credits 不作为实际扣费回执展示。
- 首次生成保存把工程 id 写入快照，并把 generationKey 保存在本机草稿。同步成功先持久化新 revision，再处理 X-Studio-Generation-Linked；0/error 提示关联未完成并保留关联 key，后续保存使用新 revision 重试。未带新头时兼容旧后端。
- 同步配额不足、503、超过 500MB、分片过期/不完整、已删除 id 和账号不匹配补充可操作提示；登录提示统一。本机草稿保留。
- 云生成面板没有开放音频/MIDI/哼唱参考入口；仍按能力矩阵预检，关闭能力时拒绝带参考参数。工程内本地 MIDI 的素材参考用途保持原有语义。

### 本地验证记录

- 类型检查：`pnpm typecheck`。
- 客户端与同步服务回归：`node --experimental-strip-types --test opendaw/tests-flowtu/project-generation-client.test.mjs opendaw/tests-flowtu/project-library-client.test.mjs opendaw/tests-flowtu/project-cloud.test.mjs`。
- 浏览器 fixture：启动 `pnpm --dir opendaw dev`，在独立浏览器上下文打开 `/studio/source.html`，执行 `await (await import('/studio/tests-flowtu/project-generation-browser.fixture.ts')).runGenerationBrowserChecks()`。
- 浏览器使用真实 DOM、localStorage 和 IndexedDB，接口为 stub。覆盖积分随数量变化、projectId、关闭参考参数、502 同请求恢复、两首部分成功、真实失败原因、成功歌曲保留、关联 0/error/1、新 revision 重试及配额失败草稿保留。
- 上述本地检查不能替代真实 dev 的计费、鉴权、OSS 下载和 E1～E6 验收。

### 仍需后端/产品对齐

1. dev 实际版本：答复开头为 262a21d，环境表为 5816e7b；确认可访问主站域名/端口与实际部署提交。
2. 采用部分成功 A 方案：首首已入队而第二首提交失败时返回成功响应、partial 标记，并明确实际提交首数和字段名；幂等重放保持相同结果信息。前端尚未依赖未定的实际首数字段名。
3. 生成提交幂等专项：502 后同 clientRequestId 重放不得重复扣费；replayed 时不能把已扣费结果显示成免费。实际扣费仍用余额/账单核对。
4. 两首均已提交但其中一首最终失败时，确认歌曲级失败字段、成功歌曲的保留与历史列表可见性（当前后端过滤 failed，可能隐藏混合结果）。
5. regenerate 的 projectId 继承以及网络中断后的恢复契约：当前端点无 Body，没有已约定的客户端幂等键；前端不自动重发该扣费请求，需后端补契约后再实现自动恢复。
6. X-Studio-Generation-Linked=0 包括“已有归属”；确认重复保存关联到同一工程应返回 1 还是 0，避免已关联成功但响应丢失后长期误报。当前前端 0 按关联待核实处理。
7. G4 积分不足、两首部分失败、生成失败兜底安排可控故障注入。G11 生成限流未实现，不能标记通过。
8. 视频分析另行接入：需完整 v1.2 契约，确认视频素材上传/assetKey、八字段结果映射及任务恢复；现有 score-vision 不等同于新端点。参考音频暂不纳入本期联调。


## 十、2026-11-26 真实 dev 联调记录

- 已确认入口：`https://dev.flowtu.cn`。`test0629.flowtu.cn` 及现有 `localhost:5199` 主站代理的两个 Studio 查询端点均返回 `503 {message:"StaticDir not configured"}`，不能代替 dev 验收。
- 本地通过显式 `FLOWTU_STUDIO_API_TARGET=https://dev.flowtu.cn` 代理访问。用户已授权仅将现有主站 JWT 用于 dev Studio 联调；令牌由主站页面随请求发送，不写进文件、工具参数或页面全局变量。
- 鉴权实测：无认证的工程列表返回 401，消息「请求头 Authorization 为空」；携带 Bearer、无 Cookie 的模型列表与工程列表返回 200。因此前端同步端点也补齐 Bearer，不能只依赖 Cookie。Cookie-only 登录支持情况仍需独立验证。
- G1：模型实值为 Mureka 9.5、maxCount=2、creditHint=15，音频/MIDI/哼唱/图片参考均 false。
- 工程包结构有校验：普通 ZIP 返回 409「Not a valid Flowtu project package.」。实际 Flowtu ZIP（project.odb + flowtu.json）已通过，ODB 使用 SDK 编码且可解包重开。
- S2/S3/S4：新建 201、更新 200、下载 200 且内容一致、旧 revision 保存/下载均 412。
- S5：17,827,831 字节包，两片分别返回 204，终传成功且下载大小一致；另造缺片，终传返回 409，原 revision 保持不变。
- 账号头与登录账号不一致返回 409；旧 revision 删除返回 412，工程仍可查询。
- 删除已验证：正确删除 204、重复删除 404；仅操作本次创建的联调工程。
- 生成：已单独获得一次真实生成授权（Mureka 9.5，纯音乐，1 首，预计 15 积分）。唯一一次提交返回 running，billing.credits=15、replayed=false，generationKey=`gen-f032c7e86191c99b`。该字段仍是后端计算口径，未据此宣称计费账单已核对。
- G6/G9：该次生成已返回 succeeded，歌曲 key=`mureka-eeddf0ce56824dd7`，工程历史返回 1 条且输入快照含原 prompt、模型、数量和范围。
- G10 当前环境未通过：playUrl 不带 Bearer 返回 401；携带 Bearer 后重定向到 OSS；本轮是 `localhost:5199 → 127.0.0.1:4173 代理 → OSS` 的跨源跳转，已核对最终请求头为 `Origin: null`，OSS 未返回允许来源头。此项是当前跨源联调拓扑下的失败，不能直接认定线上同源挂载也失败，亦不应要求放行 null。下一步需在正确登录的真正同源挂载环境补验 fetch 下载和加入工程。
- 直接用返回的 OSS 签名地址加载浏览器 audio 元数据已成功，时长为 187.254014 秒；没有自动播放。此结果证明媒体可解码，不替代 fetch 下载/CORS 验收。提交范围 0～10 秒仅为快照，与后端约定一致。
- 前端已修音频鉴权：试听改为按需鉴权下载 Blob，“加入工程”复用同一下载方法；仅向同源 `/api/e/` 地址附加 Bearer，外部 OSS 地址不附加。对象 URL 在结果替换/销毁时释放；下载后若工程已切换，不向新工程写入素材。
- 实际歌曲返回 songKey/title/playUrl，缺少 durationMs/coverUrl。前端已允许缺省，时长未加载时显示占位，音频 metadata 到达后更新，避免 NaN；建议后端补齐契约字段或明示可选。
- 所有本轮临时工程及本机草稿已清理；生成歌曲保留，未执行歌曲删除。未对用户已有工程做保存或删除。
- 本地回归已增补同步 Bearer 验证，共 16 项通过；类型检查通过，浏览器 stub 回归通过（含鉴权试听和缺省时长）。完整浏览器 E1～E6、第二账号隔离、两首部分失败与实际账单核对仍需专项验收。

## 十一、2026-11-27 test 主站入口验收

### 验收范围与版本边界

从 test 主站侧栏的「FlowTU Studio」实际点击进入，使用已登录的同源账号。线上主脚本为 `/studio/assets/main-C12FmJXF.js`。本轮未提交任何付费生成请求；仅创建并清理名称以 `QA-test0629-20261127-` 开头的测试工程，复用已有歌曲检查音频。

**该轮线上页面与本地工作区不是同一功能版本**：当时远程 main 仅额外包含 build-info 修复 `2935eb5`；本地的静态资源子路径、路由依赖补丁、工程同步和云生成面板等改动尚未提交。下面区分该轮线上复现、本地修复和后端独立验证；后续 `c2a715e` 部署复验见第十二节。

### 已确认的问题

| 优先级 | 线上复现与证据 | 当前代码处理 |
| --- | --- | --- |
| P0 | 点击主站 `/studio/` 后，地址变成 `/create`；刷新实际回到主站，Studio 消失 | 已有子路径路由补丁需随锁文件发布；本轮补齐内部 LocalLink 的 href、Ctrl/⌘ 新窗口行为、已带前缀地址防重复，以及 `/users`、`/open-project` 的直接 history 替换路径 |
| P0 | 已登录且新工程接口返回 200，但「打开工程」提示云端不可用，「我的云工程」保存选项禁用；网络实际请求旧 `/api/projects` 并拿到主站 HTML | 本地新同步客户端已使用 `/api/e/studio/projects` 并携带 Bearer，尚未发布 |
| P0 | 极简和专业模式均不存在 `.ft-cloud-gen`，没有云歌曲生成、云历史和对应加入工程入口 | 本地 CloudGenerationPanel 及两模式接线、关联保存、下载客户端尚未发布，完整 E1/E3/E4 暂不能验收 |
| P1 | Rubik/Open Sans 请求 `/fonts/*`，HTTP 200 实际为 text/html，产生 Invalid font data；品牌图请求 `/flowtu-wordmark.png` 并破图 | 本地 Fonts/静态图/采样目录等 BASE_URL 适配需完整发布，不能只修 build-info |
| P1 | 「源代码」链接为 `/source.html`，拿到主站首页；正确页面是 `/studio/source.html` | 本地链接已按 BASE_URL 修改，尚未发布 |
| P1 | 「主页」仍指向旧的 chatgpt.site 演示站 | 本轮改为同源 `/`，仍允许 VITE_FLOWTU_HOME_URL 显式覆盖 |
| P2 | 帮助链接仍指向主站 `/manuals/` 等路径，本仓库未包含对应手册站点 | 需要确认产品希望保留官方手册还是主站帮助入口；未假定一个未经验证的新地址 |

补充代码检查：生成客户端此前无条件要求 prompt，与后端支持「歌词单独提交」不一致。本轮允许 withLyrics 的非空歌词单独提交，并在切回纯音乐后清空请求中的旧歌词；已加回归。

### 线上已通过的检查

- 主站菜单为普通 `/studio/` 链接；同源 JWT 可读取；Studio 的 crossOriginIsolated 为 true；build-info 与 WASM 加载正常。
- 《末班车》示例视频加载，时长 30 秒；极简/专业模式切换保持同一 video 元素及源；点击播放后视频时间推进。
- 本机保存 3,029,000 字节工程包并重开成功，视频恢复。示例自带 24 fps 设置，重开保留。
- **真实 test 后端（直接调用新协议，不代表旧 UI 已通）**：模型列表、工程列表 200；新建 201；下载 200，ETag 与 revision 一致且逐字节校验通过；更新 200；旧 revision 保存/下载/删除 412；账号头不匹配 409；未携带认证的列表 401。
- 分片实测：同一实际工程包分成两片上传；第一片 204，故意缺片终传 409，补第二片 204，再终传 200。
- 携带不存在的 generation key 保存仍返回 200，并给出 `X-Studio-Generation-Linked: 0`；工程 revision 正常推进。
- 同源音频下载实测：复用当前账号已有歌曲，经鉴权音频端点重定向到 OSS，fetch 返回 200、4,741,142 字节 audio/mpeg；Blob 在浏览器可解码，时长 197.482245 秒。没有自动播放该歌曲，没有产生新生成费用。本条补齐上一轮跨本地代理未通过的 G10 下载验证，但不替代缺失的「加入工程」UI 验收。
- 清理：本轮云测试工程删除 204、重复删除 404、删后下载 404；工程列表恢复到 0。仅删除本轮自己创建的本机 QA 草稿，账号已有歌曲保留。

### 修复验证与下一轮安排

- 本轮新增路由子路径/根路径回归、歌词单独提交回归；完整本地测试 82 项通过，0 失败；类型检查和生产构建通过。生产产物检查确认 /studio/ 资源前缀和云生成模块已包含，旧 build-info/字体根路径及旧演示站默认主页已移除。临时构建目录已清理，不制作发布交付包。
- 需把路由补丁及其 pnpm lock/workspace 配置、BASE_URL 资源适配、新工程同步和云生成接线完整纳入代码发布，避免再次只发布其中一两个文件。
- 下一轮必须在更新后的 test 页面验证：首次生成后命名保存、取消/失败后的保存恢复、云工程刷新重开、历史回填、试听及加入工程、多端冲突、跨账号隔离。真实生成及再生成有费用，需明确测试额度后进行。
- 两首部分成功、再生成幂等恢复、混合失败历史和实际账单核对仍按第九节等待契约与专项验证。

## 十二、2026-11-27 完整版本部署后复验

### 版本与真实线上通过项

本轮从 `https://test0629.flowtu.cn` 主站菜单进入；线上主脚本 `/studio/assets/main-ClbrEtHr.js` 与提交 `c2a715e` 的候选构建一致。以下为真实页面操作，另行注明的模拟接口检查不代替线上验收。

- 主站 `/studio/` 入口进入后保持 `/studio/create`；强制刷新仍为 Studio。crossOriginIsolated 为 true；品牌图、四个字体均使用 `/studio/` 前缀并正常加载，源代码链接为 `/studio/source.html`，主页为 `/`。
- 极简和专业模式均有云生成面板。1/2 首预计积分分别为 15/30；本轮实际只提交 1 首。
- 通过页面保存云工程，刷新后工程列表显示已同步，重开后显示「工程已还原，可以开始编辑」。
- 模拟另一写入方更新同一 QA 工程后，通过实际页面保存旧 revision：后端返回 412，页面显示「工程已有新版本」，保留本机草稿；点击「另存为副本」并保存成功。
- 用户单独授权 Mureka 9.5、纯音乐、1 首，提示词「温柔的钢琴独奏，缓慢，温暖」。唯一一次生成提交的 clientRequestId 为 `5209f072-e854-4a64-b580-435163c10e3a`，generationKey 为 `gen-a642476b70ad64ca`，songKey 为 `mureka-152b39d94c0f3175`。无再生成请求。
- 生成成功后通过命名弹窗保存工程，PUT 返回 201，`X-Studio-Generation-Linked: 1`；历史返回本次记录。刷新重开后，两模式展开面板均能看到该历史，并回填同一提示词。
- 当前账号会员余额查询在提交前为 30、成功后为 15，实际余额减少 15；本条为余额核对，未查独立账单。
- 点击实际「试听歌曲」：鉴权音频端点重定向 OSS 后下载成功，Blob 音频解码、播放正常，时长 186.614014 秒，界面由占位更新为 3:07；验证后暂停。
- 清理：仅删除本轮创建的三个 `QA-retest-c2a715e-20261127*` 云工程及对应设备缓存，真实工程列表恢复到本轮初始的 0。生成歌曲保留，用户其他页面和工程未修改。

### 新发现与本地修复（尚未部署）

| 优先级 | 问题及证据 | 本地处理 |
| --- | --- | --- |
| P1 | 真实页面「加入工程」显示成功，但极简和专业素材列表均无音频。外层 `run` 持有 busy 锁，`placeFiles` 因 busy 提前返回，调用方仍发成功提示 | 改为直接鉴权下载并调用 `importMedia(..., {kind:'assets'})`，避免重入锁；导入错误向上传递，成功后刷新素材列表；保留下载途中切换工程保护 |
| P1 | 模拟接口复现：首次生成成功后取消命名，journal 已清空、按钮恢复「生成歌曲」，没有保存恢复入口 | 完成命名保存前保留 journal；取消后显示「恢复生成」，复用已有 generationKey 查询结果并重新命名，不再提交付费请求；明确无成功歌曲的终态失败仍清理 journal |

### 修复验证与未覆盖项

- 新增音频导入图回归通过：生成音频成为真实素材、序列化重开保留、下载 503 不新增素材、下载途中切换工程不写入新工程。
- 生成/同步客户端 15 项回归通过；类型检查通过；`git diff --check` 通过。
- 独立浏览器 DOM + IndexedDB 模拟接口回归通过：取消命名后恢复仍只有一次 POST，关联警告不被成功提示覆盖；同时复查 502 同请求恢复、部分成功、真实失败消息、鉴权试听、关联 0/error/1 与配额失败草稿保护。
- 本地完整 Studio 页面使用隔离模拟接口，已确认「加入工程」后极简素材库及专业素材列表出现实际音频；通过页面保存、重开后，同一音频素材及 30 秒视频仍存在，生成 POST 仍仅一次。未增加真实生成费用。
- 新修复需提交并重新部署 test 后复验；当前线上「加入工程」仍不能算通过。取消命名恢复为本地模拟接口验证，未额外进行真实付费生成。
- 第二账号隔离、两首部分失败、生成限流及再生成恢复仍未完成真实线上专项验收。上游 `assets.opendaw.studio` 的 presets/soundfonts/wclaps 存在 CORS 失败，GitHub contributors 返回 403；帮助链接仍需产品确认，不能宣称所有外部素材/帮助功能正常。

## 十三、2026-11-27 本地修复前端＋test 真实后端代理联调

按用户要求，将主要联调放在本地进行：页面为 `http://localhost:4173/studio/`，`/api/e/*` 由开发服务代理到 `https://test0629.flowtu.cn`。本地主站当前账号为 69，与上一轮线上账号 599 不同；本轮没有提交生成或再生成请求，复用账号 69 已有歌曲，不新增生成费用。

### 联调配置与已验证结果

- 增加可选开发登录桥：明确设置 `FLOWTU_STUDIO_LOGIN_ORIGIN=http://localhost:5199` 后，由已登录本地主站发送一次会话请求。JWT 仅保存在开发服务内存，Studio 取得 HttpOnly 不透明 Cookie；本地 Studio 的 `flowtu_go_jwt` 仍为空。登录桥只在 Vite serve 启用，服务重启清空，发布产物不包含入口。
- 模型列表、工程列表均通过代理返回 200，账号 69 的云工程基线为 0；Studio crossOriginIsolated 为 true。
- 真实歌曲音频端点经服务端跟随 OSS 重定向，浏览器最终收到 localhost 同源 200、audio/mpeg。歌曲 `mureka-a0582ffb8a954183` 下载 7,477,518 字节成功；导入使用已有歌曲 `lyria-6e7262b03ea5096b`，没有改动原歌曲。
- 在本地完整 Studio 中调用修复后的实际 `importGeneratedSong`，使用真实 StudioService、真实下载和解码，生成实际音频素材 `adda6a68-af38-4600-bea8-26670497b79a`，时长约 2:57。此项通过模块调用进入实际页面工程；云结果按钮交互另见第十二节本地模拟接口测试，未伪造真实生成结果。
- 页面保存得到 74,883,394 字节真实工程草稿，名称 `QA-local-real-proxy-20261127`、id `8bd4d70b-2b37-4837-9bc7-f92d2247947e`。首次同步因开发代理开启全局 followRedirects 而触发默认 10MB 请求体限制，12MB 分片返回代理 500；本机草稿保留。
- 已修正代理：只为音频端点跟随重定向，工程及分片上传使用普通流式代理。从同一本机草稿调用实际同步客户端重试成功，6 个分片完成，工程 revision 为 `566dffa4c84bd598`、pending=false。
- 主动清除该 QA 工程的设备缓存，刷新本地页面后从「云端版本」重新下载（GET 200）并恢复。音频素材 UUID、约 2:57 时长及 30 秒参考视频保留；点击素材试听后按钮进入播放状态，随后停止。
- 另发现素材名称会暂留为「0%」：SDK 的音频 adapter.label 在加载时返回进度，素材列表又按工程编辑状态刷新。已改为读取保存的 region.box.label，使名称与加载进度独立；音频底层名称和数据并未丢失。
- 修复后实际页面重开同一工程，素材名称恢复为 `QA-proxy-existing-song`，音频 UUID、时长和视频均保留。验收后通过页面仅删除本轮 QA 工程，云工程列表恢复到基线 0，对应设备缓存也已清理；原歌曲保留。

### 验证边界

- 新增开发代理回归使用本机真实 HTTP + Vite：12MB 分片完整到达后端，音频跨主机跳转完成且不携带 Authorization/Cookie。登录桥回归覆盖来源约束、上游鉴权、不透明会话、过期/清除、鉴权范围及不覆盖显式 Bearer；共 3 项通过。
- 音频图回归补充「加载中 adapter.label=0% 时素材目录仍保留真实名称」，通过；类型检查及 diff 空白检查通过。
- 取消命名恢复继续使用第十二节模拟接口验证；本轮不为该流程新建付费生成。真实跨账号隔离检查被自动审批拒绝，原因是未获跨账号私有工程/生成记录访问授权，相关请求未执行；不记为通过。
- 生产同源部署、上游外部素材库、两首部分失败和再生成专项的验收边界不变；本地联调结果不代表这些项目已通过。

## 十四、2026-11-27 授权后的临时 QA 跨账号读取隔离

用户明确授权「仅限临时 QA 数据的跨账号隔离测试」。本轮只测试新建空白 QA 工程的定向读取，不访问已有私人工程、歌曲或生成记录，不触发生成/再生成，不尝试跨账号写入或删除。

- 账号 69 通过本地前端代理创建 `QA-isolation-20261127-69`，id=`3de6f0c0-6216-40ad-93b5-220a915106f5`，revision=`f79196ed80664be3`。
- 账号 599 从 test 同源请求创建 `QA-isolation-20261127-599`，id=`1ae50f75-889d-467c-a16b-986877842497`，revision=`b83f0258704e7e78`。
- 两个空白工程均为本轮生成的有效 Flowtu 包，1,931 字节，创建均返回 201。JWT 始终由各自页面随请求发送，没有导出或跨账号复制。

| 读取方式 | 账号 69 读取账号 599 的新 QA | 账号 599 读取账号 69 的新 QA |
| --- | --- | --- |
| 携带当前登录账号的 X-Project-Account，且已知目标 revision | 404 | 404 |
| 将 X-Project-Account 改为目标所有者，且已知目标 revision | 404 | 404 |
| 省略 X-Project-Account，保留已知目标 revision | 404 | 404 |

作为正向对照，两个账号读取各自 QA 工程均为 200、1,931 字节；因此跨账号 404 不能归因于工程不存在或当前账号没有登录。上述结果证明本轮工程下载读取没有仅凭 UUID、revision 或账号头放行。

清理：分别由工程所有者使用正确 revision 删除自己的 QA 工程，均返回 204；随后定向读取均为 404。未改动任何原有工程或歌曲，未创建本机工程缓存，没有新增生成费用。

范围边界：读取另一账号全部工程 ID 的初始检查被自动审批拒绝，本轮改为仅定向访问上述新建 QA，未执行该工程列表检查。已通过的是临时工程下载读取隔离；跨账号工程写入/删除、生成历史及账号切换后的前端缓存隔离不在本轮通过项中。

## 十五、2026-11-27 当前本地修复完整验证

本轮按用户要求在本地验证当前修复，不提交或推送代码，不制作发布包。自动回归、类型检查及生产构建均使用本地工作区代码。

### 新补修：关联失败后的恢复不能误报成功

通过本地完整页面复现：首次命名后工程保存成功，但 `X-Studio-Generation-Linked: 0`；此时点击「恢复生成」，旧逻辑因已经有 cloudProjectId 而跳过保存，清掉 journal 并显示「在下方试听生成结果」，导致关联警告消失。

已修复并接入极简/专业两模式：

- 恢复时读取与 generationKey 匹配的设备草稿名称，继续保存同一份草稿，不重新弹命名、不另建副本、不重新提交生成。
- 关联重试失败时保留 warning/journal；关联成功后才清理恢复记录。
- 以当前账号的真实云工程列表确认工程已发布。只写入元数据、但快照或首次保存失败的 id，不能跳过首次命名保存。

### 自动与构建验证

- `node --experimental-strip-types --test opendaw/tests-flowtu/*.test.mjs`：最终修复后完整 85 项通过，0 失败。
- `pnpm typecheck`：最终修复后通过；`git diff --check` 通过。
- 独立浏览器 DOM/IndexedDB fixture 通过，补充覆盖：关联失败反复恢复保留原名称且不新增生成 POST，成功后清理 journal；未发布的元数据 id 仍进入首次保存。
- 最终代码 Vite 生产构建通过（约 2 分 25 秒），主脚本为 `main-BiHpxBfA.js`；检查构建 assets 未包含开发会话桥端点/会话 Cookie 名或 API 代理环境变量。构建输出仅放在临时目录，验收后清理。

### 完整页面＋真实后端的验证边界

为避免新增生成费用，只有本次生成提交/状态响应在页面内模拟，结果引用当前账号已有歌曲 `lyria-6e7262b03ea5096b`；模型、云工程列表、音频下载、工程保存和历史查询均走本地代理连接真实 test 后端。模拟 generationKey 在后端不存在，因此关联返回 0 是预期的故障验证，不能记为真实生成或关联成功。

- 修复前，关联失败恢复后警告消失；修复后，同一工程 `39378bf9-d862-4bb1-bb53-87d24f21a3d0` 首存 201、恢复保存 200，均为 linked=0，页面持续保留关联警告和「恢复生成」。未重弹命名，模拟生成 POST 始终为 1，未发出真实生成/再生成请求。
- 点击实际「试听歌曲」：真实鉴权下载后得到 Blob，metadata 时长 177.737083 秒、readyState=4，正常播放后暂停。
- 点击实际「加入工程」：通过外层操作锁及真实下载/解码，素材库出现音频 `da7346a4-3dd1-44b9-82bd-942c1fadebac`，名称 `QA-local-verify-existing-song`、时长约 2:57，按钮恢复可用。已通过截图确认极简素材库和云结果面板可见。
- 通过实际「保存工程」将含音频的 74,883,727 字节工程同步到 test：6 个分片均 204、终传 200。由于使用模拟 key，linked=0 的关联提醒保持正确；这不影响工程二进制已保存的事实。
- 重新从真实后端下载，和本机已保存包的 SHA-256 均为 `39ceba277f0fb1b9a41bef99b214d943d53467eb877afc6b32662a40689223fb`。刷新页面从工程库重开，音频 UUID、名称、约 2:57 时长及 30 秒参考视频均保留，恢复 journal 仍存在，极简面板正确显示「恢复生成」。
- 切换专业模式并展开音乐创作，仍显示同一音频素材及「恢复生成」入口，两模式接线已复验。
- 本轮两个临时云工程已删除（均 204、删后定向读取 404），对应设备缓存及本轮模拟 journal 已清理。两个临时构建目录已删除；原有工程、歌曲、其他页面和真实生成记录未修改。

本轮未覆盖或未解决：真实生成/再生成及两首故障专项未新增执行，上游 presets/soundfonts/wclaps CORS 与帮助入口仍沿用此前边界；未将整站全部功能标记通过。代码保留本地，未提交、推送或部署。

## 十六、2026-11-27 真实生成操作链路报告（tab 95，最终超时失败）

### 用户指出后的账号与入口纠正

用户指出 test 网页积分应为 1000+ 后，进行了只读核对：test 网页当前 `/api/u/auth/me` 返回账号 **599**，`/api/u/me/membership-summary` 返回 available=**1015**（18:06:59 查询）。本轮 tab 95 使用的却是从 `localhost:5199` 主站带来的账号 **69** 登录态；此前的 131→116 是 test 后端账号 69 的余额变化，不是账号 599 的余额变化。

用户随后确认：账号 69 与 599 都是其测试账号，两个登录态不同本身没有问题。本轮真实提交及余额变化属于账号 69；不能记到账号 599 名下。纠正期间没有再次提交生成，也没有更改登录态。后续每轮继续明确记录实际账号与目标环境。

入口也需纠正：自动操作填写了 `aria-label="配乐指令"` 的共享 textarea，随后点击的是 CloudGenerationPanel 的「生成歌曲」；**没有点击底部浮动对话框的发送箭头或通过 Enter 发送**。当时底部发送按钮在 `LiteComposerDock` 中标为 Generate MIDI，绑定 `LiteScorePanel.generateVersion()`，属于 MIDI 生成路径，与本轮使用的 Mureka 云生成按钮分开。因此，本轮没有验证用户所指的底部发送链路或多轮对话。

以下保留账号 69 的真实操作事实供定位；账号 599 的余额核对和底部发送路径核实不改变先前试运行的归属，也不能补记未执行的页面操作。

### 页面与模拟范围说明

- 上一轮 tab 81：独立浏览器环境中的 `http://localhost:4173/studio/source.html`，运行 DOM/IndexedDB fixture，接口为 stub；已关闭。
- 上一轮 tab 82：`http://localhost:4173/studio/create`，只有生成提交/状态响应模拟，音频下载、工程保存等访问真实 test；已关闭。没有在该页展示或保存 JWT。
- 本轮操作 tab 95：本地 Studio，标题 `QA真实联调 · tab95 · 账号69`，地址 `http://localhost:4173/studio/create`。tab 数字为调试工具页面标识，不是浏览器从左数的序号。本轮未注入模拟生成响应，提交前确认 fetch 为浏览器原生实现。
- tab 94：`http://localhost:5199/@vite/client`，仅用于读取主站当前登录态、建立开发会话及查询 test 余额，查询完成后关闭。JWT 不进入报告、文件或 Studio 的 localStorage。
- 后端目标固定为 `https://test0629.flowtu.cn`，实际账号 69。余额查询也定向该 test 后端，未误用本地主站默认的 dev API 余额。
- 用户允许消耗积分；本轮限定 Mureka 9.5、纯音乐、1 首，预计 15 积分，不触发再生成。

### 已执行步骤（北京时间）

| 时间 | 页面操作或检查 | 实际接口/证据 | 结果 |
| --- | --- | --- | --- |
| 17:43:37 | 从主站当前登录态重新建立本地开发会话 | 本机登录桥验证 test Studio 账号 | 200，账号 69、目标 test |
| 17:44:08 | 查询生成前 test 可用余额 | `/api/u/me/membership-summary` | available=131 |
| 17:44:57 | 打开《末班车》示例，选 Mureka 9.5 / 纯音乐 / 1 首，输入「温柔的钢琴独奏，缓慢，温暖」 | 页面显示约 15 积分，生成按钮可用；原生 fetch | 30 秒视频就绪，选中「雨夜候车」0–9 秒范围 |
| 17:45:25 | 在 tab 95 点击一次「生成歌曲」 | `POST /api/e/me/studio-generations` | 200；仅一次提交，无再生成 |
| 17:45:45 | 检查真实提交与轮询 | generationKey=`gen-d0c5afb1032a9472`；clientRequestId=`7bdad8d5-993c-440e-b6a0-d07ceeddfecc` | status=running，replayed=false，billing.credits=15 |
| 17:46:10 | 查询 test 可用余额 | 同一会员余额端点 | available=116，比提交前减少 15 |
| 17:48:07 | 检查任务阶段 | 同一 generationKey 的 GET | 整批仍 running；已返回歌曲 `mureka-6671b450f0847024` 和音频入口，不据此提前记整批成功 |
| 17:50:18 | 定向查询本轮歌曲详情 | `/api/e/me/songs/mureka-6671b450f0847024` | generationStatus=queued、sizeBytes=0、时长 --:--；音频地址存在不等于文件已完成 |
| 17:56:52 | 在 tab 95 切换专业模式、打开音乐创作，再切回极简模式 | 实际页面交互；未点击另一生成按钮 | 同一视频元素和 30 秒时长保留，原任务仍运行、原生成按钮仍禁用；fetch 仍为原生实现 |
| 17:57:52 | 继续观察真实任务 | 页面仍正常轮询 | 等待 12 分 27 秒，仍为生成中、无结果卡片或命名弹窗；尚未验证真实结果后的保存/试听流程 |
| 18:02:03 | 最后一次定向核对任务及新歌曲详情 | 任务和歌曲 GET 均为 200 | 等待 16 分 39 秒；任务仍 running、歌曲 queued、sizeBytes=0、时长 --:--，页面没有结果卡片 |
| 18:02:07 | 复核 test 可用余额与请求次数 | 余额接口 200；浏览器网络记录 | available 仍为 116；生成 POST 共 1 次、regenerate POST 0 次；G6 GET 共 201 次（含人工诊断查询） |

提交上下文：style=`ambient`；inSec=0、outSec=9；melodyArrangement=(0,5)、emotionStyle=(15,30)，来自当前示例段落方向设置。范围为输入快照，后端不承诺按 9 秒截取完整歌曲。

### 本轮结论与未执行项

本轮真实验证停在云端生成排队，未完成结果闭环，不记为整体验收通过。生成受理、可用余额减少 15、真实轮询及等待中的模式切换有实际证据；这里的余额核对不替代独立账单查询。

| 计划步骤 | 本轮实际状态 | 原因 |
| --- | --- | --- |
| 真实提交与扣费核对 | 已执行 | 一次提交；available 131 → 116；billing.credits=15 |
| 等待结果成功/失败终态 | 最终失败 | 18:20:21 定向读取已为 failed，见下方补充 |
| 取消命名 → 恢复同一生成 | 未执行 | 没有出现命名弹窗；不能用先前模拟验证代替 |
| 命名、云保存与生成关联 | 未执行 | 尚未产生可用生成结果，当前未创建结果工程 |
| 结果试听、加入工程 | 未执行 | 音频文件 sizeBytes=0、无结果卡片 |
| 含音频保存、刷新重开、历史回填 | 未执行 | 依赖前述真实结果完成 |

tab 95 及原请求 journal 保留供用户查看，页面继续按现有逻辑轮询；未取消任务、未删除本轮歌曲记录、未重发或再生成。后端推进后应继续同一 generationKey 验证，不新建付费请求。辅助余额查询中转随后关闭；没有改动业务代码、提交、推送或部署。

当前阻塞证据：生成已被 test 接受且 available 余额减少 15，状态查询持续 200，但本轮歌曲尚未 ready。现有证据指向后端/上游排队链路，不能仅凭客户端推断具体消费者或供应商故障。若持续不推进，后端可按上述 clientRequestId / generationKey / songKey 定向检查入队、任务领取、上游状态及结果回写；本轮不重发生成来掩盖该问题。

供后端定位：test / 账号 69 / 2026-11-27 17:45:25 提交；clientRequestId=`7bdad8d5-993c-440e-b6a0-d07ceeddfecc`；generationKey=`gen-d0c5afb1032a9472`；songKey=`mureka-6671b450f0847024`。请核查当前队列消费、上游任务状态、完成/失败回写及超时兜底。报告仅陈述上述实际返回，未将根因判定为某个特定服务故障。

### 18:20:21 终态补充

同一 generationKey 最终返回 `status=failed`，任务与歌曲的 `errorCode` 均为 `Mureka task 174261603926017 polling timeout after 73 attempts`；页面失败说明为「生成失败，积分已退回，请稍后重试」。这次没有产生可用音频，未执行结果后的命名、保存或试听。积分退回是后端文案，未再次查询余额确认到账。没有重发或再生成。此前排队描述仅表示当时观测状态；当前应由后端按上述任务 ID 检查 Mureka 超时原因。

## 十七、2026-11-27 底部音频生成改造与验证

### 范围与服务能力

用户确认默认：无选区／选中片段时，从播放头开始；有剩余视频到片尾，空工程默认 8 秒。有时间选区、选中片段或选中配乐段落时优先采用该范围。提交时冻结秒数，恢复时继续原请求和落点。

根据后端答复与 Studio 模型矩阵，当前接入 Mureka 9.5，支持纯音乐／歌词、最多 2 首、提示单价 15 积分／首。`refAudio/refMidi/humming` 暂不可用，所选素材只确定范围，不作为参考上传。`inSec/outSec` 只保存快照，不能保证精确生成秒数；本次在前端将首个可用结果放入新轨，按目标长度裁剪，不拉伸，短音频不补循环，完整源保留在素材库。第二首只保留结果卡片供试听／手动加入。多轮语义对话、基于选中音频续写／重混需要后端补服务，不在本次实现范围。

### 实现与恢复

- 极简／专业底部按钮和 Enter 共用云生成、状态轮询及原有首次命名入库流程；本地规则 MIDI 移到折叠工具。
- 显示生成范围、预计积分和错误状态；成功后自动下载、解码并创建可播放的独立音轨，不覆盖现有片段。
- 请求日志仅在客户端增加 `delivery=timeline-audio`，不向后端提交未知字段；恢复沿用原 clientRequestId 与请求范围。
- 工程图保存 generationKey/songKey 的源／片段标记，连续恢复、并发调用和保存重开不会重复落轨。落轨支持原生撤销／重做。
- 验证期间修正了折叠 MIDI 工具后字段尺寸初始化的选择器，避免 Lite/Pro 启动报错。

### 操作页面与链路（本轮均为模拟服务，0 新增真实积分消耗）

tab 数字为浏览器调试工具标识。以下页面是独立浏览器上下文，无真实账号 Cookie/JWT；所有 `/api/e/` 被 fixture 拦截，未匹配接口直接报错，不回落到真实后端。UI、浏览器 WAV 解码、原生音轨、工程二进制编码和 IndexedDB 均执行真实前端代码；音频为固定 12 秒测试 WAV。

| 页面 | 实际操作 | 证据与结果 |
| --- | --- | --- |
| tab 98，`/studio/source.html` | 运行 DOM/IndexedDB 生成控制器 fixture | 8 组检查通过，覆盖重复请求、两首部分成功、关联失败恢复、未发布工程首次保存、底部 delivery 恢复原范围 |
| tab 99，标题「底部音频验证（模拟接口）· tab99」 | 空工程清除选择，播放头设 3 秒，输入提示词，点击实际底部发送 | POST 1：inSec=3/outSec=11；cloud 按钮点击 0；完整源 12 秒，活动片段 3–11 秒 |
| tab 99 | 取消首次命名，将选区改成 20–24 秒，点击底部「恢复生成」 | 生成 POST 仍为 1；片段 UUID/3–11 秒不变，未重复导入；再次出现命名弹窗 |
| tab 99 | 输入 QA bottom audio composer，保存 | 模拟云 PUT 成功、linked=1；实际编码工程包 7463 字节，journal 清理 |
| tab 99 | 切到专业模式，展开底部，输入新提示词，通过 Enter 发送 | POST 2 携带原工程 projectId、范围 20–24 秒；新轨 4 秒片段，原轨 3–11 秒保留 |
| tab 99 | 文件→保存→我的云工程，再从打开工程重开 | 实际编码第二份包 8071 字节；重开保留 4 个源／活动片段 UUID、12 秒完整源、3–11 和 20–24 秒落点；journal 为空 |

模拟保存器最初在未携带 generationKey 的普通保存也返回 linked=0，导致页面显示关联告警。这不符合后端「未带 key 则无此响应头」契约；已修正模拟器，不作为真实服务错误，也未因此改业务代码。

| 补充页面 | 实际操作 | 结果 |
| --- | --- | --- |
| tab 103，标题「视频范围验证（模拟接口）· tab103」 | 打开 30 秒《末班车》示例，清除选择，播放头设为 5 秒，填写提示词并点击底部发送 | 单次 POST 的 inSec=5/outSec=30，底部点击 1 次、cloud 按钮 0；12 秒音频完整源保留，活动片段 5–17 秒；取消命名后保留供检查 |

### 自动验证与边界

- Vite 生产构建通过（8 分 15 秒），仅有现有资源／依赖注释与大 chunk 警告；构建输出不含开发代理环境变量或会话桥模块标记，临时目录验收后已清理。
- tab 99 保存重开后，从实际 sampleManager 重新读取源 PCM，时长为 12 秒。
- 完整套件共 86 项：普通沙箱 85 通过，1 项本地代理监听因 EPERM 未运行；取得端口监听执行权限后，该项单独重跑通过（12 MB 分片上传、重定向不转发凭证）。无剩余失败项。
- `pnpm typecheck` 通过。新增原生工程图用例覆盖播放头／视频／空工程范围、选区／片段、源保留、裁剪不拉伸、旧轨不覆盖、并发恢复去重、撤销重做、序列化、短音频、切换工程防误写。
- 本轮 UI 的生成、下载与云存储接口均模拟，不能替代真实供应商成功产出的端到端验收。此前真实 test 生成超时失败仍需后端排查，未为本次改造增加付费生成。
- 代码保持本地修改，未提交、推送或部署。tab 99／103 留作用户检查，不使用真实账号；tab 95 原真实任务为失败终态。

## 十八、2026-11-30 Studio 视频分析对接

### 本期改动

依据后端《Studio视频分析接口-前端对接文档-20261130.md》接入同源鉴权的上传、提交、轮询链路；视频上传 multipart `file` / `data.video.songKey` 形态另以主站 `web/services/videoScoring.ts` 和《1105期视频配乐前端对接文档》交叉核对。文档作为接口契约使用，没有执行其中的示例命令。

- 上传 ≤500 MB、≤180 秒 MP4/MOV；不自动重试非幂等上传。回执按账号／工程根 UUID／视频页隔离，任务重试与工程跨设备重开复用已上传视频。
- 提交使用 UUID clientRequestId；429/503/网络错误有限退避，重试保留同请求；轮询从 3 秒开始，连续运行后 5 秒，最长 5 分钟，支持切换视频／工程取消。失败任务清除旧 key、下一次换新 clientRequestId，不重放原失败。
- 云端结果采用嵌套 `result.segments`，保留 shotDesc、scene、mood、hasSpeech、title、musicPrompt；没有消费不存在的 observation，而是在界面由镜头与内容组合描述。空标题／提示词以本地规则补齐，hasSpeech 仅指视觉信息。
- 只在 ±2 秒内将模型边界吸附到本地实测切点；过长段本地补切并保留对应语义索引。实测时长、代表帧、图像特征、原始模型起止秒数及云端回执随 PictureReport 存进工程；已有手改段落和 MIDI 不被分析覆盖。
- 标准链路停止调用旧 score-vision 批量看图与 describeScenes。失败后只用本地画面特征兜底；401 显示统一登录入口，不自动丢弃或跳离未保存工程。界面说明云端会上传视频，并提供等待期间切换本地分析。

### 两处契约差异与前端兼容

1. 文档 §4.4 示例为 HTTP 200 + ok=false + data.status=failed，后文却说 ok=true。前端对合法 analysisKey、failed 终态兼容两种包络，请后端统一示例。
2. 文档声称分段相邻衔接，但真实 test 返回 0–8、9–20、21–29 秒，模型 duration=29，原视频解码为 30 秒。不能据此把成功结果当坏数据。前端容忍最多 3 秒的边界舍入差异，保留原始时间，再以段起点、本地切点和解码时长组装连续范围；大的间隙、乱序、严重重叠仍拒绝并降级。请后端确认是否采用整秒闭区间，或统一规范为连续秒数。

### 浏览器验证页面与操作链路

| 页面 | 验证 | 结果与边界 |
| --- | --- | --- |
| tab 121，标题「视频分析验证（模拟接口）· tab121」 | 独立浏览器上下文，无真实账号；上传、分析与云存储接口均模拟。导入仓库 30 秒 MP4，关闭原声导入，自动触发实际分析流程 | 上传 1 次、分析 POST 1 次，先 running 后 succeeded；输入的 10 秒边界吸附到 9.011 秒；缩略图和原生 Cue 实际创建，空标题与空 musicPrompt 正常兜底 |
| tab 121 | 点击实际「分析画面」再次精化 | 上传／分析 POST 均未增加，Cue 不重复；没有调用旧 `/api/flowtu/score-vision` |
| tab 121 | 保存名为 QA video analysis report 的工程至模拟云，从工程库重新打开 | 实际包 3,018,651 字节；模型、语义、hasSpeech false/true 与回执保留；清除设备 journal 再分析仍只 GET 同任务，无上传或分析 POST，验证工程内回执可复用 |
| tab 122，标题「视频分析真实联调 · tab122 · 账号69」 | 从已授权的 localhost:5199 登录桥建立 test 会话；返回 accountId=69、target=https://test0629.flowtu.cn | 不在报告或文件写入 JWT；账号不是网页 test 的另一测试登录态，按实际 69 记录 |
| tab 122 | 先 GET 一个不存在的分析 key 检查部署 | 404 JSON not_found，说明路由已部署；不是页面 404 或登录失败 |
| tab 122 | 上传仓库示例副本 QA-Studio-video-analysis-20261130.mp4（2,999,185 字节），提交一次分析 | upload POST=200、analysis POST=200；14:12:32 开始，14:12:35 任务建立，14:12:45 已返回 succeeded，耗时约 10 秒（任务） |
| tab 122 | 修正整秒间隙兼容后继续 GET 同一个任务，再做真实本地解码与切点检测 | 无第二次上传／提交；输出 0–9.011、9.011–21.001、21.001–30 秒，语义索引 0/1/2，JPEG 缩略图有效 |

真实定位标识：test / 账号 **69** / 视频 `video-647abe343d11c3c4` / 分析任务 `va-75970590bc4a411f` / clientRequestId `91bab85a-6bc5-4674-a580-cb23a85416ae`。临时 QA 视频保留供查看与后端定位，未创建真实云工程，未调用音乐生成或再生成接口；视频分析按本期文档不计费，未进行独立账单核对。

真实链路验证的是上传、提交、轮询、返回结构和本地边界精化；保存重开、失败兜底与跨账号防误用由模拟页面／原生工程图／自动测试覆盖，不把模拟云保存记为真实云验收。

### 补充异常与取消验证

- tab 121 将同一任务模拟为 HTTP 200 + ok=false + failed，实际界面显示「云端视频分析失败，已使用本地画面特征」；报告模型为本地，旧 score-vision 请求数为 0。
- 将账号查询模拟为纯文本 401，界面保留本地报告并显示「登录」链接，return_to 指向当前 Studio；未自动导航或删除工程。
- 将任务保持 running，点击实际「先用本地分段」：云端轮询取消、本地解码完成，分析按钮恢复可用，未重新上传或调用音乐生成。
- 调整等待文案，去掉旧流程「已提取关键帧」的陈述，因为新流程此时尚在云端分析。

### 自动检查

- 完整套件 97 项：普通沙箱 96 通过、1 项因 EPERM 无法监听 loopback；该代理项取得执行权限后单独重跑通过，无剩余失败。新增覆盖上传、幂等重试、嵌套结果、两种 failed 包络、纯文本 401、429/503、五分钟兜底、取消、账号隔离、跨设备回执、空语义、整秒间隙、切点吸附和长段补切。
- `pnpm typecheck` 通过；原生工程图回归额外确认新语义与回执序列化重开保留。
- 当前代码尚未提交、推送或部署。临时 QA 视频保留在 test 的账号 69，只有这一份真实上传和一次真实分析提交。
- 最终 Vite 生产构建通过（8 分 14 秒），主文件 `main-COeq5_I7.js`。构建有上游 Zod 注释、grid16.svg 与大 chunk 提示，无构建错误；生产脚本不含本地登录桥与代理环境标记。构建输出验收后清理。
- 最终 tab 121 再次分析后保存包为 **3,018,705 字节**；在原生关闭确认框确认后重开，确认 Project 对象实际替换，而非仅比较原内存对象。报告与保存前完全一致，包含 modelStart/modelEnd 与精化时间；页面保留供用户查看。

## 十九、2026-11-30 播放到内容末尾自动停止

- 统一播放引擎按当前视频结束时间与时间线上音频／MIDI 片段的最晚 complete 计算终点；不计素材库专用轨，不采用空白时间线长度或手动导出 Out。
- 正常播放达到终点后停止并定位到精确末尾；循环启用、录音和预备拍期间不触发。片段移动／裁剪、速度变化、视频偏移更新后重新计算，切换工程释放旧监听。
- 新增原生工程回归通过：视频较长／音频较长、素材库排除、播放超过终点只发一次 stop、裁剪及撤销、手动工作区、循环、录音、MIDI 与速度变化、监听释放；Space／停止快捷键两项回归通过。
- WASM 导出回归并发运行时一次超时，单独重跑通过（约 2.9 秒），未放宽测试时限。
- tab 124「自动停止验证」使用隔离上下文、屏蔽业务 API，实际导入 1 秒静音 WAV，设置视频终点 1.6 秒，经实际播放按钮启动后，真实引擎停在 1.6 秒。后续音频较长／循环的浏览器调用因调试连接超时未取得页面证据，这两项以原生自动回归验证；未新增真实后端写入或积分消耗。
- 代码保留本地，未提交或推送。
