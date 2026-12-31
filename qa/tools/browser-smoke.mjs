// npm run test:browser (after a production build and pinned browser setup)
import assert from 'node:assert/strict';
import test from 'node:test';
import { replies, sent, withBrowserFixture } from './browser-fixture.mjs';

test('production Chromium smoke: rooms, reply, recovery, canvas and settings', { timeout: 65_000 }, async t => {
  await withBrowserFixture(t, async ({ origin, newContext, calls, model }) => {
    const context = await newContext({ width: 1440, height: 980 });
    const page = await context.newPage();
    const chunks = new Set();
    page.on('response', response => {
      const file = new URL(response.url()).pathname.split('/').at(-1);
      if (/\.js$/.test(file) && response.ok()) chunks.add(file);
    });
    const chat = page.getByRole('textbox', { name: '消息输入框' });
    const room = name => page.getByTitle(name, { exact: true }).and(page.locator('.thread-open'));
    async function renameRoom(title) {
      const active = page.locator('.thread-open[aria-current=true]');
      await active.press('F2');
      const input = page.getByRole('textbox', { name: '会话名称' });
      await input.fill(title);
      await input.press('Enter');
      await room(title).waitFor();
    }
    async function send(text) {
      await chat.fill(text);
      await page.getByRole('button', { name: '发送给 ' + model + '（API）', exact: true }).click();
    }
    const firstCall = page.getByRole('dialog', { name: '这个会话第一次真实调用模型' });
    const homepage = await page.goto(origin, { waitUntil: 'domcontentloaded' });
    assert.equal(homepage?.status(), 200);
    assert.equal(page.url(), origin + '/');
    await chat.waitFor();
    assert.equal(await page.title(), 'Multi-Agent 本地订阅工作流编排器');
    await page.locator('.thread-open[aria-current=true]').waitFor();
    const health = await (await context.request.get(origin + '/api/health')).json();
    const { runs } = await (await context.request.get(origin + '/api/runs')).json();
    assert.notEqual(health.cwd, health.defaultWorkspace, 'fixture separates launcher and workspace directories');
    assert.equal(runs.length, 1);
    assert.equal(runs[0].repoPath, health.defaultWorkspace, 'first room must not use launcher cwd');
    assert.equal([...chunks].some(file => /WorkflowTemplateCanvas|xyflow-vendor/.test(file)), false);
    t.diagnostic('Loaded production shell and chat without deferred graph chunks');

    await send(sent.first);
    await firstCall.waitFor();
    assert.deepEqual(calls, []);
    await firstCall.getByRole('button', { name: '先不发', exact: true }).click();
    assert.equal(await chat.inputValue(), sent.first);
    assert.deepEqual(calls, []);
    await send(sent.first);
    await firstCall.getByRole('button', { name: '确认发送', exact: true }).click();
    await page.getByText(replies.first, { exact: true }).waitFor();
    assert.deepEqual(calls, [sent.first]);
    await renameRoom('QA room one');
    t.diagnostic('Sent first message through the real UI, production API and loopback model; renamed room');

    const error = page.locator('.studio-ai-content.is-error').first();
    const chatPath = origin + '/api/runs/*/chat';
    // Ensure a realistic transport ordering: the server starts a turn and returns
    // its initial JSON snapshot, then the browser sees final SSE before that JSON.
    // The error reply must not vanish when the older POST response is consumed.
    let release;
    let reject;
    const responseDelivered = new Promise((resolve, fail) => { release = resolve; reject = fail; });
    await page.route(chatPath, async route => {
      try {
        assert.equal(route.request().postDataJSON().content, sent.fail);
        const response = await route.fetch({ maxRedirects: 0, timeout: 6_000 });
        assert.ok(response.ok(), 'browser chat POST must return the initial run');
        const { run } = await response.json();
        assert.equal(run.status, 'running');
        assert.equal(run.messages.some(message => message.status === 'error'), false);
        await error.waitFor();
        assert.match(await error.innerText(), /503|失败/);
        await route.fulfill({ response });
        release();
      } catch (err) {
        await route.abort().catch(() => {});
        reject(err);
      }
    }, { times: 1 });
    await Promise.all([responseDelivered, send(sent.fail)]);
    await page.locator('.send-circle[aria-busy=false]').waitFor();
    assert.ok(await error.isVisible(), 'a late chat POST response must not replace the final error shown by SSE');
    assert.match(await error.innerText(), /503|失败/);
    assert.deepEqual(calls, [sent.first, sent.fail]);
    await page.getByRole('button', { name: '新建协作会话', exact: true }).click();
    await page.locator('.studio-thread-heading').getByText('新会话草稿', { exact: true }).waitFor();
    await send(sent.second);
    await firstCall.waitFor();
    assert.deepEqual(calls, [sent.first, sent.fail]);
    await firstCall.getByRole('button', { name: '确认发送', exact: true }).click();
    await page.getByText(replies.second, { exact: true }).waitFor();
    assert.deepEqual(calls, Object.values(sent));
    await renameRoom('QA room two');
    await room('QA room one').click();
    await page.getByText(replies.first, { exact: true }).waitFor();
    assert.equal(await page.getByText(replies.second, { exact: true }).count(), 0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await room('QA room one').click();
    await page.getByText(replies.first, { exact: true }).waitFor();
    await room('QA room two').click();
    await page.getByText(replies.second, { exact: true }).waitFor();
    assert.equal(await page.getByText(replies.first, { exact: true }).count(), 0);
    t.diagnostic('Rendered a deliberate upstream failure, sent again in a fresh room, and verified history after reload');

    await page.getByRole('button', { name: '画布', exact: true }).click();
    await page.locator('.react-flow__node').first().waitFor();
    const nodes = await page.locator('.react-flow__node').count();
    assert.ok(nodes >= 2);
    assert.ok([...chunks].some(file => file.startsWith('WorkflowTemplateCanvas-')));
    await page.getByRole('button', { name: '画布', exact: true }).click();
    await page.locator('.react-flow').waitFor({ state: 'hidden' });
    t.diagnostic('Opened and closed live visual canvas (' + nodes + ' rendered graph nodes)');

    await page.getByTitle('模型池（订阅 / API）', { exact: true }).click();
    const settings = page.getByRole('dialog', { name: '模型池' });
    await settings.waitFor();
    await settings.getByRole('button', { name: 'API 直连', exact: true }).click();
    const listed = settings.locator('.provider-card').filter({ hasText: model });
    await listed.getByText('已配置，非连通证明', { exact: true }).waitFor();
    await settings.getByRole('button', { name: '关闭', exact: true }).click();
    await settings.waitFor({ state: 'hidden' });
    t.diagnostic('Opened model settings and verified the offline API fixture is listed');

    const mobile = await newContext({ width: 390, height: 844 });
    const mobilePage = await mobile.newPage();
    await mobilePage.goto(origin, { waitUntil: 'domcontentloaded' });
    await mobilePage.getByRole('textbox', { name: '消息输入框' }).waitFor();
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    t.diagnostic('Loaded a narrow 390px viewport with a visible composer and no horizontal document overflow');
    // Leave browser contexts open for fixture-owned teardown, after assessing errors.
  });
});
