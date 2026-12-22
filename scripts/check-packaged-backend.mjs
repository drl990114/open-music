import assert from 'node:assert/strict';
import { on } from 'node:events';
import { mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MessageChannel } from 'node:worker_threads';

// Run inside the relocated app's Electron runtime without a display server.
// Only the utility process message transport is simulated.
const resources = process.argv[2];
const chunks = join(resources, 'app.asar', 'out', 'main', 'chunks');
const workers = readdirSync(chunks).filter(name => /^worker-.*\.js$/.test(name));
assert.equal(workers.length, 1, 'Expected one packaged desktop worker');
const dataRoot = mkdtempSync(join(import.meta.dirname, 'service-'));
const { port1, port2 } = new MessageChannel();
process.parentPort = port1;
const stopBeforeCredentials = 'Packaging probe reached credential lookup';

async function send(data) {
  port2.postMessage({ data });
  for await (const [message] of on(port2, 'message')) {
    if (message.type === 'event') continue;
    if (message.type === 'credential-request') {
      assert.equal(data.method, 'runs.create');
      assert.equal(message.profileId, 'packaging-check');
      assert.deepEqual(message.roles, ['planner', 'composer', 'reviewer']);
      port2.postMessage({ data: { type: 'credential-response', id: message.id, error: stopBeforeCredentials } });
      continue;
    }
    if (message.type === 'init-error') throw new Error(message.error);
    assert.equal(message.type, data.type === 'init' ? 'ready' : 'response');
    assert.equal(message.id, data.id);
    if (message.error) throw new Error(message.error);
    return message.value;
  }
}

try {
  await import(pathToFileURL(join(chunks, workers[0])).href);
  await send({ type: 'init', dataRoot, projectsDirectory: join(dataRoot, 'projects'), assetRoot: join(resources, 'assets') });
  assert.equal(await send({ type: 'request', id: 'storage', method: '__directoryStatus' }), undefined);
  assert.deepEqual(await send({ type: 'request', id: 'projects', method: 'projects.list' }), []);
  const welcome = await send({ type: 'request', id: 'welcome', method: 'projects.welcome' });
  const projectId = welcome.project.id;
  // Exercise both lazy imports from the packaged worker without contacting a model.
  await assert.rejects(send({
    type: 'request', id: 'composition', method: 'runs.create',
    input: { projectId, kind: 'compose', profileId: 'packaging-check', prompt: 'A piano waltz' },
  }), { message: stopBeforeCredentials });
  const reopened = await send({ type: 'request', id: 'reopen', method: 'projects.open', input: { projectId } });
  assert.deepEqual(reopened.runs, []);
  await send({ type: 'request', id: 'close', method: '__close' });
  console.log('Desktop service opened a score, loaded the model and composition modules, and closed.');
} finally {
  port1.close();
  port2.close();
}
