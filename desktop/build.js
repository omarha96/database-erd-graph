/* Builds the desktop app for this OS as one file, in desktop/release/.
   Run it with `npm run desktop`, which builds ./dist first and tests the
   finished file afterwards (smoke-test.js).

   1. The payload: everything the app needs besides itself.
      - erd-server: server.js (+ lib/, pg, dotenv, esbuild's JS API) bundled
        into one script, then compiled into a standalone Node executable
      - esbuild: its native half, which runs TypeORM migration files
      - dist/: the viewer
   2. Tauri compiles the app with the payload packed inside (src-tauri/build.rs). */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const work = path.join(__dirname, 'sea');
const payload = path.join(__dirname, 'payload');
const release = path.join(__dirname, 'release');
const target = path.join(__dirname, 'src-tauri', 'target', 'release');
const { version } = require('../package.json');
const windows = process.platform === 'win32';
const ext = windows ? '.exe' : '';
const run = (command) => execSync(command, { cwd: root, stdio: 'inherit' });

for (const dir of [work, payload, release, path.join(target, 'bundle')]) fs.rmSync(dir, { recursive: true, force: true });
for (const dir of [work, payload, release]) fs.mkdirSync(dir, { recursive: true });

// pg-native is pg's optional native driver; the pure-JS one is used.
run(`npx esbuild server.js --bundle --platform=node --format=cjs --external:pg-native --outfile="${path.join(work, 'server.cjs')}"`);
const server = path.join(payload, `erd-server${ext}`);
fs.writeFileSync(path.join(work, 'sea-config.json'), JSON.stringify({
  main: path.join(work, 'server.cjs'),
  output: server,
  disableExperimentalSEAWarning: true,
}));
run(`"${process.execPath}" --build-sea "${path.join(work, 'sea-config.json')}"`);
// macOS refuses to run the modified Node binary until it is re-signed.
if (process.platform === 'darwin') run(`codesign --sign - --force "${server}"`);

const esbuildBinary = `@esbuild/${process.platform}-${process.arch}/${windows ? 'esbuild.exe' : 'bin/esbuild'}`;
fs.copyFileSync(require.resolve(esbuildBinary), path.join(payload, `esbuild${ext}`));
fs.cpSync(path.join(root, 'dist'), path.join(payload, 'dist'), { recursive: true });

// On Windows the bare .exe is the app; there is nothing to bundle.
run(`npx tauri build${windows ? ' --no-bundle' : ''}`);

const [built, kind] = {
  win32: () => [path.join(target, 'erd-viewer.exe'), 'windows'],
  darwin: () => [findOne(path.join(target, 'bundle', 'dmg'), '.dmg'), 'macos'],
  linux: () => [findOne(path.join(target, 'bundle', 'appimage'), '.AppImage'), 'linux'],
}[process.platform]();
function findOne(dir, suffix) {
  return path.join(dir, fs.readdirSync(dir).find((name) => name.endsWith(suffix)));
}
const output = path.join(release, `ERD-Viewer-${version}-${kind}-${process.arch}${path.extname(built)}`);
fs.copyFileSync(built, output);
fs.chmodSync(output, 0o755);
console.log(`\nBuilt ${path.relative(root, output)} (${(fs.statSync(output).size / 1e6).toFixed(0)} MB)`);
