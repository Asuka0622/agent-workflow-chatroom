// A disposable production server + real headless browser for offline acceptance.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { currentBuild, sourceFingerprint } from '../../scripts/launcher-utils.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const qaRequire = createRequire(new URL('../browser/package.json', import.meta.url));
const model = 'QA Offline Model';
export const sent = {
  first: 'Offline browser first turn',
  fail: 'Offline browser upstream failure',
  second: 'Offline browser second room',
};
export const replies = {
  first: 'Fixture reply in the first room.',
  fail: 'Fixture upstream unavailable.',
  second: 'Fixture reply in the second room.',
};

function loopbackOrigin(server) {
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return 'http://127.0.0.1:' + address.port;
}

async function fixtureProvider() {
  const calls = [];
  const anomalies = [];
  const commands = Object.values(sent);
  const server = createServer(async (req, res) => {
    const json = (status, payload) => res.writeHead(status, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(payload));
    try {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization) {
        throw new Error('unexpected fixture API method, path, or authorization');
      }
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 32 * 1024) throw new Error('oversized fixture API request');
        chunks.push(chunk);
      }
      const { model: requestedModel, messages } = JSON.parse(Buffer.concat(chunks).toString());
      const payload = JSON.stringify(messages?.at(-1)?.content ?? '');
      // The composer includes conversation history; the most recent known marker wins.
      const command = commands.reduce((latest, text) => payload.lastIndexOf(text) > payload.lastIndexOf(latest) ? text : latest,
        commands[0]);
      if (requestedModel !== 'qa-fixture' || !payload.includes(command)) {
        throw new Error('unexpected fixture model or prompt');
      }
      calls.push(command);
      if (command === sent.fail) return json(503, { error: replies.fail });
      return json(200, { choices: [{ message: { content: command === sent.first ? replies.first : replies.second } }] });
    } catch (err) {
      anomalies.push(err.message);
      json(400, { error: 'Unexpected browser fixture request' });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, origin: loopbackOrigin(server), calls, anomalies };
}

async function startApp(temp, modelOrigin, seed) {
  const home = path.join(temp, 'home');
  const data = path.join(temp, 'data');
  const workspace = path.join(temp, 'workspace');
  const bin = path.join(temp, 'empty-bin');
  await Promise.all([home, data, workspace, bin].map(dir => mkdir(dir)));
  await writeFile(path.join(data, 'providers.json'), JSON.stringify([{
    id: 'qa-browser-fixture', name: model, shortName: model, displayNameOverride: model,
    command: '', args: [], inputMode: 'stdin', modelFlag: '', model: 'qa-fixture',
    accentColor: '#2277cc', timeoutSec: 5, forceMock: false,
    connectionType: 'openai_api', apiBaseUrl: modelOrigin + '/v1',
  }]));
  const entry = path.join(root, 'dist-server', 'server', 'index.js');
  const dist = path.join(root, 'dist');
  const seedSource = seed ? `
const { engine } = require(${JSON.stringify(path.join(path.dirname(entry), 'engine.js'))});
const { saveRun } = require(${JSON.stringify(path.join(path.dirname(entry), 'store.js'))});
const seeded = engine.createAndStartRun({
  title: ${JSON.stringify(seed.title)}, repoPath: process.cwd(), executionMode: 'real', startWorkflow: false,
});
seeded.messages = ${JSON.stringify(seed.messages)};
saveRun(seeded);
` : '';
  const launch = path.join(temp, 'launch.cjs');
  // Use the same compiled startServer entry as the CLI, but point it at the fixture
  // and production assets explicitly so cwd cannot resolve to the real checkout.
  await writeFile(launch, `
const originalFetch = globalThis.fetch;
const upstream = ${JSON.stringify(modelOrigin)};
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.origin !== upstream) throw new Error('Blocked non-fixture request in browser acceptance');
  return originalFetch(input, { ...init, redirect: 'error' });
};
const { startServer } = require(${JSON.stringify(entry)});
const { initializePackagedWorkspace } = require(${JSON.stringify(path.join(path.dirname(entry), 'defaultWorkspace.js'))});
initializePackagedWorkspace(${JSON.stringify(home)});
${seedSource}
startServer({ distDir: ${JSON.stringify(dist)}, host: '127.0.0.1', port: 0 })
  .then(({port}) => console.log('BROWSER_SMOKE_READY=' + port))
  .catch(error => { console.error(error.message); process.exitCode = 1; });
`);
  const child = spawn(process.execPath, [launch], {
    cwd: workspace, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      SystemRoot: process.env.SystemRoot ?? '', WINDIR: process.env.WINDIR ?? '',
      PATH: bin, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
      TMPDIR: temp, TEMP: temp, TMP: temp,
      AGENT_WORKFLOW_DATA_DIR: data, CHATROOM_BRIDGE_DIR: path.join(temp, 'bridge'),
    },
  });
  let stderr = '';
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-4000); });
  const lines = createInterface({ input: child.stdout });
  const exit = new Promise(resolve => child.once('close', resolve));
  async function stop() {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  }
  try {
    const port = await new Promise((resolve, reject) => {
      const ready = /^BROWSER_SMOKE_READY=(\d+)$/;
      const timer = setTimeout(() => done(new Error('Timed out starting the production server')), 10_000);
      function onError(err) { done(err); }
      function onExit() { done(new Error('Production server exited before readiness')); }
      function onLine(line) {
        const match = ready.exec(line);
        if (match) done(null, Number(match[1]));
      }
      function done(err, value) {
        clearTimeout(timer);
        child.off('error', onError);
        child.off('close', onExit);
        lines.off('line', onLine);
        if (err) reject(err);
        else resolve(value);
      }
      child.once('error', onError);
      child.once('close', onExit);
      lines.on('line', onLine);
    });
    return { origin: 'http://127.0.0.1:' + port, data, stop, stderr: () => stderr };
  } catch (err) {
    await stop();
    throw new Error(err.message + '\n' + stderr, { cause: err });
  }
}

export async function withBrowserFixture(t, fn, { seed } = {}) {
  const moduleSpec = process.env.RINNE_PLAYWRIGHT_MODULE;
  const browserPath = process.env.RINNE_CHROMIUM_PATH;
  assert.ok(currentBuild(sourceFingerprint(root), root), 'Production build missing or stale; run npm run build.');
  let chromium;
  try {
    ({ chromium } = moduleSpec
      ? await import(pathToFileURL(path.resolve(moduleSpec)).href)
      : qaRequire('./node_modules/playwright'));
  } catch (err) {
    throw new Error('Playwright is required. Run npm ci --prefix qa/browser --ignore-scripts. See docs/browser-smoke.md.', { cause: err });
  }

  const temp = await mkdtemp(path.join(os.tmpdir(), 'rinne-browser-smoke-'));
  let browser;
  let app;
  let provider;
  try {
    provider = await fixtureProvider();
    app = await startApp(temp, provider.origin, seed);
    browser = await chromium.launch({ headless: true, executablePath: browserPath || undefined, timeout: 12_000 });
    t.diagnostic(`Chromium ${browser.version()} (${browserPath ? 'executable override' : 'Playwright-managed browser'})`);
    const failures = [];
    async function newContext(viewport) {
      const context = await browser.newContext({
        viewport, locale: 'zh-CN', serviceWorkers: 'block',
      });
      // Fail on external browser requests instead of letting a changed app contact a third party.
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === app.origin && url.protocol === 'http:') return route.continue();
        failures.push('Unexpected non-fixture browser request to ' + url.origin);
        return route.abort('blockedbyclient');
      });
      context.on('page', page => {
        page.on('pageerror', err => failures.push('Page error: ' + err.message));
        page.on('console', message => {
          if (message.type() === 'error') failures.push('Console error: ' + message.text());
        });
        page.on('requestfailed', request => {
          const reason = request.failure()?.errorText;
          // Reload, navigation and closing a context intentionally cancel long-lived SSE.
          if (reason === 'net::ERR_ABORTED' && /\/stream(?:\?|$)/.test(request.url())) return;
          failures.push('Request failure: ' + request.url() + ' ' + reason);
        });
        page.on('response', response => {
          if (response.status() >= 400) failures.push('HTTP ' + response.status() + ' ' + response.url());
        });
        page.setDefaultTimeout(7_000);
      });
      return context;
    }
    await fn({ origin: app.origin, data: app.data, newContext, calls: provider.calls, model });
    assert.deepEqual(provider.anomalies, [], 'offline fixture provider received unexpected calls');
    assert.deepEqual(failures, [], 'browser console, network and JavaScript errors');
  } catch (err) {
    if (app?.stderr().trim()) t.diagnostic(app.stderr().trim());
    throw err;
  } finally {
    await browser?.close();
    await app?.stop();
    if (provider) {
      const closed = once(provider.server, 'close');
      provider.server.close();
      provider.server.closeAllConnections();
      await closed;
    }
    await rm(temp, { recursive: true, force: true });
  }
}
