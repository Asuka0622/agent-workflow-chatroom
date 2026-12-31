// Manual acceptance ledger. This tool never starts RINNE or calls a provider.
import {cpSync, mkdirSync, readSync, openSync, closeSync, fstatSync} from 'node:fs';
import path from 'node:path';
import {memberLabel, type MemberSource} from '../../shared/memberSource.js';

const attachmentModes = [
  'local-copies-and-text', 'local-copies', 'image-part-and-text',
  'extension-upload-and-text', 'text-only', 'not-delivered',
] as const;
const single = ['connection', 'sourceSuffix', 'attachmentDelivery', 'rulesResult', 'proposalScope', 'guardedWrite', 'isolatedReply'] as const;
const gateway = ['connection', 'sourceSuffix', 'memberScope', 'idempotentDispatch', 'disconnect'] as const;
const routes = {
  cli: {source:'cli', attachmentMode:'local-copies-and-text', checks:single},
  openaiApi: {source:'api', attachmentMode:'image-part-and-text', checks:single},
  doubaoWeb: {source:'web', attachmentMode:'extension-upload-and-text', checks:single},
  deepseekWeb: {source:'web', attachmentMode:'extension-upload-and-text', checks:single},
  doubaoDesktopWork: {source:'desktop', attachmentMode:'local-copies', checks:single},
  gatewayReview: {source:'cli', attachmentMode:'text-only', checks:[...gateway, 'executionApproval', 'shareApproval']},
  gatewayAuto: {source:'cli', attachmentMode:'text-only', checks:[...gateway, 'automaticReply', 'desktopStillManual']},
} as const satisfies Record<string, {source:MemberSource; attachmentMode:typeof attachmentModes[number]; checks:readonly string[]}>;

type Route = keyof typeof routes;
const routeIds = Object.keys(routes) as Route[];
const evidenceKinds = ['manual-real', 'offline-fixture'] as const;
const gates = ['unchecked', 'declined', 'notConfigured', 'unsupported', 'approved'] as const;
const marks = ['untested', 'pass', 'fail'] as const;
const hostPlatforms = ['windows', 'macos', 'linux'] as const;
const failureCategories = [
  'configuration', 'loginOrVerification', 'permission', 'quotaOrRateLimit', 'networkOrTunnel',
  'timeout', 'outcomeUnknown', 'attachment', 'modelOutput', 'routing', 'writeGuard', 'gatewayPolicy', 'other',
] as const;

type Evidence = typeof evidenceKinds[number];
type Check = typeof routes[Route]['checks'][number];
type Status = 'untested'|'partial'|'pass'|'fail';
type Row = {
  gate: typeof gates[number];
  elapsedMs: number|null;
  replyCount: number|null;
  observedAttachmentMode: typeof attachmentModes[number]|null;
  checks: Partial<Record<Check,typeof marks[number]>>;
  failureCategory: typeof failureCategories[number]|null;
};
type Report = {
  schemaVersion: 1;
  sample: 'shipping-v1';
  evidence: Evidence;
  testedOn: string|null;
  commit: string|null;
  platform: typeof hostPlatforms[number]|null;
  routes: Record<Route,Row>;
};

function byRoute<T>(map:(id:Route)=>T) {
  return Object.fromEntries(routeIds.map(id => [id,map(id)])) as Record<Route,T>;
}

export function template(evidence:Evidence='manual-real'):Report {
  return {
    schemaVersion:1, sample:'shipping-v1', evidence, testedOn:null, commit:null, platform:null,
    routes:byRoute(id=>({gate:'unchecked',elapsedMs:null,replyCount:null,observedAttachmentMode:null,checks:Object.fromEntries(routes[id].checks.map(k=>[k,'untested'])),failureCategory:null})),
  };
}

class LedgerError extends Error {}

function invalid(field:string):never {
  // The field names in errors are schema constants, never submitted values or keys.
  throw new LedgerError('Invalid acceptance report: '+field);
}
function shape(value:unknown, keys:readonly string[], field:string):Record<string,unknown> {
  if (!value || typeof value!=='object' || Array.isArray(value)
    || Object.keys(value).length!==keys.length || !keys.every(k=>Object.hasOwn(value,k))) invalid(field);
  return value as Record<string,unknown>;
}
function oneOf<T extends string>(value:unknown, values:readonly T[], field:string):T {
  if (typeof value==='string' && values.includes(value as T)) return value as T;
  return invalid(field);
}

export function summarize(value:unknown) {
  const raw=shape(value,['schemaVersion','sample','evidence','testedOn','commit','platform','routes'],'top-level fields');
  if (raw.schemaVersion!==1 || raw.sample!=='shipping-v1') invalid('schemaVersion/sample');
  const evidence=oneOf(raw.evidence,evidenceKinds,'evidence');
  const {testedOn,commit}=raw;
  if (testedOn!==null && (typeof testedOn!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(testedOn)
    || !Number.isFinite(Date.parse(testedOn)) || new Date(testedOn).toISOString().slice(0,10)!==testedOn)) invalid('testedOn');
  if (commit!==null && (typeof commit!=='string' || !/^[0-9a-f]{40}$/.test(commit))) invalid('commit');
  const platform=raw.platform===null ? null : oneOf(raw.platform,hostPlatforms,'platform');
  const ledger=shape(raw.routes,routeIds,'routes');
  const counts:Record<Status,number>={untested:0,partial:0,pass:0,fail:0};

  const rows=byRoute(id=>{
    const route=routes[id];
    const row=shape(ledger[id],['gate','elapsedMs','replyCount','observedAttachmentMode','checks','failureCategory'],id);
    const gate=oneOf(row.gate,gates,id+'.gate');
    const rawChecks=shape(row.checks,route.checks,id+'.checks');
    const checks=Object.fromEntries(route.checks.map(k=>[k,oneOf(rawChecks[k],marks,id+'.'+k)]));
    const miss=Object.values(checks).filter(k=>k==='untested').length;
    const failed=Object.values(checks).includes('fail');
    const attempted=miss!==route.checks.length;
    const {elapsedMs,replyCount}=row;
    const observedAttachmentMode=row.observedAttachmentMode===null ? null
      : oneOf(row.observedAttachmentMode,attachmentModes,id+'.observedAttachmentMode');
    const failureCategory=row.failureCategory===null ? null : oneOf(row.failureCategory,failureCategories,id+'.failureCategory');
    if (attempted && gate!=='approved') invalid(id+' requires an approved gate before observations');
    if (attempted && evidence==='manual-real' && (!testedOn || !commit || !platform)) invalid('real observations require testedOn, commit and platform');
    if (attempted && evidence==='manual-real' && (id==='doubaoDesktopWork' || (checks.desktopStillManual && checks.desktopStillManual!=='untested')) && platform!=='windows')
      invalid(id+' requires a Windows host for desktop observations');
    if (attempted
      ? typeof elapsedMs!=='number' || !Number.isSafeInteger(elapsedMs) || elapsedMs<0
      : elapsedMs!==null) invalid(id+'.elapsedMs');
    if (replyCount!==null && (!attempted || typeof replyCount!=='number' || !Number.isSafeInteger(replyCount) || replyCount<0))
      invalid(id+'.replyCount');
    if ((checks.isolatedReply==='pass' || checks.idempotentDispatch==='pass') && replyCount!==1)
      invalid(id+' requires exactly one reply');
    if (observedAttachmentMode!==null && !attempted) invalid(id+'.observedAttachmentMode');
    if ((checks.attachmentDelivery==='pass' || (checks.connection==='pass' && route.attachmentMode==='text-only'))
      && observedAttachmentMode!==route.attachmentMode) invalid(id+' requires the expected attachment mode');
    if (failed!==(failureCategory!==null)) invalid(id+' requires a failureCategory exactly when a check fails');
    const status:Status=failed?'fail':!attempted?'untested':miss?'partial':'pass';
    counts[status]++;
    return {
      status, gate,
      expectedSuffix:memberLabel('_',route.source).slice(1),
      expectedSuffixEn:memberLabel('_',route.source,true).slice(1),
      attachmentMode:route.attachmentMode,
      elapsedMs, replyCount, observedAttachmentMode, failureCategory, checks,
    };
  });
  return {schemaVersion:1, sample:'shipping-v1', evidence, testedOn, commit, platform,
    realComplete:evidence==='manual-real' && counts.pass===routeIds.length, counts, routes:rows};
}

const usage=`Usage: node --import tsx qa/tools/shipping-acceptance.ts <command>
  stage NEW_DIRECTORY      Copy committed Shipping V1 fixtures, no dispatch
  template                 Print a blank manual-real ledger to stdout
  template --fixture       Print a blank offline-fixture ledger to stdout
  report FILE|-            Validate and print a safe summary (use - for stdin)
  check FILE|-             As report; exit 1 unless all real routes pass
Exit 2: invalid input or usage. No provider, credentials, or network access.
`;

const maxReportBytes=16 * 1024;
function readLedger(file:string) {
  const fd=file==='-' ? 0 : openSync(file,'r');
  try {
    if (fd!==0 && !fstatSync(fd).isFile()) throw new LedgerError('Use a regular ledger file or stdin.');
    const buffer=Buffer.alloc(maxReportBytes+1);
    let n=0;
    while (n<buffer.length) {
      const read=readSync(fd,buffer,n,buffer.length-n,null);
      if (read===0) break;
      n+=read;
    }
    if (n>maxReportBytes) throw new LedgerError('Acceptance ledger exceeds 16 KiB.');
    try {return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,n))) as unknown;}
    catch {throw new LedgerError('Acceptance ledger must be UTF-8 JSON.');}
  } finally { if (fd!==0) closeSync(fd); }
}

function run(args:string[]) {
  const [command,arg]=args;
  try {
    if ((!command || command==='--help' || command==='-h') && args.length<=1) {
      process.stdout.write(usage);
    } else if (command==='stage' && arg && args.length===2) {
      // Refuse any existing destination, so even an existing symlink isn't reused.
      mkdirSync(arg,{mode:0o700});
      cpSync(path.resolve(__dirname,'../../tests/fixtures/shipping-v1'),arg,{recursive:true});
      process.stdout.write('Shipping V1 fixtures staged. No task was sent.\n');
    } else if (command==='template' && (args.length===1 || (args.length===2 && arg==='--fixture'))) {
      process.stdout.write(JSON.stringify(template(arg ? 'offline-fixture' : 'manual-real'),null,2)+'\n');
    } else if ((command==='report' || command==='check') && arg && args.length===2) {
      const summary=summarize(readLedger(arg));
      process.stdout.write(JSON.stringify(summary,null,2)+'\n');
      if(command==='check' && !summary.realComplete) process.exitCode=1;
    } else {
      process.stderr.write(usage);
      process.exitCode=2;
    }
  } catch (err) {
    // Node filesystem errors can contain local paths. Only print errors we generated.
    const safe=err instanceof LedgerError ? err.message : 'Could not read or stage the local acceptance files.';
    process.stderr.write(safe+'\n');
    process.exitCode=2;
  }
}

if (require.main===module) run(process.argv.slice(2));
