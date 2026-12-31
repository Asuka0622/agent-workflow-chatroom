import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertBinaryMetadata, exportCandidate, preflight, recordCandidate, verifyCandidate } from '../scripts/release-verify.mjs';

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
  await assert.rejects(verifyCandidate(alias, source), /不是常规目录/);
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
