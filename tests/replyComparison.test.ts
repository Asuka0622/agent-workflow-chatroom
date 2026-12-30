import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage } from '../shared/types';
import { prepareMerge, plausibleMerge, appendPassage, comparableReplies, comparisonPair } from '../src/replyComparison';

const a = { id:'a', senderId:'one', content:'answer', role:'assistant', status:'done' } as ChatMessage;
const b = { ...a, id:'b' };
const c = { ...a, id:'c', senderId:'two' };

test('comparison starts with current tab and prefers a different member', () => {
  assert.deepEqual(comparisonPair([a,b,c],'b'), ['b','c']);
  assert.deepEqual(comparisonPair([a,b,c],'missing'), ['a','c']);
  assert.deepEqual(comparisonPair([a,b]), ['a','b']);
  assert.equal(comparisonPair([a]), null);
});
test('only completed, visible text replies can be compared', () => {
  assert.deepEqual(comparableReplies([a, {...b, retracted:true}, {...b,status:'error'},
    {...b,status:'streaming'}, {...b,content:' '}, {...b,role:'user'}, c]), [a,c]);
});

test('merge preserves edits, paragraph order and existing blank lines', () => {
  assert.equal(appendPassage('', '  甲 '), '甲');
  assert.equal(appendPassage('甲', '乙'), '甲\n\n乙');
  assert.equal(appendPassage('手写\n', '乙'), '手写\n\n乙');
  assert.equal(appendPassage('手写\n\n', '乙'), '手写\n\n乙');
  assert.equal(appendPassage('手写', '  '), '手写');
});

test('merge removes identical paragraphs without editing structured text', () => {
  assert.deepEqual(prepareMerge('甲\n\n乙\n\n甲'), {body:'甲\n\n乙',structured:false,removed:1});
  assert.equal(prepareMerge('| A | B |').structured,true);
  assert.equal(prepareMerge('~~~js\nfoo()\n~~~').structured,true);
});
test('merge rejects changed dates, missing links and drastic cuts', () => {
  assert.equal(plausibleMerge('交付 12 份。','共交付 21 份。'),false);
  assert.equal(plausibleMerge('参考 https://demo.test','参考 https://other.test'),false);
  assert.equal(plausibleMerge('请先核对所有交付内容','核对'),false);
  assert.equal(plausibleMerge('交付 12 份。','共交付 12 份。'),true);
});

test('a model echoing the final sentence must not replace a clean draft', () => {
  const source = '然后把问题按出现次数排序。优先修复最常见的操作障碍。';
  assert.equal(plausibleMerge(source, source + '\n\n优先修复最常见的操作障碍。'),false);
});
