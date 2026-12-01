// Builds the Windows installer: release/AURA18-Setup-<version>.exe
//
//   npm run installer
//
// Steps: build everything -> stage the app (server + client + production dependencies + shared)
// -> add a portable Node runtime (same version as the one building, SHA-256 verified)
// -> launchers + icon -> compile with Inno Setup.
import { execFileSync, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (...p) => path.join(root, ...p);
const release = rel('release');
const stage = path.join(release, 'stage');
const cache = path.join(release, 'cache');
const step = (msg) => console.log(`\n== ${msg}`);

const version = JSON.parse(fs.readFileSync(rel('package.json'), 'utf8')).version;
const nodeVersion = process.version; // e.g. v24.13.1
const iscc = [
  'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
].find((p) => fs.existsSync(p));
if (!iscc) throw new Error('Inno Setup 6 non trovato: installalo da https://jrsoftware.org/isdl.php');

step(`Build di AURA 18 ${version}`);
execSync('npm run build', { cwd: root, stdio: 'inherit' });

step('Preparazione dei file');
fs.rmSync(stage, { recursive: true, force: true });
const appDir = path.join(stage, 'app');
fs.cpSync(rel('server', 'dist'), path.join(appDir, 'server', 'dist'), {
  recursive: true,
  filter: (src) => !/\.test\.js$/.test(src), // tests are not shipped
});
fs.cpSync(rel('client', 'dist'), path.join(appDir, 'client', 'dist'), { recursive: true });

// Production dependencies of the server (the workspace package @aura18/shared is copied below)
const serverPkg = JSON.parse(fs.readFileSync(rel('server', 'package.json'), 'utf8'));
const deps = { ...serverPkg.dependencies };
delete deps['@aura18/shared'];
fs.writeFileSync(
  path.join(appDir, 'server', 'package.json'),
  JSON.stringify({ name: 'aura18-server', version, private: true, type: 'module', dependencies: deps }, null, 2),
);
execSync('npm install --omit=dev --no-audit --no-fund --ignore-scripts --no-package-lock', {
  cwd: path.join(appDir, 'server'),
  stdio: 'inherit',
});
// Audio output for the backing tracks: install scripts are skipped above, so the native
// part (prebuilt for Windows x64, already downloaded in the dev tree) is copied here
const audifyBuild = rel('node_modules', 'audify', 'build', 'Release');
if (!fs.existsSync(path.join(audifyBuild, 'audify.node'))) throw new Error('audify.node mancante: esegui npm install');
fs.cpSync(audifyBuild, path.join(appDir, 'server', 'node_modules', 'audify', 'build', 'Release'), { recursive: true });

const sharedDst = path.join(appDir, 'server', 'node_modules', '@aura18', 'shared');
fs.mkdirSync(sharedDst, { recursive: true });
fs.copyFileSync(rel('shared', 'package.json'), path.join(sharedDst, 'package.json'));
fs.cpSync(rel('shared', 'dist'), path.join(sharedDst, 'dist'), { recursive: true });

step(`Node portatile ${nodeVersion}`);
fs.mkdirSync(cache, { recursive: true });
const zipName = `node-${nodeVersion}-win-x64.zip`;
const zipPath = path.join(cache, zipName);
const base = `https://nodejs.org/dist/${nodeVersion}`;
const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text();
const expected = sums.split('\n').find((l) => l.endsWith(`  ${zipName}`))?.split(' ')[0];
if (!expected) throw new Error(`Checksum di ${zipName} non trovato`);
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
if (!fs.existsSync(zipPath) || sha256(zipPath) !== expected) {
  console.log(`Scarico ${base}/${zipName} ...`);
  const res = await fetch(`${base}/${zipName}`);
  if (!res.ok) throw new Error(`Download di Node fallito: ${res.status}`);
  fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
}
if (sha256(zipPath) !== expected) throw new Error('Il file di Node scaricato non corrisponde al checksum ufficiale');
console.log('Checksum SHA-256 verificato.');
const extractDir = path.join(cache, `node-${nodeVersion}`);
fs.rmSync(extractDir, { recursive: true, force: true });
fs.mkdirSync(extractDir, { recursive: true });
const inner = `node-${nodeVersion}-win-x64`;
execFileSync('tar', ['-xf', zipPath, '-C', extractDir, `${inner}/node.exe`, `${inner}/LICENSE`]);
fs.mkdirSync(path.join(stage, 'node'), { recursive: true });
fs.copyFileSync(path.join(extractDir, inner, 'node.exe'), path.join(stage, 'node', 'node.exe'));
fs.copyFileSync(path.join(extractDir, inner, 'LICENSE'), path.join(stage, 'node', 'LICENSE.txt'));

step('Avvio, icona e licenze');
// Windows Script Host reads .vbs as ANSI: save them as UTF-16 with BOM so accented letters work
for (const f of ['AURA 18.vbs', 'Ferma AURA 18.vbs']) {
  const text = fs.readFileSync(rel('installer', f), 'utf8').replace(/\r?\n/g, '\r\n');
  fs.writeFileSync(path.join(stage, f), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
}
fs.copyFileSync(rel('installer', 'aura18.ico'), path.join(stage, 'aura18.ico'));
// GPL-3.0: the license text travels with the program
fs.copyFileSync(rel('LICENSE'), path.join(stage, 'LICENSE.txt'));

step('Compilazione dell\'installer (Inno Setup)');
execFileSync(
  iscc,
  [`/DAppVersion=${version}`, `/DStageDir=${stage}`, `/DOutDir=${release}`, '/Qp', rel('installer', 'aura18.iss')],
  { stdio: 'inherit' },
);
const out = path.join(release, `AURA18-Setup-${version}.exe`);
console.log(`\nPronto: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
