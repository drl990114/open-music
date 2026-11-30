const reasons = {
  '无效的拍号': 'Invalid meter',
  '不支持的调号': 'Unsupported key signature',
  '曲谱超过小节数上限': 'Score exceeds the measure limit',
  '不支持的记谱符号': 'Unsupported notation',
  '小节时值与拍号不符': 'Measure duration does not match its meter',
  '无效的和弦标记': 'Invalid chord symbol',
  '无效的休止或延音': 'Invalid rest or tie',
  '无效的音高': 'Invalid pitch',
  '曲谱文件过大': 'Score file is too large',
  '文件需要使用 UTF-8 编码': 'Expected UTF-8 text',
  '需要 Vocal 和 Ins 两个旋律声部': 'Expected the Vocal and Ins melody voices',
  '曲谱头缺少有效的拍号、时值或速度': 'Expected a meter, unit duration, and tempo in the header',
  '不支持的曲谱字段': 'Unsupported score field',
  '需要带小节线的双声部 YuE2 曲谱': 'Expected a two-voice YuE2 score with bar lines',
  '两个声部的小节或调号不一致': 'The two voices have different measures or key changes',
} as const;

export function invalidYue2Abc(line: number, reason: keyof typeof reasons): never {
  throw new Error(`YuE2 ABC · ${line} · ${reason}`);
}

export function localizeYue2AbcDiagnostic(message: string, translate: (zh: string, en: string) => string) {
  const match = /^YuE2 ABC · (\d+) · (.+)$/u.exec(message);
  if (!match) return;
  const [, line, reason] = match;
  const english = Object.hasOwn(reasons, reason) ? reasons[reason as keyof typeof reasons] : reason;
  return translate(`YuE2 ABC 第 ${line} 行 · ${reason}`, `YuE2 ABC line ${line} · ${english}`);
}
