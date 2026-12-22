# FlowTU Studio 0.9

FlowTU Studio 是基于 openDAW 的浏览器音乐工作台，支持多轨音频与 MIDI 编辑、视频配乐和工程保存。源码根目录为 [Studio/](Studio/)，产品版本和构建路径见 [release.json](release.json)。

## 开发

推荐 Node.js 24 和项目固定的 pnpm 11.25.0。从仓库根目录执行以下命令。

```sh
cd Studio
pnpm install --frozen-lockfile
pnpm dev
```

使用桌面 Chrome 打开[空白工程](http://127.0.0.1:4173/create?lang=zh)、[《夜航》四轨示例](http://127.0.0.1:4173/?example=night&score=arrange)或[视频配乐](http://127.0.0.1:4173/create?lang=zh&tool=video)。按 Control + C 停止本机服务。

浏览器工程库按来源隔离。要找回原来保存在本机 4195 端口的工程，可在 `Studio/` 执行 `pnpm dev --port 4195`，用原浏览器和用户配置访问 [原地址](http://127.0.0.1:4195/)，导出工程后再切换端口。

## 构建与部署

在 `Studio/` 执行 `pnpm build`。该命令先检查 TypeScript，再通过 [flowtu.vite.config.ts](Studio/flowtu.vite.config.ts) 构建四个页面及音频引擎资源。构建不需要 Python、本机分析模型或 Rust 工具链。停止开发服务后可运行 `pnpm preview`，在同一端口预览构建结果。

- **前端发布目录**为 `Studio/dist/`。将其内容部署到站点根路径，保留音色、示例、浏览器模型、WASM 和许可证。为 `/create` 等前端路由配置 `index.html` 回退，`/api/` 请求交给配套服务。
- **浏览器音频引擎**需要 HTTPS 或本机回环地址，并依赖跨源隔离。站点应返回 `Cross-Origin-Opener-Policy: same-origin` 和 `Cross-Origin-Embedder-Policy: require-corp`。可在浏览器控制台确认 `crossOriginIsolated === true`。
- **服务端接口**单独部署。静态文件不包含 Vite 的本机模型、分析或协作中间件。独立 Node 站点和云工程 Worker 的能力见[接口与联调](docs/02-前后端接口与联调.md)。请勿将开发或预览服务直接暴露到公网。
- **平台接口**使用同源登录态。开发和预览可用服务端环境变量 `STUDIO_API_ORIGIN` 指定可信网关，未配置时平台路径返回 503 JSON。生产部署所需的代理路径见[接口迁移计划](docs/04-1221期-DAW接口路径替换计划.md)。个人配置限 GPT、DeepSeek，Lyria 和 Mureka 通过平台报价确认。密钥不要写入前端或仓库。
- **本机分析**可按需[安装 Python 组件](Studio/analysis-local/README.md)。开发和预览进程会读取当前用户的环境变量及 `~/.config/flowtu-workbench/`。

构建后可在 `Studio/` 执行 `node scripts/verify-platform-web.mjs`，通过本机模拟网关验证工作台、报价及社区权限。需要 Chrome 和 Playwright。复测命令、测试站差异和发布前检查见 [1221 期 Web 验收记录](docs/05-1221期-Web发布验收记录.md)。

## 文档与分工

初次接手可先看[项目结构与开发入口](docs/00-项目结构.md)，按功能定位源码、运行环境和服务入口，也可查旧版目录的对应关系。

| 接手人 | 首先打开 | 重点检查 |
| --- | --- | --- |
| 产品、测试 | [10 页 PRD](docs/FlowTU-Studio-0.9-PRD.pdf) 或 [Markdown 原稿](docs/01-产品需求.md) | 选区优先级、落轨、签名恢复、失败计费、15 条 P0 与 6 条 P1 |
| 前端 | [交互及联调](docs/02-前后端接口与联调.html)、[操作说明](Studio/WORKBENCH.md) | 从 Studio/src/flowtu/SimpleStudio.ts 进入，跟踪 StudioPicture.ts、Generation.ts 及时间线 |
| 后端 | [前后端联调原稿](docs/02-前后端接口与联调.md) | 从 Studio/flowtu.vite.config.ts 进入，区分本机中间件、线上站点、云工程及服务授权 |
| 音频与算法 | [模型和验收](docs/03-模型与验收.md)、[分析服务](Studio/analysis-local/README.md)、[引擎](Studio/engine/README.md) | 检查采样率、输入区间、模型响应和写回位置 |
| 评审 | [12 秒视频配乐样片](docs/视频配乐实测-Lyria.mp4)、[自动落轨截图](docs/视频配乐落轨.png) | 使用合成测试片，样片音轨取自 Lyria 本次返回结果的前 12 秒 |

## 许可与署名

请保留[上游许可证](Studio/LICENSE)、[Airwindows 署名](Studio/engine/airwindows-sources.md)、本地模型和音色的相关声明。对外发布或另行分发前，按计划用途确认上游、模型、音色、示例和各供应商许可。
