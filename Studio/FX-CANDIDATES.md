# FlowTU 混音效果器候选

本轮核对了项目、源码入口和作者资料。表中效果器尚未装进工作台，排序依据是现有功能缺口和移植工作量。试听时应先匹配响度，再选喜欢的版本。

| 编号 | 候选和源码 | 建议先听什么 | 第一版需要的控制 |
|---|---|---|---|
| 1 | [Airwindows DeBess](https://www.airwindows.com/debess/) · [DSP](https://github.com/airwindows/airwindows/blob/master/plugins/WinVST/DeBess/DeBessProc.cpp) | 普通话女声的齿音和气声。检查去刺后辅音是否仍然清楚 | 检测强度、锐度、衰减上限、差值监听 |
| 2 | [Airwindows ToTape6](https://www.airwindows.com/totape6/) · [DSP](https://github.com/airwindows/airwindows/blob/master/plugins/WinVST/ToTape6/ToTape6Proc.cpp) | 在鼓组或贝斯总线上轻推，听底鼓起音和低频是否还分得开 | 输入、低频、柔化、漂移、输出、干湿 |
| 3 | [Dragonfly Reverb](https://github.com/michaelwillis/dragonfly-reverb) · [项目主页](https://michaelwillis.github.io/dragonfly-reverb/) | 试短房间与长混响尾音。对照主唱尾字和下一句开头是否重叠 | 预延迟、空间大小、衰减、高频阻尼、发送模式 |
| 4 | [LSP Multiband Compressor Stereo x8](https://lsp-plug.in/?page=manuals&section=mb_compressor_stereo) · [源码](https://github.com/lsp-plugins/lsp-plugins-mb-compressor) | 贝斯只有几个音忽然过重时只压低频，对照人声和镲片是否受影响 | 分频点、每段阈值与压缩比、侧链、独听、增益衰减表 |
| 5 | [Airwindows ClipOnly2](https://www.airwindows.com/cliponly2/) · [DSP](https://github.com/airwindows/airwindows/blob/master/plugins/WinVST/ClipOnly2/ClipOnly2Proc.cpp) | 在鼓组总线上削鼓尖再进限幅器，用小军鼓和镲片听失真。真峰值另测 | 宿主提供输入增益、输出补偿、削波指示与等响旁通 |
| 6 | [LSP Parametric Equalizer x16](https://lsp-plug.in/?page=manuals&section=para_equalizer_x16_stereo) · [源码](https://github.com/lsp-plugins/lsp-plugins-para-equalizer) | 多处共振、录音箱体音和刺耳频段需要分别处理时，与现有七段 EQ 比较 | 频率、增益、Q、滤波器类型、分段旁通 |
| 7 | [CHOW Tape Model](https://github.com/jatinchowdhury18/AnalogTapeModel) · [操作手册](https://github.com/jatinchowdhury18/AnalogTapeModel/wiki/User-Manual) | 想要更细的磁带质感和机械漂移时，和 2 做等响比较，先选一款 | 饱和、磁带速度、漂移、噪声、输出补偿 |

## 先试哪几款

建议第一轮做 **1、2、5**。它们能补上人声、乐器组和母线的三种处理，源码入口明确，可共享一套浏览器测试架构。若以人声混音为主，优先把 **3** 加进试听。若主要解决低频起伏，**4** 比第二款磁带模拟更值得做。

## 接入前检查

- 逐项核对所选源码版本及依赖的许可，保留必要的版权和许可文件。Airwindows 的[仓库许可](https://github.com/airwindows/airwindows/blob/master/LICENSE)为 MIT。Dragonfly、LSP 和 CHOW 需分别审查拟分发组件与依赖的许可。
- 从 DSP 算法做浏览器版原型，复用 FlowTU 的旋钮、数值、旁通、自动化和 A/B。检查 44.1、48 和 96 kHz，单声道、立体声、连续多实例与离线导出。测试旁通切换、尾音和延迟补偿。
- 用固定的参数标识接到 OLA 的受限工具表。对参数单位、允许范围及默认值做校验。导出模板、打开独立副本、自动化回放及撤销均通过后，再提供给创作者。
