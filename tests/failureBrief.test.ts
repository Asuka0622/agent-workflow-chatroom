import test from 'node:test';
import assert from 'node:assert/strict';
import {latestFailures,failureBrief} from '../src/failureBrief.js';
const content='CLI exit 1\n{"api_error_status":403} Request blocked before it reached Anthropic\'s API (HTTP 403)';
test('network refusal is distinct from authentication',()=>{
  assert.equal(failureBrief(content).label,'网络受限');
  assert.equal(failureBrief('HTTP 403').label,'访问被拒');
  assert.equal(failureBrief('HTTP 401').label,'认证失败');
});
test('latest assistant state supersedes older failures per provider',()=>{
  const m={role:'assistant',status:'error',senderId:'claude',content} as const;
  assert.equal(latestFailures([m,{...m,senderId:'other',status:'done'}]).get('claude'),'网络受限');
  for(const status of ['streaming','done'] as const)assert.equal(latestFailures([m,{...m,status}]).size,0);
});