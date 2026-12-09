import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { extractReplyBrief } from '../shared/replyBrief.js';

describe('extractReplyBrief', () => {
  test('short natural chat replies are never collapsed', () => {
    const b = extractReplyBrief('好的，我已收到任务，马上开始处理！');
    assert.equal(b.shouldCollapse, false);
    assert.equal(b.summary, '好的，我已收到任务，马上开始处理！');
    assert.equal(b.codeBlocks, 0);
    assert.equal(b.hasTable, false);
  });

  test('long narrative replies collapse to a concise readable brief', () => {
    const text = `我的参赛稿（约150字）：

《补墙的人》
祖父修过的墙塌了。他每天清晨去补，新砖填旧缝。村里人笑他徒劳，他不辩，只说：“墙不是挡风的，是给我数日子的。”
后来他也走了。墙又裂开一道缝，缝里钻出一株杏树，春天开花，落满他砌的砖。
再没人补墙。可每年花开，路过的人都会停一下——原来我们修的一直不是墙，是让人愿意停下来的那一小会儿。`;
    const b = extractReplyBrief(text);
    assert.equal(b.shouldCollapse, true);
    assert.ok(b.summary.length <= 140);
    assert.match(b.summary, /补墙的人/);
    assert.equal(b.charCount, text.trim().length);
  });

  test('structured replies extract headings, code block counts, and table indicator', () => {
    const text = `## 根因分析
旧聊天室记录保留了已删除的临时工作区路径。

## 修改方案
\`\`\`ts
export const safe = true;
\`\`\`

| 项目 | 状态 |
| --- | --- |
| 预检 | 通过 |

## 验证结果
全部单测已通过。`;
    const b = extractReplyBrief(text);
    assert.equal(b.shouldCollapse, true);
    assert.deepEqual(b.headings, ['根因分析', '修改方案', '验证结果']);
    assert.equal(b.codeBlocks, 1);
    assert.equal(b.hasTable, true);
    assert.doesNotMatch(b.summary, /```/);
  });

  test('code-only replies produce a friendly code summary', () => {
    const text = '```typescript\nconst a = 1;\nconst b = 2;\n```';
    const b = extractReplyBrief(text);
    assert.equal(b.shouldCollapse, true);
    assert.equal(b.codeBlocks, 1);
    assert.match(b.summary, /typescript/);
  });
});
