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

test('local ranker keeps late blockers and requests in source order',()=>{
  const preface='好的，我先看看。下面给你介绍具体的执行过程。'.repeat(9);
  const text=preface+'文档导出成功。仍有两项测试失败。请确认是否回滚。';
  const brief=extractReplyBrief(text);
  assert.equal(brief.summary,'文档导出成功。\n仍有两项测试失败。\n请确认是否回滚。');
  assert.ok(extractReplyBrief(text,false).summary.startsWith('好的'));
  assert.equal(extractReplyBrief(preface+'豆包未发送本条消息。请先完成真人验证。').summary,'豆包未发送本条消息。\n请先完成真人验证。');
  assert.equal(extractReplyBrief(preface+'The upload failed. Please confirm the new account.').summary,'The upload failed.\nPlease confirm the new account.');
});
test('brief does not treat code as results or repeat identical statements',()=>{
  const reply=['背景说明','执行过程','~~~','~~~','已修复登录问题。','已修复登录问题。'].join('\n');
  const brief=extractReplyBrief(reply+'\n'+String.fromCharCode(96).repeat(3)+'\n发送失败。\n'+String.fromCharCode(96).repeat(3));
  assert.equal(brief.summary,'已修复登录问题。');
});
