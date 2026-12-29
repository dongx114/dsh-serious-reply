#!/usr/bin/env node
// Packaging checks for the published plugin. No dependencies.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const check = (ok, message) => { if (!ok) problems.push(message); };
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf8'));

let pkg;
try {
  pkg = readJson('package.json');
} catch (error) {
  problems.push('package.json: ' + error.message);
}

if (pkg) {
  check(pkg.name === 'dsh-serious-reply', 'package name must be dsh-serious-reply');
  check(/^\d+\.\d+\.\d+$/.test(pkg.version ?? ''), 'package version must be plain SemVer (no local suffix)');
  check(pkg.type === 'module', 'package must use ESM (type: module)');
  check(pkg.license === 'MIT', 'package license must be MIT and match LICENSE');
  check(pkg.exports?.['.'] === './index.js', 'exports[.] must point at index.js');
  check(pkg.exports?.['./client'] === './client.js', 'exports[./client] must point at client.js');
  check(pkg.exports?.['./icon'] === './icon.svg', 'exports[./icon] must point at icon.svg');
  check(pkg.exports?.['./locale/*.json'] === './locale/*.json', 'locale JSON exports are missing');
  check(pkg.exports?.['./package.json'] === './package.json', 'exports[./package.json] is needed for manifest fallback');
  check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch must point at cordis.patch.yml');
  check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform must be web');
  check(typeof pkg.dsh?.engines?.dsh === 'string' && pkg.dsh.engines.dsh.length > 0, 'dsh.engines.dsh must declare supported DSH versions');
  for (const name of [
    '@deepseek-ai/dsh-client-ui-chat',
    '@deepseek-ai/dsh-client-ui-conversation',
    '@deepseek-ai/dsh-client-ui-session',
    '@deepseek-ai/dsh-client-locale',
  ]) check(pkg.dsh?.client?.inject?.includes(name), `dsh.client.inject is missing ${name}`);
  const patterns = pkg.files ?? [];
  const covered = (rel) => patterns.includes(rel)
    || (patterns.includes('locale/*.json') && /^locale\/[^/]+\.json$/.test(rel));
  for (const rel of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/zh.json', 'locale/en.json', 'README.md', 'LICENSE']) {
    check(covered(rel), `package files must include ${rel}`);
  }
  check(!patterns.includes('test') && !patterns.some((p) => p.startsWith('test/')), 'tests should not ship in the package');
  check(!patterns.includes('scripts'), 'packaging scripts should not ship in the package');
  check(pkg.scripts?.test?.includes('node --test'), 'npm test must run the client tests');
}

for (const rel of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/zh.json', 'locale/en.json', 'README.md', 'LICENSE']) {
  check(existsSync(join(root, rel)), `missing file: ${rel}`);
}

for (const lang of ['zh', 'en']) {
  try {
    const meta = readJson(`locale/${lang}.json`).meta;
    check(typeof meta?.title === 'string' && meta.title.trim() !== '', `locale/${lang}.json meta.title is empty`);
    check(typeof meta?.description === 'string' && meta.description.trim() !== '', `locale/${lang}.json meta.description is empty`);
  } catch (error) {
    problems.push(`locale/${lang}.json: ${error.message}`);
  }
}

const iconPath = join(root, 'icon.svg');
if (existsSync(iconPath)) {
  const icon = readFileSync(iconPath, 'utf8');
  check(icon.trimStart().startsWith('<svg'), 'icon.svg must be an SVG document');
  check(statSync(iconPath).size <= 256 * 1024, 'icon.svg must not exceed 256 KiB');
}

const clientPath = join(root, 'client.js');
if (existsSync(clientPath)) {
  const client = readFileSync(clientPath, 'utf8');
  check(client.includes("id: 'dsh-serious-reply'"), 'client module id must be dsh-serious-reply');
  check(client.includes('window.__ModuleLoader__.load('), 'client must register through the DSH module loader');
}

for (const rel of ['index.js', 'client.js']) {
  if (!existsSync(join(root, rel))) continue;
  const result = spawnSync(process.execPath, ['--check', join(root, rel)], { encoding: 'utf8' });
  check(result.status === 0, `node --check ${rel} failed:\n${result.stderr}`);
}

if (problems.length) {
  console.error('检查未通过：');
  for (const problem of problems) console.error(' - ' + problem);
  process.exit(1);
}
console.log(`检查通过：${pkg.name}@${pkg.version}，运行文件完整，清单和语法有效。`);
