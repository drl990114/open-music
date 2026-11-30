import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedProvider } from '../apps/desktop/src/shared/contracts';
const mocks = vi.hoisted(() => ({ fork: vi.fn() }));
vi.mock('electron', () => ({ utilityProcess: { fork: mocks.fork } }));
vi.mock('../apps/desktop/src/backend/worker?modulePath', () => ({ default: 'worker.js' }));
import { BackendClient } from '../apps/desktop/src/main/backend-client';

class Child extends EventEmitter {
  stdout = { resume: vi.fn() }; stderr = { resume: vi.fn() };
  postMessage = vi.fn();
  kill = vi.fn(() => { this.emit('exit', 0); return true; });
}
beforeEach(() => { mocks.fork.mockReset(); });
function fixture(resolveProvider = vi.fn(async () => ({}) as ResolvedProvider), trashProject?: (directory: string) => Promise<void>) {
  const children: Child[] = [];
  mocks.fork.mockImplementation(() => { const child = new Child(); children.push(child); return child; });
  const emit = vi.fn();
  const resolveMusicService = vi.fn(async () => ({ baseURL: 'https://example.com', apiKey: 'song-service-test-key' }));
  const client = new BackendClient({ dataRoot: '/data', assetRoot: '/assets', projectsDirectory: '/projects', emit, resolveProvider, resolveMusicService, trashProject });
  return { client, children, emit, resolveProvider, resolveMusicService };
}
async function ready(value: ReturnType<typeof fixture>) {
  const start = value.client.start();
  const child = value.children.at(-1)!;
  child.emit('spawn'); child.emit('message', { type: 'ready' });
  await start;
  return child;
}
async function requestTurn() { await Promise.resolve(); await Promise.resolve(); }
describe('utility process lifecycle contract', () => {
  it('routes trash through the main-process adapter and reports failures to the same worker request', async () => {
    const trash = vi.fn(async (_directory: string) => {});
    const f = fixture(undefined, trash), child = await ready(f);
    child.emit('message', { type: 'trash-project-request', id: 'trash-1', directory: '/projects/piece.openmusic' });
    await requestTurn();
    expect(trash).toHaveBeenCalledWith('/projects/piece.openmusic');
    expect(child.postMessage).toHaveBeenCalledWith({ type: 'trash-project-response', id: 'trash-1' });
    trash.mockRejectedValueOnce(new Error('Trash unavailable'));
    child.emit('message', { type: 'trash-project-request', id: 'trash-2', directory: '/projects/piece.openmusic' });
    await requestTurn();
    expect(child.postMessage).toHaveBeenCalledWith({ type: 'trash-project-response', id: 'trash-2', error: 'Trash unavailable' });
  });
  it('does not execute a trash request emitted by a stale worker', async () => {
    const trash = vi.fn(async () => {}), f = fixture(undefined, trash), child = await ready(f);
    child.emit('exit', 1); await ready(f);
    child.emit('message', { type: 'trash-project-request', id: 'stale', directory: '/projects/piece.openmusic' });
    await requestTurn(); expect(trash).not.toHaveBeenCalled();
  });
  it('waits for an in-flight native trash operation before restarting after a worker crash', async () => {
    let finish!: () => void;
    const trash = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const f = fixture(undefined, trash), child = await ready(f);
    const removal = f.client.invoke('projects.delete', { projectId: 'example' }); await requestTurn();
    child.emit('message', { type: 'trash-project-request', id: 'moving', directory: '/projects/piece.openmusic' });
    child.emit('exit', 1);
    await expect(removal).rejects.toThrow('中断');
    const restart = f.client.start(); await requestTurn();
    expect(mocks.fork).toHaveBeenCalledOnce();
    finish();
    await vi.waitFor(() => expect(mocks.fork).toHaveBeenCalledTimes(2));
    const next = f.children.at(-1)!;
    next.emit('spawn'); next.emit('message', { type: 'ready' }); await restart;
    expect(child.postMessage.mock.calls.some(([message]) => message.type === 'trash-project-response')).toBe(false);
  });
  it('correlates concurrent replies and initializes paths once', async () => {
    const f = fixture(), child = await ready(f);
    expect(child.postMessage).toHaveBeenCalledWith({ type: 'init', dataRoot: '/data', assetRoot: '/assets', projectsDirectory: '/projects' });
    const a = f.client.invoke('projects.list'), b = f.client.invoke('runs.events', { after: 4 });
    await requestTurn();
    const requests = child.postMessage.mock.calls.map(([message]) => message).filter(message => message.type === 'request');
    child.emit('message', { type: 'response', id: requests[1].id, value: 'events' });
    child.emit('message', { type: 'response', id: requests[0].id, value: 'projects' });
    expect(await a).toBe('projects'); expect(await b).toBe('events');
    expect(mocks.fork).toHaveBeenCalledTimes(1);
  });
  it('rejects interrupted calls and starts a fresh process on the next request', async () => {
    const f = fixture(), child = await ready(f);
    const call = f.client.invoke('projects.list'); await requestTurn();
    child.emit('exit', 1);
    await expect(call).rejects.toThrow('中断');
    expect(f.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'backend' }));
    const next = await ready(f);
    expect(next).not.toBe(child); expect(mocks.fork).toHaveBeenCalledTimes(2);
  });
  it('discards a credential reply when the requesting process exits', async () => {
    let release!: (value: ResolvedProvider) => void;
    const credential = new Promise<ResolvedProvider>(resolve => { release = resolve; });
    const f = fixture(vi.fn(() => credential)), child = await ready(f);
    child.emit('message', { type: 'credential-request', id: 'secret-request', profileId: 'local', roles: ['composer'] });
    expect(f.resolveProvider).toHaveBeenCalledWith('local', ['composer']);
    child.emit('exit', 1);
    release({} as ResolvedProvider); await requestTurn();
    expect(child.postMessage.mock.calls.some(([message]) => message.type === 'credential-response')).toBe(false);
  });
  it('brokers song-service credentials only to the active utility process', async () => {
    const f = fixture(), child = await ready(f);
    child.emit('message', { type: 'music-credential-request', id: 'music-secret' });
    await requestTurn();
    expect(f.resolveProvider).not.toHaveBeenCalled();
    expect(f.resolveMusicService).toHaveBeenCalledOnce();
    expect(f.emit).not.toHaveBeenCalled();
    expect(child.postMessage).toHaveBeenCalledWith({ type: 'credential-response', id: 'music-secret', value: { baseURL: 'https://example.com', apiKey: 'song-service-test-key' } });
    child.emit('exit', 1);
    await ready(f);
    child.emit('message', { type: 'music-credential-request', id: 'stale-secret' });
    await requestTurn();
    expect(f.resolveMusicService).toHaveBeenCalledOnce();
  });
  it('requests graceful shutdown before killing and prevents restart while closing', async () => {
    const f = fixture(), child = await ready(f);
    const closing = f.client.close();
    const request = child.postMessage.mock.calls.map(([message]) => message).find(message => message.method === '__close');
    expect(request).toBeDefined();
    await expect(f.client.invoke('projects.list')).rejects.toThrow('关闭');
    child.emit('message', { type: 'response', id: request.id }); await closing;
    expect(child.kill).toHaveBeenCalledOnce(); expect(f.emit).not.toHaveBeenCalled();
  });
});
