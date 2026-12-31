// Optional, real browser acceptance; same isolated fixture and input variables as docs/browser-smoke.md.
// npm run test:browser (after a production build and pinned browser setup)
import assert from 'node:assert/strict';
import test from 'node:test';
import { withBrowserFixture } from '../qa/tools/browser-fixture.mjs';

const row = (id, role, content, extra = {}) => ({
  id, role, status: 'done', senderId: role, senderName: role, logs: [], content,
  accentColor: '#334455', createdAt: '2026-01-01T00:00:00Z', ...extra,
});
const messages = Array.from({ length: 3999 }, (_, i) => row('u' + i, 'user', 'History fixture row ' + i));
messages.splice(8, 0,
  row('a1', 'assistant', 'First grouped reply', { replyTo: 'u7', senderId: 'one' }),
  row('a2', 'assistant', 'Unique grouped needle deep in the transcript', { replyTo: 'u7', senderId: 'two' }));

test('4,000 groups: real initial DOM, anchored paging, full-history find, grouped replies, bookmarks and latest', { timeout: 75_000 }, async t => {
  await withBrowserFixture(t, async ({ origin, newContext, calls }) => {
    const context = await newContext({ width: 1440, height: 900 });
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('ag_reply_group_all', '0');
      localStorage.setItem('app_locale', 'en');
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const feed = page.locator('#conversation-feed');
    const rows = feed.locator('[data-chat-id]');
    await rows.last().waitFor();
    assert.equal(await rows.count(), 80);
    assert.equal(await rows.last().getAttribute('data-chat-id'), 'u3998');
    const overlapId = await rows.first().getAttribute('data-chat-id');
    const earlier = feed.getByRole('button', { name: /Show earlier history/ });
    await earlier.scrollIntoViewIfNeeded();
    const offset = element => element.getBoundingClientRect().top - element.closest('#conversation-feed').getBoundingClientRect().top;
    const overlap = feed.locator('[data-chat-id="' + overlapId + '"]');
    const before = await overlap.evaluate(offset);
    await earlier.focus();
    await earlier.press('Enter');
    await feed.getByRole('button', { name: /Show newer history/ }).waitFor();
    const after = await overlap.evaluate(offset);
    assert.ok(Math.abs(before - after) <= 3, 'previous page preserves its overlap anchor (' + before + ' -> ' + after + ')');
    assert.equal(await rows.count(), 80);
    assert.notEqual(await rows.last().getAttribute('data-chat-id'), 'u3998');
    assert.equal(await overlap.evaluate(el => document.activeElement === el), true, 'keyboard focus lands on the shared boundary');

    await page.keyboard.press('Control+f');
    const search = page.getByRole('textbox', { name: 'Find messages' });
    await search.fill('Unique grouped needle');
    const match = feed.locator('[data-chat-id="a2"][data-find-active="true"]');
    await match.waitFor();
    assert.ok(await match.isVisible(), 'a match outside the first page mounts its group and correct tab');
    assert.equal(await rows.count(), 80, 'tabs show only the selected reply in a group');
    await match.getByRole('button', { name: 'Bookmark message' }).click();
    await search.fill('');
    await page.getByRole('button', { name: 'Bookmarks only' }).click();
    await match.waitFor();
    await search.press('Escape');
    const resume = page.locator('.feed-return button');
    await resume.click();
    await feed.locator('[data-chat-id="u3998"]').waitFor();
    assert.equal(await rows.count(), 80);
    assert.equal(await feed.locator('[data-chat-id="a2"]').count(), 0);
    await page.waitForFunction(() => {
      const el = document.getElementById('conversation-feed');
      return el && el.scrollHeight - el.clientHeight - el.scrollTop <= 8;
    });
    assert.deepEqual(calls, [], 'browsing history must not call a provider');
    t.diagnostic('4,001 messages / 4,000 groups: 80 initial DOM message rows, 80 on prior page; search mounted bookmarked grouped reply and returned to tail.');
    await context.close();
  }, { seed: { title: 'Offline history fixture', messages } });
});
