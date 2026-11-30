import { validateSong } from './json';
export async function decodeFile(name: string, bytes: ArrayBuffer) {
  if (bytes.byteLength > 30_000_000) throw new Error('文件不能超过 30 MB');
  if (name.toLowerCase().endsWith('.json'))
    return validateSong(JSON.parse(new TextDecoder().decode(bytes)));
  if (name.toLowerCase().endsWith('.abc')) {
    const { importYue2Abc } = await import('./yue2-abc');
    return importYue2Abc(new Uint8Array(bytes), name.slice(0, -4));
  }
  const { importGuitarPro } = await import('./guitar-pro');
  return validateSong(await importGuitarPro(new Uint8Array(bytes)));
}
