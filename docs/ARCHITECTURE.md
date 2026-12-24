# OpenMusic 实现架构

OpenMusic 的桌面端基于 Electron。曲谱内核、导入器与播放器在本地运行，作曲工作流使用用户配置的模型 API。

## 进程与边界

```mermaid
flowchart LR
  UI[React 工作台] --> Bridge[隔离的 preload / 具名 IPC]
  Bridge --> Main[Electron 主进程]
  Main --> Vault[系统加密凭据 / 会话凭据]
  Main --> Service[utilityProcess 本地服务]
  Service --> DB[项目 SQLite / 不可变版本文件]
  Service --> AI[AI SDK / LangGraph / 用户 API]
  Service --> Export[GP / MIDI / WAV 导出]
  UI --> Player[共享播放器 / 独立编辑器]
  Player --> Workers[排版和合成 Worker / AudioWorklet]
```

- `main` 管理窗口、菜单、系统文件选择器、自定义资源协议与密钥。渲染器使用 sandbox + contextIsolation，没有 Node 或任意文件访问桥。
- `preload` 仅公开 `shared/contracts.ts` 定义的命令、事件和关闭前保存回调。主进程另外核验顶层窗口来源。
- `backend` 持有 SQLite、任务与导出；不开放本地 HTTP 服务。模型错误先脱敏，再进入 checkpoint 和界面。
- `renderer` 管理首页、设置、工作台、对话和版本比较。曲谱组件通过 `mountPlayer` 挂载，使用共享播放器的主题和控件。
- `openmusic://app/` 在生产环境解析界面与只读资源；资源真实路径必须在允许根目录内。开发模式由 Vite 提供资源。音源仅在 `extraResources/assets` 携带一次。

## 文档、候选与任务

`SongDocument` 是内容权威；实体身份和编辑 revision 与内容一起保存。alphaTab 投影、演奏事件、MIDI、GP 和音频均从该文档派生，旧 alphaTex 不参与覆盖当前编辑。

谱面多轨选择属于播放器的展示状态，不改写 `SongDocument` 或混音。多音轨作品载入时默认显示全部；SDK 的 `scoreView: full` 表示多轨模式，`visibleTrackIds` 指定非空可见子集，按原谱顺序投影。关闭多轨时显示单轨，并保留内部多轨选择；同一播放器采用或恢复版本时按有效 partId 保留选择，全部失效时回到全选。界面主动重新开启多轨时明确全选。混音、音源和导出仍使用完整曲谱，播放线跟随可见谱面。

替换曲谱时，音频按 partId 对齐混音与逐轨音源；相同乐器、弦数与调弦保留手动设置，乐器身份改变则使用新曲谱默认配置，删除轨的设置一并移除。未手动调整的音量跟随新曲谱，普通音符编辑、改名和音轨重排不会挪用其他轨的设置。候选采用通过文档替换接口更新谱面和音频，保留有效的混音与逐轨音源设置；恢复以前的内容使用版本历史。

弦乐保留弦品定位。单个零定弦或无定弦的非弦乐使用 MIDI 音高，`ScoreSelection.note` 区分和弦成员。AI 稳定音符 ID 映射到该成员索引。演奏按声部与音高分 lane，保持和弦成员重排后的延音。AI 修改通过文档事务校验与提交。

每个项目有一个默认对话，关联用户消息、任务、回复和候选版本。项目目录结构如下。

```text
<projectsDirectory>/<title>-<id>.openmusic/
  project.json          # 可发现的项目清单
  project.sqlite        # 项目、对话、版本、任务、checkpoint、产物元信息
  revisions/<id>.json   # 含内容、身份、来源和摘要的版本文件
  imports/              # 原始导入文件（导入后创建）
  runs/<id>/            # 作曲阶段输出
  artifacts/            # 按版本导出的文件
```

应用数据目录还保存 `catalog.sqlite`、`settings.json` 和 `providers.json`。项目索引保留已选择的历史目录；更改默认目录只影响新建项目，并发现目标目录中的 `.openmusic` 项目。单个项目缺失不阻塞其他项目。备份应在退出应用后复制完整项目目录；在设置中选择包含项目的目录可重新发现。

删除作品通过 `projects.delete` 的 UUID 定位已登记目录，不接受界面传递任意文件路径。后端验证目录、清单和 SQLite 身份，在保存/导入/导出/生成等任务空闲时关闭项目数据库，再由主进程调用 Electron `shell.trashItem`。成功后清理索引及欢迎曲标记；失败保留索引并允许重开。主进程另存文件的操作与删除互斥；原生回收站移动未结束时，后台进程即使退出也不能提前重启并打开同一数据库。回收站不可用不回退永久删除；文件已移走但索引清理失败时明确提示恢复后重试。

GP3–GP5 编码兼容沿用 alphaTab 1.8.4 的 `Settings.importer.encoding`。仅当旧格式已解析文本出现替换字符时，使用可逆的 Windows-1252 视图恢复文本字段字节，并按需加载 jschardet 4.1.0；不将二进制音符当作语言样本。候选需通过样本量、置信度/差距、逐字段严格解码及替换字符减少检查；无法确认或会改坏现有 UTF-8 字段时保留原结果和诊断。显式 `encoding` 可覆盖识别；`fallbackTitle` 只用于空白的原始标题。现代 GPX/GP7 的 Unicode 导入不走这条旧编码检测路径。[alphaTab 编码设置](https://alphatab.net/docs/reference/settings/importer/encoding/)、[jschardet](https://github.com/aadsm/jschardet)

### 本地工作区路径

主进程一次获取 Electron `app.getPath('userData')` 作为 `dataRoot`，再将数据根和项目根显式传给本地服务。新安装默认项目根为 `dataRoot/projects`；后端不从 `cwd`、仓库位置或环境变量重新猜测目录。三平台都使用相同入口和系统路径库：Windows 的 `userData` 基于 `%APPDATA%`，Linux 基于 `$XDG_CONFIG_HOME` 或 `~/.config`，macOS 基于 `~/Library/Application Support`，其后应用名由 Electron 确定。开发版和打包版的名称以各自 Electron 配置为准，不能假定它们已经按渠道隔离。[Electron 路径契约](https://www.electronjs.org/docs/latest/api/app#appgetpathname)

兼容规则：已保存的绝对项目路径优先，读取它时不查询 Documents。没有设置但已有 `catalog.sqlite` 的旧用户仍使用系统“文稿/OpenMusic”；真正首次启动使用新默认，立即持久化，后续启动不重新选目录。此过程不移动已有项目。新默认更便于整体备份，系统应用数据目录则可能隐藏；设置仍显示实际路径并支持复制和选择其他目录。

主进程与后端均拒绝空白、相对路径、NUL 和依赖 Windows 当前盘符的 `C:folder`、`\\folder`，支持盘符绝对路径、UNC、中文和空格。目录不可写时不另选位置。设置修改串行保存；切换目录的写盘失败会恢复后端原路径与原错误状态，即使原目录已离线，也不会重新创建它。读取设置和后续项目操作等待该事务结束；成功后同步用于后端重启的路径。

模型设置的普通路径只展示服务商、密钥和模型，自定义兼容服务另填 API 地址。未命名配置在保存前生成不重复的“服务商 · 模型”名称；名称、输出格式、服务地址覆盖和角色覆盖收在高级设置。常用模型是少量静态快捷项，始终允许自定义 ID；自定义地址使用手填模型，不暗示网关提供官方模型目录。测试连接在有更改时先校验并保存，未更改时直接测试；保存本身不触发模型请求。

`shared/provider-catalog.ts` 提供 18 个服务商入口及其文档来源，品牌预设映射到既有四种协议。共享 helper 按协议与完整地址识别旧配置，限定的地址别名（如 DeepSeek `/v1`）映射为同一连接；无需新增存储字段或迁移。原生协议的未知地址保留其协议，兼容协议的未知地址仍作为自定义服务。预设选择只填写地址／输出默认值，不自动选择模型或发送请求；加载已有配置时保留模型、地址、输出方式和角色覆盖。

界面、校验、首页与 vault 共用品牌密钥规则：已知云服务需要密钥，本地及自定义兼容服务允许无密钥。凭据按“协议 + 规范化完整地址”隔离；vault 在地址或协议改变时清除原加密及会话密钥，名称、模型与输出格式编辑仍保留同目标密钥。`json` 兼容模式通过提示词要求 JSON 并在本地解析校验，不声明已启用服务端 `response_format` 约束。

对话文字与上下文附件串行自动保存，提交 AI、切换项目与退出前等待草稿保存完成。选区变化不修改文档，不产生曲谱版本。版本先写临时文件再原子发布，当前版本在 SQLite 事务中检查预期父版本。旧候选替换当前作品需要显式确认并校验当前版本。

项目数据库提交后，独立事件库失败不否决保存结果。通知使用项目 outbox 和事件唯一 ID 补记、去重。默认项目目录不可用时工作台降级启动，设置暴露目录错误，仍可读取索引中其他可用作品。真实界面使用 compact 详情：当前曲谱完整载入，历史与候选仅返回摘要；`projects.page` 按 rowid 游标分页，`revisions.get` 按需读取谱面，纯 run 进度事件增量更新。

曲谱拖选使用独立 `ScoreContextSelection`：单音轨、连续完整小节、零起始包含端点，支持反向、跨谱行和边缘滚动。播放游标与选区互相独立。显式添加后，附件保存来源版本、内容哈希和稳定音轨／小节 ID，进入草稿和用户消息；最多 8 个附件。发送时重新校验，失效引用不会自动扩大或重绑定。历史消息可定位其来源版本。

AI 修改接收当前快照、稳定 ID、附件范围、只读邻接小节、全曲摘要及冻结的有限历史对话。模型输出音高、力度、时值、声部替换／新增、速度和文本等受限操作。`ScoreDocumentSession` 原子校验整组操作，拒绝越界和范围外连带修改；成功后保存候选，试听后采用，旧版本仍保留。纯音乐问答走 `ask` 请求，将片段全部标为只读，持久化文字回复，不生成候选或改动当前曲谱。任务冻结输入与历史，重试不会混入后续对话。旧基础候选仍须通过 `expectedCurrentRevisionId` 的事务检查，显式整版替换使用 `allowStaleBase`。

作曲沿用规划、主题候选、选择、按依赖编配、技术校验、审查与最多两轮局部修订。任务冻结非秘密模型配置，并保存实际调用次数、token 用量、阶段及恢复状态。凭据仅在执行时由主进程传入；checkpoint 不存密钥。每次模型 HTTP 请求计入预算，禁用 SDK 隐式 HTTP 重试；结构修复的再次请求同样计数。

启动只标记中断任务可恢复，不自动调用模型。需要继续调用模型的续跑验证原模型配置，配置变化时明确拒绝；checkpoint 已完成或仅剩发布时使用禁止模型调用的本地恢复路径，不要求原会话密钥或剩余调用额度。本次请求与项目约定分开校验并随任务冻结。计划中的主音/调式由 Tonal 换算并写入 alphaTab 调号，兼容旧字符串调性。取消通过 AbortSignal 传递；关闭先处理设置的未保存确认、保存草稿并等待界面操作，再停止生成和离线导出。远端已收到的请求是否停止计费由提供商决定。

## 导出与资源

原生菜单与界面导入统一经渲染进程保存/导航流程，支持格式来自共享表（含 gp7）。另存为前后端验证产物完整性并提供可读名称；格式筛选和缺失扩展名补齐在主进程完成。目标文件使用同目录临时文件完整复制后 rename 替换，失败清理临时文件并保留重试入口。

JSON 保留扩展字段；GP/MIDI 基于当前投影。MIDI 使用标准通道分配，超过 15 个旋律轨加 1 个鼓轨时拒绝导出；同轨同时进行的独立推弦/滑音存在标准通道限制，产物保存并展示相应诊断。

WAV 使用同一演奏事件和 SpessaSynth，匹配试听增益、静音/独奏、逐轨音源及立体声限幅。默认 44.1 kHz、16-bit PCM，不归一化，释放尾音最多 8 秒；达到上限会给出诊断。为避免额外完整浮点声道缓冲，分块合成后直接写 PCM，未调用需要完整音频缓冲的 `audioToWav`。每个产物记录版本 ID、文件 SHA-256、音源 SHA-256 和混音参数。

新 WAV 和音源署名文件都保存完成后才登记导出记录。另存时以所选文件名为基准一起交付 WAV 和 `.credits.txt`。署名内容依据渲染选用的音源及其文件哈希生成，包含来源和适用的许可。

YuE2 成歌使用独立的服务配置、项目任务和媒体资产。后台向配置的 Turbo 服务提交歌词与风格，已取得任务 ID 时通过查询恢复，提交结果未知时由用户对原服务按原请求重试。FLAC 和 ABC 发布在项目媒体目录，主音频引用保存在 SQLite。成歌通知只记录状态和标识，歌词留在项目数据库中。Electron 主进程通过限于当前项目的音频 URL 提供分段读取。部署和使用见 [YuE2 接入](YUE2.md)。

从成歌创建曲谱时，后台校验已保存的 ABC 并将两条旋律和拍点和弦写入候选版本。候选与来源歌曲的关联在同一个 SQLite 事务内保存，重复打开定位到同一版本。采用、AI 改谱和恢复历史版本都保留来源歌曲 ID，原唱使用对应任务的 FLAC 独立播放。

alphaTab 固定在 1.8.4。安装脚本为现存 core bundle 补上 package export，升级时需核对补丁。原创练习、实录与 FreePats 音源、Bravura 和字体许可随资源保留。 [第三方代码和资源](../THIRD_PARTY.md)

播放与 WAV 导出共用 `player-ui/soundfonts` 的音源配置。默认音源是 `Recorded_GM.sf3`，由 MuseScore General HQ 和实录采样合并而成，固定来源、SHA-256 和许可位于 `public/soundfont/recorded-gm/`。逐轨 FreePats 音源见 `public/soundfont/freepats/`。后端没有播放器混音输入时，使用相同的逐轨音源和中性谱面音量。

## 验证与边界

日常分支推送和 PR 仅在 Ubuntu 24.04 上运行 `npm run typecheck`、`npm test` 与 `npm run lint`。发布时，macOS（Apple Silicon 和 Intel）、Windows 和 Linux 会分别运行同一套检查，全部通过后再构建发行包。 [发布说明](RELEASE.md)

SQLite 固定为 better-sqlite3 13.0.3，并通过 npm override 统一 LangGraph checkpointer 的间接依赖。其 N-API 预编译版本可由 Node 和 Electron 共用，避免 12.x 在 Electron 45 下使用已移除的 V8 接口。`npm run desktop:deps` 检查桌面依赖，`npm run dev` 自动执行这一步；日常单测无需切换 ABI。

真实 API、Electron 界面与设备音频、三平台安装包、签名和人工试听需要单独验收。Node 单测与配置文件不能替代这些证据。
