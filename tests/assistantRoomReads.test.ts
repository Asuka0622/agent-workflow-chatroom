import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { ChatMessage, WorkflowRun } from '../shared/types.js';
import { loadAssistant } from '../server/assistant.js';
import { startServer } from '../server/index.js';
import { deleteRun, saveRun } from '../server/store.js';

test('real room list and assistant timer: 4,400 messages, no idle snapshot reads, watch-only reads are scoped', async t => {
  const dataDir = process.env.AGENT_WORKFLOW_DATA_DIR!;
  const stamp = '2026-01-01T00:00:00Z';
  const rooms = Array.from({ length: 4 }, (_, n): WorkflowRun => {
    const id = 'room_perf_' + n;
    const messages = Array.from({ length: 1100 }, (_, i): ChatMessage => ({
      id: id + '_' + i, senderId: 'human', senderName: 'human', accentColor: '', role: 'user', status: 'done',
      content: 'history row ' + i + ' ' + 'history-fixture '.repeat(16), logs: [], createdAt: stamp,
    }));
    return { id, title: id, requirement: '', repoPath: tmpRoot, branchName: 'main', executionMode: 'mock',
      autoMergeEnabled: false, autoDeployEnabled: false, checkCommand: '', deployCommand: '', status: 'idle',
      createdAt: stamp, updatedAt: stamp, nodes: {}, messages, events: [] };
  });
  rooms.forEach(saveRun);

  const reads: string[] = [];
  let bytes = 0;
  const dir = path.join(dataDir, 'runs') + path.sep;
  t.mock.method(fs, 'readFileSync', new Proxy(fs.readFileSync, {
    apply(fn, receiver, args) {
      const data = Reflect.apply(fn, receiver, args);
      if (typeof args[0] === 'string' && args[0].startsWith(dir) && path.basename(args[0]) === 'run.json') {
        reads.push(path.basename(path.dirname(args[0])));
        bytes += Buffer.byteLength(data);
      }
      return data;
    },
  }));
  const assistantFile = path.join(dataDir, 'assistant.json');
  let writes = 0;
  t.mock.method(fs, 'writeFileSync', new Proxy(fs.writeFileSync, {
    apply(fn, receiver, args) {
      if (args[0] === assistantFile) writes++;
      return Reflect.apply(fn, receiver, args);
    },
  }));
  // Exercise the production timer wiring without waiting a real minute or depending on machine speed.
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date(2026, 5, 2, 12).getTime() });
  const service = await startServer({ port: 0, dataDir });
  t.after(() => service.close());
  const response = await fetch('http://127.0.0.1:' + service.port + '/api/runs');
  assert.equal(response.status, 200);
  const { runs } = await response.json() as { runs: WorkflowRun[] };
  assert.equal(runs.length, rooms.length);
  for (const room of rooms) {
    assert.deepEqual(runs.find(run => run.id === room.id)?.messages, room.messages, 'no paging or truncation');
  }
  assert.deepEqual(reads.sort(), rooms.map(room => room.id), 'one validated snapshot per cold room');
  const oneList = bytes;
  reads.length = 0;
  bytes = 0;
  const tick = async () => { t.mock.timers.tick(5000); await nextTurn(); };
  for (let i = 0; i < 12; i++) await tick();
  assert.deepEqual(reads, [], 'no watches or schedules for one minute');
  assert.equal(bytes, 0);

  const state = loadAssistant();
  const now = new Date();
  const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  state.schedules = [{ id: 'daily', time: '00:00', lastRunDate: today, task: 'already ran today', createdAt: stamp }];
  const save = () => fs.writeFileSync(assistantFile, JSON.stringify(state));
  save();
  await tick();
  assert.deepEqual(reads, [], 'an existing but not due schedule should not load any rooms');
  state.schedules = [];

  const watch = { id: 'w', roomId: rooms[2].id, roomTitle: rooms[2].title, watchFor: 'error' as const, since: stamp, createdAt: stamp };
  state.watches = [watch, { ...watch, id: 'w2' }, { ...watch, id: 'gone', roomId: 'missing', roomTitle: 'gone' }];
  save();
  await tick();
  assert.deepEqual(reads, [watch.roomId], 'read only the watched room, once even for two watches');
  assert.deepEqual(loadAssistant().watches.map(w => w.id), ['w', 'w2'], 'absent rooms still remove their watches');
  assert.ok(loadAssistant().turns.some(turn => turn.content.includes('gone')), 'the user still gets the missing-room notice');
  t.diagnostic('cold list: 4 snapshot reads / ' + oneList + ' bytes; 12 idle ticks: 0; watching 1 of 4: ' + bytes + ' bytes.');
  writes = 0;
  await tick();
  assert.equal(writes, 0, 'an unchanged watch must not rewrite the whole assistant conversation');

  state.watches = [{ ...watch, watchFor: 'approval', approvalSeen: true }];
  save();
  writes = 0;
  await tick();
  assert.equal(writes, 1, 'leaving approval must still save the reset even without a new notice');
  assert.equal(loadAssistant().watches[0].approvalSeen, false);
  // An external deletion must not leave a watch alive merely because the room was in the engine cache.
  deleteRun(watch.roomId);
  await tick();
  assert.deepEqual(loadAssistant().watches, []);

});
