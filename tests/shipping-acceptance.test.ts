import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {summarize, template} from '../qa/tools/shipping-acceptance.js';

const sha='051764908f3c30292a90d0695300b47508e94b4a';
const root=path.resolve(__dirname,'..');
const cli=(args:string[],input?:string)=>spawnSync(process.execPath,
  ['--import','tsx','qa/tools/shipping-acceptance.ts',...args],{cwd:root,input,encoding:'utf8',timeout:20000});
const clean=<T>(fn:(dir:string)=>T)=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'shipping-acceptance-'));
  try {return fn(dir);} finally {rmSync(dir,{force:true,recursive:true});}
};

function markAll(evidence:'manual-real'|'offline-fixture'){
  const report=template(evidence);
  report.testedOn='2027-01-01'; report.commit=sha; report.platform='windows';
  for(const {checks,attachmentMode} of Object.values(summarize(report).routes)){
    assert.ok(Object.keys(checks).length>0);
    assert.notEqual(attachmentMode,'not-delivered');
  }
  const expected=summarize(report).routes;
  for(const id of Object.keys(expected) as Array<keyof typeof expected>){
    const row=report.routes[id];
    row.gate='approved'; row.elapsedMs=1299; row.replyCount=1;
    row.observedAttachmentMode=expected[id].attachmentMode;
    for(const k of Object.keys(row.checks) as Array<keyof typeof row.checks>) row.checks[k]='pass';
  }
  return report;
}

test('acceptance template explicitly leaves seven real routes untested and labels sources',()=>{
  const t=cli(['template']);
  assert.equal(t.status,0,t.stderr);
  assert.deepEqual(JSON.parse(t.stdout),template());
  const r=cli(['report','-'],t.stdout);
  assert.equal(r.status,0,r.stderr);
  const report=JSON.parse(r.stdout) as ReturnType<typeof summarize>;
  assert.equal(report.evidence,'manual-real');
  assert.equal(report.realComplete,false);
  assert.deepEqual(report.counts,{untested:7,partial:0,pass:0,fail:0});
  assert.equal(report.routes.cli.expectedSuffix,'（CLI）');
  assert.equal(report.routes.openaiApi.expectedSuffixEn,' (API)');
  assert.equal(report.routes.doubaoWeb.expectedSuffix,'（网页版）');
  assert.equal(report.routes.deepseekWeb.expectedSuffixEn,' (Web)');
  assert.equal(report.routes.doubaoDesktopWork.expectedSuffix,'（桌面版）');
  assert.equal(report.routes.gatewayReview.expectedSuffix,'（CLI）');
  assert.equal(report.routes.gatewayAuto.attachmentMode,'text-only');
  for(const row of Object.values(report.routes)){
    assert.equal(row.elapsedMs,null);
    assert.equal(row.replyCount,null);
    assert.ok(Object.values(row.checks).every(x=>x==='untested'));
  }
  assert.equal(cli(['check','-'],t.stdout).status,1);
});

test('acceptance check separates a complete fixture matrix from a real self-attestation',()=>{
  const t=cli(['template','--fixture']);
  assert.equal(t.status,0,t.stderr);
  assert.deepEqual(JSON.parse(t.stdout),template('offline-fixture'));
  const fixture=cli(['check','-'],JSON.stringify(markAll('offline-fixture')));
  assert.equal(fixture.status,1,fixture.stderr);
  assert.equal(JSON.parse(fixture.stdout).realComplete,false);
  assert.equal(JSON.parse(fixture.stdout).counts.pass,7);

  // A dummy self-attestation exercises the format only. It is not a live run.
  const manual=cli(['check','-'],JSON.stringify(markAll('manual-real')));
  assert.equal(manual.status,0,manual.stderr);
  assert.equal(JSON.parse(manual.stdout).realComplete,true);
});

test('acceptance tracks partial, failed and blocked cases separately',()=>{
  const r=template();
  r.testedOn='2027-01-01'; r.commit=sha; r.platform='windows';
  Object.assign(r.routes.cli,{gate:'approved',elapsedMs:1199,replyCount:1});
  r.routes.cli.checks.isolatedReply='pass';
  Object.assign(r.routes.gatewayReview,{gate:'approved',elapsedMs:3002,failureCategory:'quotaOrRateLimit'});
  r.routes.gatewayReview.checks.connection='fail';
  r.routes.doubaoWeb.gate='declined';
  r.routes.deepseekWeb.gate='unsupported';
  r.routes.openaiApi.gate='notConfigured';
  const out=summarize(r);
  assert.deepEqual(out.counts,{untested:5,partial:1,pass:0,fail:1});
  assert.equal(out.routes.gatewayReview.failureCategory,'quotaOrRateLimit');
  assert.equal(out.routes.gatewayReview.replyCount,null);
  assert.equal(out.routes.doubaoWeb.status,'untested');
  assert.equal(out.routes.cli.elapsedMs,1199);
  assert.equal(out.routes.cli.replyCount,1);
});

test('acceptance rejects inconsistent, unauthorized, and torn observations',()=>{
  const r=template();
  r.routes.cli.checks.isolatedReply='pass';
  assert.throws(()=>summarize(r),/approved gate/);
  r.routes.cli.gate='approved';
  assert.throws(()=>summarize(r),/testedOn, commit and platform/);
  r.testedOn='2027-02-29';
  assert.throws(()=>summarize(r),/testedOn/);
  r.testedOn='2027-01-01'; r.commit=sha; r.platform='windows'; r.routes.cli.elapsedMs=1200;
  assert.throws(()=>summarize(r),/exactly one reply/);
  r.routes.cli.replyCount=2;
  assert.throws(()=>summarize(r),/exactly one reply/);
  r.routes.cli.replyCount=1;
  r.routes.cli.checks.attachmentDelivery='pass';
  r.routes.cli.observedAttachmentMode='text-only';
  assert.throws(()=>summarize(r),/expected attachment mode/);
  r.routes.cli.observedAttachmentMode='local-copies-and-text';
  r.routes.cli.checks.guardedWrite='fail';
  assert.throws(()=>summarize(r),/failureCategory/);
  r.routes.cli.failureCategory='writeGuard';
  r.routes.cli.elapsedMs=Infinity;
  assert.throws(()=>summarize(r),/elapsedMs/);
  r.routes.cli.elapsedMs=1200;
  assert.equal(summarize(r).routes.cli.status,'fail');
  const full=markAll('manual-real');
  full.platform='linux';
  assert.throws(()=>summarize(full),/Windows host/);
  delete full.routes.cli.checks.connection;
  assert.throws(()=>summarize(full),/cli.checks/);
});

test('acceptance CLI does not echo secret fields, values, invalid JSON or file paths',()=>{
  const secret='DUMMY-PRIVATE-NEVER-PRINT';
  const valid=template();
  const attempts=[
    JSON.stringify({...valid,[secret]:secret}),
    JSON.stringify({...valid,commit:secret}),
    JSON.stringify({...valid,routes:{...valid.routes,cli:{...valid.routes.cli,failureCategory:secret}}}),
    JSON.stringify({...valid,routes:{...valid.routes,cli:{...valid.routes.cli,checks:{...valid.routes.cli.checks,guardedWrite:secret}}}}),
    `not-json ${secret}`,
  ];
  for(const input of attempts){
    const r=cli(['report','-'],input);
    assert.equal(r.status,2,r.stderr);
    assert.equal(r.stdout,'');
    assert.ok(!r.stderr.includes(secret));
  }
  const missing=cli(['report',path.join(os.tmpdir(),secret)]);
  assert.equal(missing.status,2);
  assert.ok(!missing.stderr.includes(secret));
});

test('acceptance CLI reads bounded UTF-8 ledger files including a PowerShell BOM',()=>clean(dir=>{
  const file=path.join(dir,'report.json');
  writeFileSync(file,'\uFEFF'+JSON.stringify(template()));
  const r=cli(['report',file]);
  assert.equal(r.status,0,r.stderr);
  assert.equal(JSON.parse(r.stdout).counts.untested,7);
  writeFileSync(file,' '.repeat(16 * 1024+1));
  const huge=cli(['report',file]);
  assert.equal(huge.status,2);
  assert.match(huge.stderr,/exceeds 16 KiB/);
  assert.equal(huge.stdout,'');
}));

test('acceptance stage copies only fixed inputs and refuses existing destinations',()=>clean(dir=>{
  const fixture=path.join(root,'tests/fixtures/shipping-v1');
  const destination=path.join(dir,'local sample');
  const r=cli(['stage',destination]);
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/No task was sent/);
  assert.deepEqual(readdirSync(destination).sort(),['badge.png','orders.csv','rules.docx','task.txt','workspace']);
  assert.deepEqual(readdirSync(path.join(destination,'workspace')),['src']);
  for(const file of ['badge.png','orders.csv','rules.docx','task.txt','workspace/src/fee.json','workspace/src/banner.json'])
    assert.deepEqual(readFileSync(path.join(destination,file)),readFileSync(path.join(fixture,file)));
  writeFileSync(path.join(destination,'task.txt'),'retain');
  const again=cli(['stage',destination]);
  assert.equal(again.status,2);
  assert.ok(!again.stderr.includes(destination));
  assert.equal(readFileSync(path.join(destination,'task.txt'),'utf8'),'retain');
}));
