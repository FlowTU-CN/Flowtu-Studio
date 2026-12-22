# FlowTU Studio 的 Suno 连接

## 在本机使用

1. 打开 [Studio](http://127.0.0.1:4173/create)，在助手的音乐菜单中打开「管理模型与账号」。
2. 选择「登录 Suno」，在新窗口内由本人完成 Suno 授权。如果弹窗受限，点「前往 Suno 授权」。请在同一个浏览器、同一个本机地址完成流程。已有 [Suno Platform](https://platform.suno.com/) 权限的开发者也可以保存个人 Platform Key。
3. 点击 Suno 行的「验证」。账号模式查询可用工具，Key 模式读取用量接口。这一步不提交生成。两者都配置时优先使用已授权账号，退出账号后可使用已保存的 Key。
4. 选择音乐模型 Suno，框选时间段，向助手描述需求。确认弹窗上的账号来源、起止时间、参考和弦与旋律、纯器乐选项，点「生成并加入新轨」。会发送文字和音乐参数，原始音频不会上传给 Suno。本连接器只做文字生成。需要上传原音频的扩写或拆分请使用 Studio 的 Lyria 功能。

**生成可能扣费。** 账号模式使用本人的 Suno 额度，歌曲保存在该账号曲库中，见 [Suno MCP 介绍](https://suno.com/mcp) 和 [官方帮助](https://help.suno.com/en/articles/14486145)。Key 模式按对应平台账号计费。生成耗时、时长和节拍以 Suno 返回结果为准。短选区的目标时长可能受工具最短时长限制。

## 音轨与下载

- Studio 尝试将一个已完成版本放到最初的选区新轨。若账号工具返回多首，其他版本可以到 Suno 曲库中查看。自动导入仅接收通过来源和格式检查的完整 MP3 或 WAV，最大 80 MiB。
- 若 Suno 要求下载额度，Studio 单独显示确认按钮。点击只会申请下载当前结果，不会再次生成。确认票据仅对原浏览器会话和该首歌有效，10 分钟内可用一次。
- 若没有下载权限、接口发生变化或任务仍在处理，可点「在 Suno 查看」，从官方页面取得有权限下载的音频，然后点「导入下载的音频」，沿用原选区。预览流不会用作下载文件。
- 取消等待、网络中断或本机超时后，任务可能已在 Suno 运行。请先核对曲库或平台任务与用量。服务端不重试创建任务，也不自动换账号或模型。

## 接口与凭证

这组接口由本机 `server/studio-models.mjs` 挂载，仅供本机同源调用，不能通过分享页面调用他人的模型。开发和预览服务支持回环主机。不要把本机开发服务代理到公网。状态和密钥按浏览器会话分开，同一浏览器配置文件中的同源标签页共享会话。凭证只保存在本机服务进程内存里，空闲 8 小时过期，进程重启后需重新连接。退出 Suno 清除本机授权并尝试撤销令牌，已保存的 Platform Key 需要单独移除。

路径前缀为 `/api/flowtu/suno/`，写操作要求同源 JSON。首先通过 `GET /api/flowtu/models` 建立本机会话。保存 Key 使用 `POST /api/flowtu/models`，参数为 `provider: "suno"` 和 `key`，传空字符串移除。

| 请求 | 行为 |
| --- | --- |
| `GET status` | 仅读取本地状态，`mode` 为 `oauth`、`key` 或 `none`，`connected` 只表示完成账号授权。 |
| `POST login` | 返回 Suno 官方授权 URL。跳转后由 `GET callback` 检查同一会话的一次性 state、PKCE 和回调地址。登录窗口有效期 10 分钟。 |
| `POST logout` | 清除待授权状态、账号令牌、未用的下载票据。 |
| `POST verify` | 验证当前认证方式的连接状态，不能保证有足够的生成或下载额度。 |
| `POST generate` | 提交 `mode`、`prompt` 和可选的 `instrumental`、`bpm`、`key`（调性）、`duration`（秒）。描述最多 3000 字，时长大于零且不超过 360 秒。 |
| `POST download` | 必须传回 `ticket` 并明确设置 `allowDownloadCredit: true`。只适用于 OAuth 模式的下载确认。 |

生成、下载成功时返回 HTTP 200 和二进制音频。HTTP 202 表示还没有可插入的文件，返回 `message`、`url` 和可能存在的 `ticket`。只有有票据时才显示下载额度确认。错误仅返回简短的 `error`，不转发上游响应体和身份信息。

## 核验范围

账号授权使用 [Suno 公布的 MCP 地址](https://help.suno.com/en/articles/14551425)，读取[受保护资源元数据](https://api.suno.com/.well-known/oauth-protected-resource/mcp)和[授权服务器元数据](https://studio-api-prod.suno.com/.well-known/oauth-authorization-server/api/v2/external/oauth)。实现遵循 MCP 的[授权流程](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)与 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)。使用公开客户端动态注册及 PKCE S256，不接触 Suno 密码或浏览器登录 Cookie，不申请离线权限。请求的 scope 为 `api:v0 credits:spend library:read library:write download`。仅在运行时工具清单中检测到支持的工具与字段后才调用。

已核对官方公开元数据和未认证 REST 请求的鉴权响应。平台完整文档需登录，REST 的生成和查询字段参考[公开平台集成记录](https://github.com/DemonbreunDELLC/TheDAWSound/blob/main/docs/guides/SUNO_EXTERNAL_API.md)，MCP 工具结构参考[公开客户端调用记录](https://github.com/WillMakes/ai-music-maker/blob/main/docs/suno-mcp.md)。两者均为第三方记录，当前账号开放情况和返回字段仍以官方实际响应为准。

离线回归命令为 `node --test tests-flowtu/studio-models.test.mjs tests-flowtu/studio-suno.test.mjs`。测试模拟 Suno 服务，使用真实本机 HTTP 中间件验证会话隔离、授权回调、拒绝授权、下载二次确认、受限跳转、错误脱敏与防重复提交。未代用户登录，未以真实凭证生成或下载，实际授权和付费生成到音轨仍待账号实测。
