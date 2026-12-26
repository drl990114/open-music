import { localizeYue2AbcDiagnostic } from '@local-score/importers/yue2-abc-diagnostics';
import { WELCOME_SCORE_ID, WELCOME_SCORE_TITLE, WELCOME_SCORE_TITLES } from '@local-score/engine/welcome-score-info';
import type { AppSettings, DynamicsShift, Project, ScoreRevision } from './contracts';

export type Translate = (zh: string, en: string) => string;

export function localizeProjectTitle(project: Project, t: Translate): string {
  const defaultName = project.title === WELCOME_SCORE_TITLE || project.title === '破晓脉冲 / Daybreak Drive';
  return project.builtinDemo === WELCOME_SCORE_ID && defaultName ? t(WELCOME_SCORE_TITLE, WELCOME_SCORE_TITLES.en) : project.title;
}

export function translatorFor(language?: AppSettings['language']): Translate {
  return language === 'en' ? (_zh, en) => en : zh => zh;
}

// The service persists its original diagnostics so existing histories remain
// readable. Translate known application copy at the UI boundary.
const english: Readonly<Record<string, string>> = {
  'Guitar Pro 导出按拍记录力度。与拍上标记不同的单音力度可通过 MIDI 或 JSON 保留。': 'Guitar Pro export uses one dynamic per beat. Export MIDI or JSON to retain individual note dynamics.',
  'YuE2 歌曲旋律与和弦': 'Melodies and chords from the YuE2 song',
  '此歌曲版本尚无可用的 ABC 曲谱。': 'This song version has no saved ABC score.',
  '成歌文件丢失或完整性校验失败。': 'The saved song file is missing or failed its integrity check.',
  'JSON 文件不完整或格式有误。请重新导出曲谱，或选择其他文件。': 'This JSON file is incomplete or malformed. Export the score again or choose another file.',
  'JSON 中没有有效的曲谱数据。请选择 OpenMusic 导出的曲谱 JSON 文件。': 'No valid score was found in this JSON file. Choose a score exported from OpenMusic.',
  '无法读取 Guitar Pro 曲谱。请检查文件是否完整，或重新导出后再试。': 'Could not read the Guitar Pro score. Check that the file is complete or export it again.',
  '作品还没有已保存的曲谱，暂时无法复制。': 'Save a score before duplicating this project.',
  '创建作品副本': 'Duplicated project',
  '支持 JSON、Guitar Pro 和 YuE2 ABC 曲谱': 'Choose a JSON, Guitar Pro, or YuE2 ABC score.',
  '请在 OpenMusic 桌面应用中打开工作台。本地服务连接不可用。': 'Open the workspace in the OpenMusic desktop app. The local service is unavailable.',
  '操作失败': 'The operation failed.',
  '设置文件无法读取；请检查应用数据目录中的 settings.json 和项目目录的绝对路径': 'Settings could not be read. Check settings.json in the app data directory and use an absolute projects path.',
  '新项目存储目录不可用。请在设置中重新选择目录；已有作品仍可打开。': 'The location for new projects is unavailable. Choose a directory in Settings. You can still open existing projects.',
  '项目文件缺失或损坏，其他项目仍可使用；恢复原目录后可重新打开。': 'Project files are missing or damaged. Other projects are still available. Restore the original folder to reopen this project.',
  '作品已保存，但通知记录暂时无法写入。可以继续操作；恢复后会自动补记，重新打开作品可读取最新内容。': 'The project was saved. The event log could not be updated and will catch up when available. Reopen the project to see its latest state.',
  '作品已保存到数据库，但 project.json 清单同步失败。请检查项目目录写权限；修复后再次保存会重建清单。': 'The project was saved. The project.json manifest could not be updated. Check write permissions and save again to rebuild it.',
  '项目不存在': 'Project not found.',
  '项目文件缺失': 'Project files are missing.',
  '项目身份不匹配': 'The project identity does not match.',
  '记录不存在': 'Record not found.',
  '示范曲目录已有其他作品，初始化已停止，未覆盖任何内容。': 'The example folder already contains another project. Setup stopped to preserve your files.',
  '示范曲目录包含无法识别的数据，初始化已停止。': 'Setup stopped because the example folder contains unrecognized data.',
  '示范曲项目位置已变化，请恢复原项目目录后重试。': 'The example project has moved. Restore its original location and try again.',
  '示范曲项目已移动、缺失或损坏。请恢复原项目目录后重试；不会覆盖已有作品或重复创建。': 'The example project is missing, moved, or damaged. Restore its original folder and try again. Existing work has been preserved.',
  '曲谱文件不能超过 32 MiB': 'The score file cannot exceed 32 MiB.',
  '应用正在关闭': 'OpenMusic is closing.',
  '应用正在关闭。': 'OpenMusic is closing.',
  '本地服务未就绪': 'The local service is starting. Try again shortly.',
  '请等待生成、导出、保存或当前操作完成后再删除': 'Wait for the current generation, export, save, or other operation to finish before deleting.',
  '正在删除作品，请稍后再导出': 'Wait for the project deletion to finish before exporting.',
  '请等待当前删除或导出完成后再删除作品': 'Wait for the current deletion or export to finish before deleting another project.',
  '作品尚未移入系统废纸篓，请重试': 'The project could not be moved to Trash. Try again.',
  '生成文件完整性校验失败': 'The generated file failed its integrity check.',
  '产物完整性校验失败': 'The export failed its integrity check.',
  '音源署名文件完整性校验失败': 'The soundfont credits file failed its integrity check.',
  '同名音源署名文件已存在，请选择另一个保存文件名。': 'A different credits file already uses this name. Choose another export filename.',
  '同名音源署名文件正在保存，请稍后重试。': 'A credits file with this name is being saved. Try again shortly.',
  '当前作品版本已变化，请重新提交': 'The current revision has changed. Submit again.',
  '当前曲谱版本已变化，请先保存或重新加载，不能覆盖其他修改': 'The current score revision has changed. Save or reload before proceeding so other edits are preserved.',
  '候选基于旧版本，请先试听并确认采用完整候选，或在最新版本上重新生成': 'This candidate is based on an older revision. Review and confirm the full candidate, or generate again from the latest revision.',
  '此任务使用旧版曲谱范围。请在当前曲谱上重新选择片段，再发起修改。': 'This run uses an outdated score selection. Select a passage on the current score and request the edit again.',
  '对话需要当前作品版本，请重新载入曲谱': 'The conversation requires the latest project revision. Reload the score.',
  '已附加曲谱片段，请选择修改片段或提问后发送': 'Choose Edit passage or Ask before sending a score attachment.',
  '请至少选择一种乐器': 'Choose at least one instrument.',
  '模型或端点配置已经变化，请恢复原配置或创建新任务': 'The model or endpoint has changed. Restore the original settings or start a new run.',
  '此任务调用预算已用尽，请创建新任务': 'This run has reached its model request limit. Start a new run.',
  '用户取消生成': 'Generation was cancelled.',
  '应用关闭，任务已保存': 'OpenMusic closed and saved this run.',
  '上次执行中断。已保存进度，可显式继续；不会自动调用模型。': 'The previous run was interrupted. Progress is saved. Choose Resume when you want to continue.',
  '当前曲谱修改能力无法完成这次请求，曲谱未作修改；请调整描述或范围，也可以切换到提问讨论替代方案': 'The available score editing tools could not apply this request. Adjust the description or scope, or switch to Ask to discuss alternatives.',
  '工作流未产生完整曲谱': 'The workflow did not produce a complete score.',
  '模型配置不存在，请在设置中选择模型': 'Model profile not found. Select a model in Settings.',
  '模型配置不存在': 'Model profile not found.',
  '其他模型配置仍在引用此配置': 'Other model profiles are still using this profile.',
  '角色引用的模型配置不存在': 'A role refers to a missing model profile.',
  '请先填写 API Key；仅会话保存的密钥在重启后需要重新输入': 'Enter an API key. Session-only keys must be re-entered after restarting.',
  '系统密钥存储暂不可用，请解锁后重试或重新输入本次会话密钥': 'System key storage is unavailable. Unlock it and try again, or re-enter the key for this session.',
  '连接成功，模型可返回文本；曲谱生成仍会执行结构校验。': 'Connected. The model returned text. Generated scores will still be validated.',
  '模型已返回文本。': 'The model returned text.',
  '模型未返回文本。': 'The model returned no text.',
  '作曲模型返回了有效的单小节修改。': 'The composer returned a valid edit to the sample measure.',
  '模型测试超时，请检查服务后重试。': 'The model test timed out. Check the service and try again.',
  '模型组件加载失败，请重新安装 OpenMusic。': 'The AI model component failed to load. Reinstall OpenMusic.',
  '作曲组件加载失败，请重新安装 OpenMusic。': 'The composition component failed to load. Reinstall OpenMusic.',
  '作曲模型没有按当前输出模式返回有效的修改。请检查该模型的输出模式。': 'The composer did not return a valid edit in the selected output mode. Check that model’s output mode.',
  '请输入成歌服务的 HTTP(S) 地址': 'Enter the HTTP(S) address of the song service.',
  '成歌服务需要 HTTPS，本机回环地址可使用 HTTP': 'Use HTTPS for the song service. Loopback addresses may use HTTP.',
  '服务地址中不能包含凭据': 'The service address must not contain credentials.',
  '请先在设置中填写歌曲生成服务地址': 'Enter the song service address in Settings first.',
  '请先填写歌曲生成服务的 API Key': 'Enter the song service API key first.',
  'YuE2-Turbo 成歌服务可用。': 'The YuE2-Turbo song service is available.',
  '成歌服务拒绝了访问密钥。请检查设置。': 'The song service rejected the API key. Check your settings.',
  '成歌服务队列已满，请稍后继续。': 'The song service queue is full. Try again shortly.',
  '成歌服务正在加载或暂停接收任务，请稍后继续。': 'The song service is starting or paused. Try again shortly.',
  '无法连接成歌服务，请检查网络和服务状态。': 'Could not connect to the song service. Check your network and the service status.',
  '成歌服务响应不符合 YuE2-Turbo 协议。': 'The song service returned an unexpected YuE2-Turbo response.',
  '成歌服务已找不到该任务。': 'The song service no longer has this task.',
  '成歌服务已找不到该文件。': 'The song service no longer has this file.',
  '成歌服务拒绝了本次请求。': 'The song service rejected this request.',
  '请在设置中恢复任务原来的成歌服务地址和密钥。': 'Restore the original song service address and API key in Settings.',
  '成歌文件超过本地下载大小限制。': 'The generated file exceeds the local download limit.',
  '成歌服务返回了无效的 FLAC 音频。': 'The song service returned invalid FLAC audio.',
  '成歌服务返回了无效的 ABC 乐谱。': 'The song service returned an invalid ABC score.',
  '无法保存成歌文件，请检查作品目录和可用空间。': 'Could not save the generated file. Check the project folder and available storage.',
  '任务跟踪已中断。可重新连接原来的成歌服务。': 'Tracking was interrupted. Reconnect to the original song service to continue.',
  '成歌服务可能已收到请求。继续时会使用同一个请求编号。': 'The song service may have received the request. Resuming will reuse the same request ID.',
  '请先在设置中配置成歌服务': 'Configure the song service in Settings first.',
  'ABC 乐谱下载失败。': 'The ABC score could not be downloaded.',
  '请先打开音频所属作品': 'Open the project that contains this audio first.',
  '试听已关闭或切换': 'Preview closed or changed.',
  '该产物不支持试听': 'This file cannot be previewed.',
  '标准 MIDI 每轨共用通道；同轨同时发生的独立推弦与滑音可能与实时试听不同。': 'Standard MIDI uses one channel per track. Simultaneous bends and slides on the same track may sound different from playback.',
  '尾音达到导出上限，较长混响可能被截断。': 'The export reached its tail limit. Longer reverb may be cut short.',
  '创建空白曲谱': 'Created blank score',
  '片段没有可调整的起音，或力度已到极限。请更换片段或方向。': 'No new notes can change at this level. Try a different passage or direction.',
  '上下文片段来自其他作品版本，请重新选择后发送': 'This passage belongs to a different revision. Select it again.',
  '上下文片段不能重复': 'Remove or change duplicate passages before sending.',
  '上下文音轨已失效，请重新选择': 'This track is no longer available. Select it again.',
  '上下文小节范围已失效，请重新选择': 'This passage is no longer available. Select it again.',
  '上下文小节标记与实际范围不一致，请重新选择': 'The measure numbers no longer match the passage. Select it again.',
  'AI 生成候选，等待试听与采用': 'AI candidate ready to review',
  'AI 候选仍有复审建议，请检查并试听': 'The AI candidate has review notes. Inspect the score and listen before applying.',
  'AI 修改候选，原作品保持不变': 'AI edit candidate ready. The current score is unchanged.',
};

export function localizeDiagnostic(raw: string, t: Translate): string {
  // Electron's remote error wrapper is a transport detail rather than copy.
  const message = raw.replace(/^Error invoking remote method 'openmusic:invoke': (?:Error: )?/, '');
  if (message.startsWith('结构或曲谱校验失败: 编辑实体不存在或类型错误')) {
    return t('模型要修改的音符或小节不存在。原谱已保留，请重新选择片段后再试。', 'The model targeted an invalid note or measure. Your score is unchanged. Select the passage again and retry.');
  }
  const abc = localizeYue2AbcDiagnostic(message, t);
  if (abc) return abc;
  const translated = Object.hasOwn(english, message) ? english[message] : message;
  return t(message, translated).replaceAll('[已隐藏凭据]', t('[已隐藏凭据]', '[credentials redacted]'));
}

export function dynamicsShiftLabel(steps: DynamicsShift, t: Translate) {
  const count = Math.abs(steps);
  return t(`${steps < 0 ? '减弱' : '增强'}${count === 1 ? '一' : '两'}档`,
    `${steps < 0 ? 'Softer' : 'Louder'} by ${count} ${count === 1 ? 'level' : 'levels'}`);
}

export function localizeRevision(summary: string, t: Translate): string {
  const dynamics = summary.match(/^力度 ([+-])([12]) 档 · 第 ([0-9–]+) 小节 · (.*)$/s);
  if (dynamics) {
    const [, sign, steps, range, track] = dynamics;
    const direction = sign === '+' ? 'Louder' : 'Softer';
    return t(summary, `${direction} by ${steps} ${steps === '1' ? 'level' : 'levels'} · ${range.includes('–') ? 'Bars' : 'Bar'} ${range} · ${track}`);
  }
  if (summary === '内置示范曲原始版本 · Original demo score') return t('内置示范曲原始版本', 'Original demo score');
  const example = summary.match(/^内置示范曲新版编配 · Updated built-in arrangement · (.*?)( · 待试听，当前修改保持不变 \/ Preview before applying; your edits are kept)?$/);
  if (example) {
    const label = t('内置示范曲新版编配', 'Updated built-in arrangement');
    const note = example[2] ? t(' · 待试听，当前修改保持不变', ' · Preview before applying; your edits are kept') : '';
    const title = example[1] === WELCOME_SCORE_TITLE ? t(WELCOME_SCORE_TITLE, WELCOME_SCORE_TITLES.en) : example[1];
    return `${label} · ${title}${note}`;
  }
  if (summary.startsWith('导入 ')) return `${t('导入', 'Imported')} ${summary.slice(3)}`;
  if (summary.startsWith('恢复版本 ')) {
    const source = summary.slice(5);
    const date = new Date(source);
    const label = Number.isFinite(date.getTime()) && date.toISOString() === source
      ? date.toLocaleString(t('zh-CN', 'en')) : source;
    return t('恢复自 ' + label, 'Restored from ' + label);
  }
  return localizeDiagnostic(summary, t);
}

const revisionSources: Record<ScoreRevision['source'], [string, string]> = {
  song: ['歌曲转谱', 'Score from song'],
  import: ['导入曲谱', 'Imported score'],
  manual: ['手动编辑', 'Manual edit'],
  generation: ['AI 创作', 'AI composition'],
  'ai-edit': ['AI 改谱', 'AI edit'],
  restore: ['历史恢复', 'Restored revision'],
};

export function revisionSource(source: ScoreRevision['source'], t: Translate): string {
  return Object.hasOwn(revisionSources, source) ? t(...revisionSources[source]) : source;
}

/** Match both display languages and legacy summaries without changing stored history. */
export function revisionMatchesQuery(summary: string, source: ScoreRevision['source'], query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (['zh-CN', 'en'] as const).some(language => {
    const t = translatorFor(language);
    const label = revisionSource(source, t);
    const localized = summary ? localizeRevision(summary, t) : t('曲谱版本', 'Score revision');
    return `${localized} ${label}`.toLowerCase().includes(needle) || `${summary} ${label}`.toLowerCase().includes(needle);
  });
}

export function localizeGenerationNotice(raw: string, t: Translate): string {
  const ready = raw.match(/^(AI 生成候选，等待试听与采用|AI 候选仍有复审建议，请检查并试听|AI 修改候选，原作品保持不变)。请在谱面和播放器中检查后采用。$/);
  if (ready) return t(raw, `${english[ready[1]]!.replace(/\.$/, '')}. Review the score and listen before applying it.`);
  const failed = raw.match(/^(生成已取消|任务已保存，可稍后继续|生成未完成)：(.*)$/s);
  if (failed) {
    const label = failed[1] === '生成已取消' ? 'Generation stopped' : failed[1] === '任务已保存，可稍后继续' ? 'Run saved for later' : 'Generation failed';
    return t(raw, `${label}: ${localizeDiagnostic(failed[2], t)}`);
  }
  return raw;
}
