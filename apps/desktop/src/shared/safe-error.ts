export function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : '操作失败';
  return message.replace(/Bearer\s+[^\s,;]+/gi, '[已隐藏凭据]').replace(/(?:api[_-]?key|authorization)[=: ]+[^\s,;]+/gi, '[已隐藏凭据]').replace(/sk-[\w-]+/g, '[已隐藏凭据]').slice(0, 1200);
}
