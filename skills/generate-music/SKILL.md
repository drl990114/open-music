---
name: generate-music
description: Compose original, editable multi-track instrumental scores in OpenMusic. Use for starting a piece from a brief, choosing or blending musical styles, arranging a selected ensemble, or exporting a newly composed score bundle. 对应原创器乐、按曲风写曲和多轨编配。已有曲谱的局部修改与歌词生成人声歌曲使用各自的流程。
---

# OpenMusic 器乐创作

把用户的风格、乐器、时长和演奏难度落实到实际音符，再交付可播放、可继续修改的曲谱。

## 先定方向

- 用户指定的乐器优先。桌面使用作品模板的编制；命令行未指定编制时，可用主音吉他、节奏吉他、贝斯、鼓作为乐队草案。把选定轨道逐项写入请求，各段允许休止。时长未指定时，可以先做约 30 秒的草案。
- 将流派描述拆成可听见的变化。明确律动、主导声部、动机如何回来，以及哪一轨负责过渡。混合风格时可选主风格并在需求里补充另一种风格的具体作用，也可选 `auto`。见[风格与提示词速查](references/styles.md)。
- 项目的长期约定与本次需求分别保留。只在缺少的信息会改变交付物时询问，例如要可编辑的器乐曲谱还是带演唱的音频。

## 选择入口

- **OpenMusic 桌面应用。** 打开或新建作品，在创作助手选择「技能 → 多轨写谱」。设置风格和乐器，并在「创作设置」选择模型、时长和难度。提交后对照需求试听候选，决定是否采用。如果没有可操作的桌面环境，交付可直接粘贴的需求及选项。
- **OpenMusic 源码 CLI。** `npx skills` 安装的是本技能及参考资料。CLI 位于 OpenMusic 源码仓库，须在仓库根目录用 Node.js 24 并执行过 `npm ci`。已有合适的模型配置时可用 `generate`，该命令会向配置的服务提交创作需求。需要完全本地组装时，由当前 agent 编写结构化曲谱，用 `validate` / `assemble` 检查和导出，无需额外模型 API。见[CLI 与离线工作流](references/workflow.md)和[记谱与合奏检查](references/composition.md)。

## 验收与交付

核对实际轨道、片段长度、演奏难度、主题发展、段落衔接和最后一句的收束。用休止和进出场给旋律留空间。技术校验通过后，报告实际产物、实测时长、转换警告和仍待确认的问题。试听过才报告听感；命令行 `ready` 表示自动复审通过，离线组装产物标为 `needs_review`。

需要继续改已有作品时，在桌面使用「修改曲谱」，按当前版本重新确认选段。需要 WAV 时，使用桌面播放器与 WAV 导出。需要用歌词生成演唱时，使用桌面的「生成歌曲」和已配置的 YuE2 服务。
