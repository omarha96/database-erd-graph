/* Tests the finished desktop app: launches the file in desktop/release/ the
   way a user would, in an empty data folder, and checks that
   - the window opens and the viewer runs in it
   - settings survive a restart
   - TypeORM migrations are replayed by the packaged backend
   - closing the app stops its backend

   It needs Postgres: a temporary one is downloaded and started, unless
   DATABASE_URL names a superuser on an existing server, where the test creates
   and drops its own database. Without a display on Linux it uses xvfb-run. */
const assert = require('assert');
const { execFileSync, execSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { Client } = require('pg');

const TIMEOUT = 90_000;
const release = path.join(__dirname, 'release');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'erd-smoke-'));
const dataDir = path.join(work, 'data');
const settingsFile = path.join(dataDir, 'settings.json');
let databaseUrl = process.env.DATABASE_URL;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function until(what, check) {
  const end = Date.now() + TIMEOUT;
  let last;
  while (Date.now() < end) {
    try { const value = await check(); if (value) return value; } catch (err) { last = err; }
    await sleep(200);
  }
  throw new Error(`Timed out waiting until ${what}${last ? ` (${last.message})` : ''}`);
}

/* The program to start. A .dmg is opened and its app copied out, as a user would. */
function installed() {
  const files = fs.readdirSync(release);
  assert.equal(files.length, 1, `expected exactly one file in desktop/release, found: ${files.join(', ')}`);
  const file = path.join(release, files[0]);
  if (!file.endsWith('.dmg')) return file;
  const mount = path.join(work, 'mount');
  execFileSync('hdiutil', ['attach', file, '-nobrowse', '-readonly', '-mountpoint', mount], { stdio: 'ignore' });
  try {
    const app = path.join(work, 'ERD Viewer.app');
    execFileSync('cp', ['-R', path.join(mount, 'ERD Viewer.app'), app]);
    execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
    return path.join(app, 'Contents', 'MacOS', 'erd-viewer');
  } finally {
    execFileSync('hdiutil', ['detach', mount, '-force'], { stdio: 'ignore' });
  }
}

/* A throwaway Postgres in the temp folder. Returns a function that stops it. */
const POSTGRES = '18.7.0-beta.19';
async function startPostgres() {
  const home = path.join(work, 'postgres');
  const data = path.join(home, 'data');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'package.json'), '{}');
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const pkg = `@embedded-postgres/${platform}-${process.arch}`;
  execSync(`npm install --ignore-scripts --no-audit --no-fund ${pkg}@${POSTGRES}`, { cwd: home, stdio: 'inherit' });
  const native = path.join(home, 'node_modules', pkg, 'native');
  // npm packages can't hold symlinks, so this one lists them for its install script to make.
  const links = path.join(native, 'pg-symlinks.json');
  if (fs.existsSync(links)) {
    for (const { source, target } of JSON.parse(fs.readFileSync(links, 'utf8'))) {
      const at = path.join(native, '..', target);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      if (!fs.existsSync(at)) fs.symlinkSync(path.join(native, '..', source), at);
    }
  }
  const bin = (name, ...args) => {
    const file = path.join(native, 'bin', process.platform === 'win32' ? `${name}.exe` : name);
    if (process.platform !== 'win32') fs.chmodSync(file, 0o755);
    execFileSync(file, args, { stdio: ['ignore', 'ignore', 'inherit'] });
  };
  if (process.platform !== 'win32') fs.chmodSync(path.join(native, 'bin', 'postgres'), 0o755);
  const port = await new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); });
  });
  bin('initdb', '-D', data, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--locale=C');
  fs.appendFileSync(path.join(data, 'postgresql.conf'), `\nport = ${port}\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\n`);
  bin('pg_ctl', '-D', data, '-l', path.join(home, 'log'), '-w', 'start');
  databaseUrl = `postgres://postgres:unused@127.0.0.1:${port}/postgres`;
  return () => bin('pg_ctl', '-D', data, '-m', 'immediate', '-w', 'stop');
}

const running = new Set();
async function launch(program) {
  const env = { ...process.env, ERD_DATA_DIR: dataDir };
  delete env.DATABASE_URL;
  // The working directory has no node_modules: nothing may come from the project.
  // detached: its own process group, so all of an AppImage's processes can be stopped.
  const app = spawn(program, [], { cwd: work, env, stdio: ['ignore', 'pipe', 'inherit'], detached: process.platform !== 'win32' });
  running.add(app);
  let output = '';
  app.stdout.on('data', (chunk) => { output += chunk; });
  app.on('error', (err) => { output += err.message; });
  await until('the app starts', () => app.exitCode !== null || output.includes('ERD Viewer window: '));
  const url = /ERD Viewer window: (\S+)/.exec(output)?.[1];
  if (!url) throw new Error(`The app exited with ${app.exitCode}. ${output}`);
  return { app, url };
}

function kill(app) {
  running.delete(app);
  // Only the app itself on Windows and macOS: its backend has to notice.
  try { if (process.platform === 'linux') process.kill(-app.pid, 'SIGKILL'); else app.kill('SIGKILL'); } catch { /* gone */ }
}

async function quit({ app, url }) {
  kill(app);
  await until('the backend stops with the app', () => fetch(url).then(() => false, () => true));
}

const savedServers = () => JSON.parse(JSON.parse(fs.readFileSync(settingsFile, 'utf8'))['erd-servers']);

async function createMigratedDatabase(admin, name) {
  const dir = path.join(work, 'migrations');
  fs.mkdirSync(dir);
  // TypeScript syntax, an import of another file, and typeorm not installed.
  fs.writeFileSync(path.join(work, 'names.ts'), "export enum Names { Users = 'users' }\n");
  fs.writeFileSync(path.join(dir, '1700000000001-CreateUsers.ts'), `
    import { MigrationInterface, QueryRunner } from 'typeorm';
    import { Names } from '../names';
    export class CreateUsers1700000000001 implements MigrationInterface {
      public async up(queryRunner: QueryRunner): Promise<void> { await queryRunner.query(\`create table \${Names.Users} (id int primary key)\`); }
      public async down(queryRunner: QueryRunner): Promise<void> {}
    }`);
  fs.writeFileSync(path.join(dir, '1700000000002-AddEmail.ts'), `
    import { MigrationInterface, QueryRunner } from 'typeorm';
    export class AddEmail1700000000002 implements MigrationInterface {
      public async up(queryRunner: QueryRunner): Promise<void> { await queryRunner.query('alter table users add email text'); }
      public async down(queryRunner: QueryRunner): Promise<void> {}
    }`);
  await admin.query(`create database ${name}`);
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  const db = new Client({ connectionString: url.href });
  await db.connect();
  await db.query(`create table migrations (id serial primary key, "timestamp" bigint not null, name varchar not null);
    insert into migrations ("timestamp", name) values (1700000000001, 'CreateUsers1700000000001'), (1700000000002, 'AddEmail1700000000002')`);
  await db.end();
  return { dir, server: url.href };
}

let stopPostgres = () => {};
async function main() {
  const program = installed();
  if (!databaseUrl) stopPostgres = await startPostgres();

  // The viewer rewrites saved servers when it loads, dropping passwords. So
  // the file ends up clean only if the page ran, got these settings, and could save.
  fs.mkdirSync(dataDir);
  fs.writeFileSync(settingsFile, JSON.stringify({ 'erd-theme': 'dark', 'erd-servers': JSON.stringify([{ server: 'postgres://ann:hunter2@db.example:5433/shop' }]) }));
  const expected = [{ server: 'db.example:5433', user: 'ann', ssl: false, database: 'shop' }];
  const first = await launch(program);
  await until('the window loads and saves settings', () => { assert.deepEqual(savedServers(), expected); return true; });
  console.log('ok  the window opens, reads the saved settings and saves changes');

  const admin = new Client({ connectionString: databaseUrl });
  await admin.connect();
  const name = `erd_smoke_${process.pid}`;
  try {
    const { dir, server } = await createMigratedDatabase(admin, name);
    const res = await fetch(`${first.url}/api/migrations`, { method: 'POST', body: JSON.stringify({ connection: { server }, migrationDir: dir }) });
    const history = await res.json();
    assert.equal(res.status, 200, history.detail);
    const columns = history.migrations.map((m) => m.schema.tables.find((t) => t.name === 'users').columns.map((c) => c.name));
    assert.deepEqual(columns, [['id'], ['id', 'email']]);
  } finally {
    await quit(first); // also closes its connections, so the database can be dropped
    await admin.query(`drop database if exists ${name} with (force)`);
    await admin.end();
  }
  console.log('ok  TypeORM migrations are replayed');
  console.log('ok  the backend stops with the app');

  const before = fs.statSync(settingsFile).mtimeMs;
  const second = await launch(program);
  assert.notEqual(second.url, first.url, 'expected another port, or this proves nothing');
  await until('the second window loads', () => fs.statSync(settingsFile).mtimeMs > before);
  await sleep(1000); // let it finish saving
  assert.deepEqual(savedServers(), expected);
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, 'utf8'))['erd-theme'], 'dark');
  await quit(second);
  console.log('ok  settings survive a restart on another port');
}

if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  const { status, error } = spawnSync('xvfb-run', ['-a', process.execPath, __filename], { stdio: 'inherit' });
  if (error) console.error('No display, and xvfb-run could not be started:', error.message);
  process.exit(status ?? 1);
}

main().catch((err) => {
  console.error('FAILED', err);
  process.exitCode = 1;
}).finally(() => {
  for (const app of running) kill(app);
  try { stopPostgres(); } catch (err) { console.error(err.message); }
  try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* left in the temp folder */ }
});
