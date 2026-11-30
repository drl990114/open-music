export const MUSIC_STYLE_MAX_LENGTH = 2_000;
export const MUSIC_LYRICS_MAX_LENGTH = 16_000;
export const MUSIC_SERVICE_URL_MAX_LENGTH = 2_048;

export function normalizeMusicServiceURL(value: string): string {
  const input = value.trim();
  if (input.length > MUSIC_SERVICE_URL_MAX_LENGTH || !/^https?:\/\/[^/]/iu.test(input) || /[\\\s?#]/u.test(input)
      || Array.from(input).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
    throw new Error('请输入成歌服务的 HTTP(S) 地址');
  }
  let url: URL;
  try { url = new URL(input); }
  catch { throw new Error('请输入成歌服务的 HTTP(S) 地址'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('成歌服务需要 HTTPS，本机回环地址可使用 HTTP');
  }
  if (url.username || url.password) throw new Error('服务地址中不能包含凭据');
  return url.href.replace(/\/+$/, '');
}
