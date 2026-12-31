import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertBinaryMetadata, exportCandidate, preflight, readWindowsBinaryMetadata, recordCandidate,
  verifyCandidate, verifyWindowsBinaryMetadata } from '../scripts/release-verify.mjs';

const script = fileURLToPath(new URL('../scripts/release-verify.mjs', import.meta.url));
const artifact = 'Multi-Agent-Workflow-Portable.exe';
const product = 'Multi-Agent-Workflow';

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rinne-package-review-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  return dir;
}

function checkout(t) {
  const root = temporary(t);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  git('init', '-q');
  fs.writeFileSync(path.join(root, '.gitignore'), '/dist/\n/release/\n/node_modules/\n/model.gguf\n.env\n');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    version: '1.0.0',
    build: { productName: product, portable: { artifactName: artifact } },
  }));
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({
    packages: { 'node_modules/electron': { version: '45.5.0' } },
  }));
  git('add', '.gitignore', 'package.json', 'package-lock.json');
  git('-c', 'user.name=Package Test', '-c', 'user.email=package-test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture');
  return { root, git, commit: git('rev-parse', 'HEAD') };
}

// Shape-only fixtures, not runnable EXEs. A successful check is not Windows acceptance.
function fakePe(machine = 0x8664) {
  const file = Buffer.alloc(96, 0);
  file.write('MZ');
  file.writeUInt32LE(64, 0x3c);
  file.writeUInt32LE(0x00004550, 64);
  file.writeUInt16LE(machine, 68);
  return file;
}

function candidate(t) {
  const { root, commit } = checkout(t);
  const source = preflight(root, commit);
  const dir = path.join(root, 'release');
  const unpacked = path.join(dir, 'win-unpacked');
  const resources = path.join(unpacked, 'resources');
  fs.mkdirSync(path.join(resources, 'bin'), { recursive: true });
  const exe = path.join(dir, artifact);
  const app = path.join(unpacked, `${product}.exe`);
  fs.writeFileSync(exe, fakePe(0x014c));
  fs.writeFileSync(app, fakePe());
  fs.writeFileSync(path.join(resources, 'bin', 'DoubaoRelay.exe'), fakePe());
  fs.writeFileSync(path.join(resources, 'app.asar'), 'fake archive');
  return { source, dir, exe, app, resources, manifest: path.join(dir, 'package-review.json') };
}

test('preflight identifies exact committed source and rejects unexpected revisions', t => {
  const { root, git, commit } = checkout(t);
  const info = preflight(root, commit.toUpperCase());
  assert.equal(info.source.commit, commit);
  assert.equal(info.source.tree, git('rev-parse', 'HEAD^{tree}'));
  assert.match(info.source.lockSha256, /^[a-f0-9]{64}$/);
  assert.equal(info.electron, '45.5.0');
  assert.throws(() => preflight(root, commit.slice(0, 12)), /40 位/);
  assert.throws(() => preflight(root, 'a'.repeat(40)), /HEAD/);
});

test('preflight rejects staged, unstaged, ignored and untracked changes', t => {
  const { root, git, commit } = checkout(t);
  const lock = path.join(root, 'package-lock.json');
  fs.appendFileSync(lock, '\n');
  assert.throws(() => preflight(root, commit), /package-lock\.json/);
  git('add', 'package-lock.json');
  assert.throws(() => preflight(root, commit), /package-lock\.json/);
  git('reset', '--hard', 'HEAD');
  const secret = path.join(root, '.env');
  fs.writeFileSync(secret, 'TEST_ONLY=fake');
  assert.throws(() => preflight(root, commit), /\.env/);
  fs.rmSync(secret);
  const extra = path.join(root, 'untracked.txt');
  fs.writeFileSync(extra, 'extra');
  assert.throws(() => preflight(root, commit), /untracked\.txt/);
  fs.rmSync(extra);
  assert.equal(preflight(root, commit).source.commit, commit);
});

test('preflight rejects pre-existing empty build outputs and hidden index flags', t => {
  const { root, git, commit } = checkout(t);
  const dir = path.join(root, 'release');
  fs.mkdirSync(dir);
  assert.throws(() => preflight(root, commit), /release/);
  fs.rmdirSync(dir);
  git('update-index', '--assume-unchanged', 'package.json');
  assert.throws(() => preflight(root, commit), /Git 索引/);
  git('update-index', '--no-assume-unchanged', 'package.json');
  git('update-index', '--skip-worktree', 'package.json');
  assert.throws(() => preflight(root, commit), /Git 索引/);
});

test('candidate verification works on only the two deliverables and will not overwrite its manifest', async t => {
  const { source, dir, exe, manifest } = candidate(t);
  const issued = await recordCandidate(dir, source);
  assert.equal(issued.artifact.bytes, 96);
  assert.match(issued.artifact.sha256, /^[a-f0-9]{64}$/);
  await assert.rejects(recordCandidate(dir, source), { code: 'EEXIST' });
  const downloads = path.join(temporary(t), 'download');
  assert.deepEqual(await exportCandidate(dir, downloads, source), issued);
  assert.deepEqual(await verifyCandidate(downloads, source), issued);
  assert.deepEqual(fs.readFileSync(path.join(downloads, path.basename(exe))), fs.readFileSync(exe));
  assert.deepEqual(fs.readFileSync(path.join(downloads, path.basename(manifest))), fs.readFileSync(manifest));
});

test('only the reviewed pair is delivered, with builder diagnostics left private', async t => {
  const { source, dir, manifest } = candidate(t);
  const issued = await recordCandidate(dir, source);
  const debug = path.join(dir, 'builder-debug.yml');
  const privateText = 'from: C:\\Users\\fixture-dev\\source';
  fs.writeFileSync(debug, privateText);
  const incoming = path.join(temporary(t), 'candidate');
  assert.deepEqual(await exportCandidate(dir, incoming, source), issued);
  assert.deepEqual(fs.readdirSync(incoming).sort(), [artifact, 'package-review.json'].sort());
  assert.equal(fs.readFileSync(debug, 'utf8'), privateText);
  assert.equal(fs.existsSync(path.join(dir, 'win-unpacked')), true);

  await assert.rejects(verifyCandidate(dir, source), /只能包含/);
  fs.writeFileSync(path.join(incoming, 'local-debug.log'), privateText);
  await assert.rejects(verifyCandidate(incoming, source), /只能包含/);
  await assert.rejects(exportCandidate(dir, incoming, source), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(path.join(incoming, 'local-debug.log'), 'utf8'), privateText);
  const empty = temporary(t);
  await assert.rejects(exportCandidate(dir, empty, source), { code: 'EEXIST' });
  assert.deepEqual(fs.readdirSync(empty), []);

  // A manifest is also a shipped file, so unreviewed extra keys must not become a side channel.
  fs.writeFileSync(manifest, JSON.stringify({ ...issued, toolchain: { ...issued.toolchain, buildPath: privateText } }));
  const rejectPath = path.join(temporary(t), 'rejected');
  await assert.rejects(exportCandidate(dir, rejectPath, source), /打包清单/);
  assert.equal(fs.existsSync(rejectPath), false);
});

test('release metadata gate requires project version and both EXEs unsigned', () => {
  const outer = { fileVersion: '1.0.0', signature: 'NotSigned' };
  const inner = { fileVersion: '1.0.0.0', signature: 'NotSigned' };
  assert.doesNotThrow(() => assertBinaryMetadata([outer, inner], '1.0.0'));
  assert.throws(() => assertBinaryMetadata([outer, { ...inner, fileVersion: '45.5.0' }], '1.0.0'), /项目版本/);
  assert.throws(() => assertBinaryMetadata([outer], '1.0.0'), /项目版本/);
  assert.throws(() => assertBinaryMetadata([outer, { ...inner, signature: 'Valid' }], '1.0.0'), /未签名/);
  assert.throws(() => assertBinaryMetadata([{ ...outer, signature: 'UnknownError' }, inner], '1.0.0'), /未签名/);
});


const metadataSource = { artifact, product, version: '1.0.0' };
const metadataDir = 'C:\\QA 中文 [测试]\\package';
const fixtureSystemRoot = 'D:\\Windows';
const fixturePSHome = 'D:\\Windows\\System32\\WindowsPowerShell\\v1.0';
const metadataFiles = [
  { fileVersion: '1.0.0', signature: 'NotSigned' },
  { fileVersion: '1.0.0.0', signature: 'NotSigned' },
];

test('Windows metadata probe isolates case variants in child environment, never mutating caller', () => {
  const parentEnv = Object.freeze({
    SYSTEMROOT: fixtureSystemRoot, SystemRoot: 'd:/windows/',
    PSModulePath: 'C:\\pwsh7;C:\\Users\\fixture\\Modules',
    psmodulepath: 'C:\\other-module', PSMODULEPATH: 'C:\\legacy-module',
    rinne_qa_portable_exe: 'stale.exe', RINNE_QA_INNER_EXE: 'stale-inner.exe',
    PATH: 'C:\\fixture-path',
  });
  const before = { ...parentEnv };
  const realBefore = { ...process.env };
  let observed;
  verifyWindowsBinaryMetadata(metadataDir, metadataSource, { parentEnv, run: (file, args, options) => {
    observed = { file, args, options };
    return JSON.stringify(metadataFiles);
  } });
  assert.equal(observed.file, path.win32.join(fixturePSHome, 'powershell.exe'));
  assert.deepEqual(observed.args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
  assert.equal(observed.args.length, 4);
  assert.deepEqual(observed.options.env, {
    SystemRoot: fixtureSystemRoot,
    PSModulePath: path.win32.join(fixturePSHome, 'Modules'),
    RINNE_QA_PORTABLE_EXE: path.win32.join(metadataDir, artifact),
    RINNE_QA_INNER_EXE: path.win32.join(metadataDir, 'win-unpacked', `${product}.exe`),
    PATH: parentEnv.PATH,
  });
  assert.equal(observed.options.timeout, 30_000);
  assert.equal(observed.options.maxBuffer, 16_384);
  assert.deepEqual(observed.options.stdio, ['ignore', 'pipe', 'pipe']);
  const command = observed.args[3];
  assert.match(command, /\$env:PSModulePath = \[IO\.Path\]::Combine\(\$PSHOME, 'Modules'\)/);
  assert.ok(command.indexOf('$env:PSModulePath =') < command.indexOf('Import-Module'));
  assert.match(command, /Microsoft\.PowerShell\.Security\\Get-AuthenticodeSignature -LiteralPath/);
  assert.match(command, /Microsoft\.PowerShell\.Management\\Get-Item -LiteralPath/);
  assert.match(command, /Microsoft\.PowerShell\.Utility\\ConvertTo-Json/);
  assert.ok(command.includes('Microsoft.PowerShell.Security.psd1'));
  assert.ok(!command.includes(metadataDir) && !command.includes('fixture-path'));
  assert.doesNotMatch(command, /ExecutionPolicy|SetEnvironmentVariable/);
  assert.deepEqual(parentEnv, before);
  assert.deepEqual({ ...process.env }, realBefore);
});

test('metadata probe refuses missing, relative, UNC or ambiguous system roots before execution', () => {
  for (const parentEnv of [
    {}, { SystemRoot: 'Windows' }, { SystemRoot: 'C:Windows' }, { SystemRoot: 'C:\\' },
    { SystemRoot: '\\\\host\\Windows' }, { SystemRoot: 'C:\\Windows;D:\\Other' },
    { SystemRoot: 'C:\\Windows\\..\\Other' }, { SystemRoot: fixtureSystemRoot, SYSTEMROOT: 'C:\\Windows' },
  ]) {
    let called = false;
    assert.throws(() => verifyWindowsBinaryMetadata(metadataDir, metadataSource, { parentEnv, run: () => {
      called = true;
      return JSON.stringify(metadataFiles);
    } }), /PS_SYSTEM_ROOT/);
    assert.equal(called, false);
  }
});

test('metadata execution errors are bounded categories and never leak raw stdout, stderr or paths', () => {
  const privateText = 'C:\\Users\\fixture-private\\sk-fixture-DO-NOT-EXPOSE';
  const cases = [
    [{ code: 'ENOENT' }, /PS_MISSING/],
    [{ code: 'EACCES' }, /PS_ACCESS/],
    [{ code: 'EPERM' }, /PS_ACCESS/],
    [{ code: 'ETIMEDOUT' }, /PS_TIMEOUT/],
    [{ code: 'ENOBUFS' }, /PS_OUTPUT_LIMIT/],
    [{ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }, /PS_OUTPUT_LIMIT/],
    [{ status: 1, stderr: Buffer.from(`TypeData System.Security.AccessControl.ObjectSecurity duplicate: ${privateText}`) },
      /PS_SECURITY_TYPEDATA; exit=1/],
    [{ status: 1, stderr: 'Other module initialization failed' }, /PS_EXEC; exit=1/],
    [{ signal: 'SIGTERM' }, /PS_TERMINATED/],
    [{ status: privateText }, /PS_EXEC：/],
    [{ status: Number.MAX_SAFE_INTEGER }, /PS_EXEC：/],
  ];
  for (const [properties, category] of cases) {
    const childFailure = Object.assign(new Error(privateText), { stdout: privateText, stderr: privateText }, properties);
    assert.throws(() => verifyWindowsBinaryMetadata(metadataDir, metadataSource, {
      parentEnv: { SystemRoot: fixtureSystemRoot },
      run: () => { throw childFailure; },
    }), error => {
      assert.match(error.message, category);
      assert.ok(error.message.length < 200);
      assert.ok(!error.message.includes(privateText) && !error.message.includes('fixture-private'));
      return true;
    });
  }
  assert.throws(() => verifyWindowsBinaryMetadata(metadataDir, metadataSource, {
    parentEnv: { SystemRoot: fixtureSystemRoot },
    run: () => privateText,
  }), error => {
    assert.match(error.message, /PS_JSON/);
    assert.ok(!error.message.includes(privateText));
    return true;
  });
});

test('actual metadata wrapper still refuses incorrect version, signature and missing fields', () => {
  const verify = files => verifyWindowsBinaryMetadata(metadataDir, metadataSource, {
    parentEnv: { SystemRoot: fixtureSystemRoot },
    run: () => JSON.stringify(files),
  });
  assert.doesNotThrow(() => verify(metadataFiles));
  assert.throws(() => verify([metadataFiles[0], { ...metadataFiles[1], fileVersion: '45.5.0' }]), /项目版本/);
  assert.throws(() => verify([metadataFiles[0], { ...metadataFiles[1], signature: 'Valid' }]), /未签名/);
  assert.throws(() => verify([metadataFiles[0], { fileVersion: '1.0.0' }]), /未签名/);
  assert.throws(() => verify([metadataFiles[0]]), /项目版本/);
});

test('system Windows PowerShell can read real file metadata despite a poisoned inherited module path',
  { skip: process.platform !== 'win32' || process.arch !== 'x64' }, t => {
    const root = temporary(t);
    const foreignModules = path.join(root, 'foreign-modules');
    const wrongSecurity = path.join(foreignModules, 'Microsoft.PowerShell.Security');
    fs.mkdirSync(wrongSecurity, { recursive: true });
    fs.writeFileSync(path.join(wrongSecurity, 'Microsoft.PowerShell.Security.psd1'),
      "@{ RootModule = 'Microsoft.PowerShell.Security.psm1'; ModuleVersion = '99.0.0'; FunctionsToExport = @('Get-AuthenticodeSignature'); CmdletsToExport = @() }");
    fs.writeFileSync(path.join(wrongSecurity, 'Microsoft.PowerShell.Security.psm1'),
      "throw 'QA foreign module must not load'"); // Synthetic module only, no code or policy changes elsewhere.
    const dir = path.join(root, '中文 [fixture] path');
    const outer = path.join(dir, artifact);
    const inner = path.join(dir, 'win-unpacked', `${product}.exe`);
    fs.mkdirSync(path.dirname(inner), { recursive: true });
    fs.copyFileSync(process.execPath, outer);
    fs.copyFileSync(process.execPath, inner);
    const parentEnv = { ...process.env };
    for (const key of Object.keys(parentEnv)) if (/^PSModulePath$/i.test(key)) delete parentEnv[key];
    parentEnv.PSModulePath = foreignModules;
    parentEnv.psmodulepath = foreignModules;
    const before = { ...parentEnv };
    // Real metadata only; these are copies of Node, not candidate binaries. Do not assert they are unsigned.
    const files = readWindowsBinaryMetadata(dir, metadataSource, { parentEnv });
    assert.equal(files.length, 2);
    assert.ok(files.every(file => typeof file.fileVersion === 'string' && file.fileVersion.length > 0
      && typeof file.signature === 'string' && file.signature.length > 0));
    assert.equal(files[0].fileVersion, files[1].fileVersion);
    assert.deepEqual(parentEnv, before);
  });

test('inventory requires new x64 application, bridge and app archive', async t => {
  const { source, dir, app, exe, resources, manifest } = candidate(t);
  fs.writeFileSync(app, fakePe(0x014c));
  await assert.rejects(recordCandidate(dir, source), /PE 签名或目标架构/);
  fs.writeFileSync(app, fakePe());
  const relay = path.join(resources, 'bin', 'DoubaoRelay.exe');
  fs.rmSync(relay);
  await assert.rejects(recordCandidate(dir, source), /DoubaoRelay\.exe/);
  fs.writeFileSync(relay, fakePe());
  fs.rmSync(path.join(resources, 'app.asar'));
  await assert.rejects(recordCandidate(dir, source), /app\.asar/);
  fs.writeFileSync(path.join(resources, 'app.asar'), 'fake archive');
  fs.writeFileSync(exe, 'not PE');
  await assert.rejects(recordCandidate(dir, source), /PE 签名或目标架构/);
  assert.equal(fs.existsSync(manifest), false);
});

test('verification rejects changed content, a forged manifest path and a different revision', async t => {
  const { source, dir: privateDir } = candidate(t);
  await recordCandidate(privateDir, source);
  const dir = path.join(temporary(t), 'downloads');
  const info = await exportCandidate(privateDir, dir, source);
  const exe = path.join(dir, artifact);
  const manifest = path.join(dir, 'package-review.json');
  await assert.rejects(verifyCandidate(dir, { ...source, source: { ...source.source, commit: 'b'.repeat(40) } }), /清单/);
  fs.writeFileSync(manifest, JSON.stringify({ ...info, artifact: { ...info.artifact, name: '../other.exe' } }));
  await assert.rejects(verifyCandidate(dir, source), /清单/);
  fs.writeFileSync(manifest, JSON.stringify(info));
  const changed = fakePe(0x014c);
  changed[95] = 1;
  fs.writeFileSync(exe, changed);
  await assert.rejects(verifyCandidate(dir, source), /SHA-256/);
  fs.rmSync(exe);
  await assert.rejects(verifyCandidate(dir, source), /只能包含/);
});

test('verification refuses a linked artifact directory', async t => {
  const { source, dir } = candidate(t);
  await recordCandidate(dir, source);
  const alias = path.join(temporary(t), 'alias');
  fs.symlinkSync(dir, alias, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    await assert.rejects(verifyCandidate(alias, source), /不是常规目录/);
  } finally {
    // Remove the link while its target still exists, before the temporary roots are cleaned up.
    fs.unlinkSync(alias);
  }
});

test('build entry point refuses unsupported hosts before npm or the source check',
  { skip: process.platform === 'win32' && process.arch === 'x64' }, () => {
    const result = spawnSync(process.execPath, [script, 'build', 'c'.repeat(40)], {
      encoding: 'utf8', windowsHide: true,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /必须在 Windows x64/);
    assert.doesNotMatch(result.stderr, /当前 HEAD|npm/);
  });
