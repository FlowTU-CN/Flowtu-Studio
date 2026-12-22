# FlowTU Studio 0.9

**从 Git 克隆后开发**　使用 Node 24 和 pnpm 11.25.0，进入 `Studio/` 执行 `pnpm install --frozen-lockfile`，再运行 `pnpm dev`，打开 [本机开发页](http://127.0.0.1:4173/)。本机音频分析需另行[安装分析组件](Studio/analysis-local/README.md)。Git 仓库不含 `Runtime/`、`node_modules/` 和 `dist/`。下文的双击启动和完整模型校验适用于原始交付包。

供前端、后端、产品与测试团队内部交接。先保留一份原始 ZIP，再把完整目录解压到本机可写磁盘。解压后约 3.3 GiB，包含苹果芯片 Mac 运行时。首次启动和重建建议预留 6 GiB。

## 先听，再改

1. 在 Apple 芯片 Mac 上双击 **打开 Studio.command**，保留终端窗口。页面默认打开 [《夜航》四轨工程](http://127.0.0.1:4195/?example=night&score=arrange)。也可打开[空白工程](http://127.0.0.1:4195/create?lang=zh)或[视频配乐](http://127.0.0.1:4195/create?lang=zh&tool=video)。建议用新版 Chrome。按 Control + C 停止本机服务。
2. 试听吉他、鼓、贝斯、钢琴。拖选两小节后取消，底栏恢复播放头模式。没有选区时原创歌曲可取模型返回的整曲，视频配乐默认使用整段画面，单次最长 300 秒。
3. 打开顶部视频配乐，导入自有短片。左下模型菜单首次为 Lyria，可选 Mureka 或 FlowTU 智能。切到音效时固定用 Lyria。切回配乐时恢复原偏好，底部总创作栏保持原选择。
4. 本包不带任何个人 API 凭据。需使用付费服务时，从下拉菜单进入「模型与账号」，使用测试账号。先核对发送的素材、目标和费用。右侧「生成记录」可试听候选。工程请另存并导出，换端口、浏览器或电脑时本机库不会自动同步。
5. 程序未做独立安装器签名或公证。如果 macOS 提示无法验证来源，请先核对交付方和外部 SHA-256 文件，按团队设备管理规范处理。请保留隐藏目录、执行权限和符号链接。

## 文档与分工

初次接手可先看[项目结构与开发入口](docs/00-项目结构.md)，按功能定位源码、运行环境和服务入口，也可查旧版目录的对应关系。

| 接手人 | 首先打开 | 重点检查 |
| --- | --- | --- |
| 产品、测试 | [10 页 PRD](docs/FlowTU-Studio-0.9-PRD.pdf) 或 [Markdown 原稿](docs/01-产品需求.md) | 选区优先级、落轨、签名恢复、失败计费、15 条 P0 与 6 条 P1 |
| 前端 | [交互及联调](docs/02-前后端接口与联调.html)、[操作说明](Studio/WORKBENCH.md) | 从 Studio/src/flowtu/SimpleStudio.ts 进入，跟踪 StudioPicture.ts、Generation.ts 及时间线 |
| 后端 | [前后端联调原稿](docs/02-前后端接口与联调.md) | 从 Studio/flowtu.vite.config.ts 进入，区分本机中间件、线上站点、云工程及服务授权 |
| 音频与算法 | [模型和验收](docs/03-模型与验收.md)、[分析服务](Studio/analysis-local/README.md)、[引擎](Studio/engine/README.md) | 检查采样率、输入区间、模型响应和写回位置 |
| 评审 | [12 秒视频配乐样片](docs/视频配乐实测-Lyria.mp4)、[自动落轨截图](docs/视频配乐落轨.png) | 使用合成测试片，样片音轨取自 Lyria 本次返回结果的前 12 秒 |

## 源码与重新构建

`Studio/` 是源码根目录。含前端、Node 接口、Python 分析脚本、引擎改动、前端编译结果、依赖、锁文件、测试和示例。`Runtime/` 是随包运行环境。`openDAW-b78d6b0/` 是原始 Rust 源码和许可。产品版本记录在 `release.json` 和前端 `build-info.json` 的 `studioVersion`。保留上游 npm 包名称与版本。

Apple 芯片 Mac 可在**解压根目录**执行下列命令，输出到独立目录，原预构建版本保持可用。

```bash
./打开\ Studio.command --prepare
export HOME="$PWD/Runtime/home"
export PATH="$PWD/Runtime:$PATH"
cd Studio
node node_modules/typescript/bin/tsc -p tsconfig.flowtu.json --noEmit
node node_modules/vite/bin/vite.js build --config flowtu.vite.config.ts --outDir dist-review
node node_modules/vite/bin/vite.js preview --config flowtu.vite.config.ts --outDir dist-review --host 127.0.0.1 --port 4198 --strictPort
```

日常前端开发可在同一个 Studio 目录运行 `node node_modules/vite/bin/vite.js --config flowtu.vite.config.ts --host 127.0.0.1`，默认端口 4173。启动器使用隔离的 HOME 和 4195 端口。手动启动时务必核对环境变量，避免读到开发者自己的付费配置。本包的启动器不继承启动终端中的 API 密钥。

其他平台请复制源码到单独工作目录，使用目标平台的 Node 24 和项目固定的 pnpm 11.25.0，排除随包的 node_modules、dist 与 Runtime，执行 `pnpm install --frozen-lockfile`、`pnpm build`。本机 Python 依赖、音频转码及系统组件需按目标平台适配，尚未在 Windows 或 Intel Mac 验收。

`Studio/scripts/package-0.9.py` 记录本次归档的基础筛选及固化依赖流程，重新提取原始发行运行时需历史 R2 归档。上述运行、开发和重建页面均无需 R2。打包前应从干净副本开始，避免带入新产生的账号配置、个人工程和缓存。

## 使用边界

- 外部服务随包交付的是接入程序。Lyria、Mureka、Suno、GPT 等需自备可用账号、网络和额度。云端数据存储、生产身份服务和公网隧道不随本包启用。
- 归档保留 [上游许可证](Studio/LICENSE)、[Airwindows 署名](Studio/engine/airwindows-sources.md)、本地模型和音色的相关声明。请保留这些文件。对外发布或另行分发前，按计划用途确认上游、模型、音色、示例和各供应商许可。
- 如历史说明与本版不一致，先对照 0.9 交接文档、接口实现和测试。直接双击 index.html 无法运行音频引擎和服务接口。
