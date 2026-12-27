/* Builds the desktop app's backend: server.js (+ lib/, pg, dotenv) bundled
   into one script, then compiled into a standalone Node executable (Node
   single executable application). Tauri ships it as a sidecar named
   erd-server-<rust target triple>, as externalBin requires. */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const work = path.join(__dirname, 'sea');
const binDir = path.join(__dirname, 'src-tauri', 'binaries');
const triple = execSync('rustc -vV').toString().match(/^host: (.+)$/m)[1];
const ext = process.platform === 'win32' ? '.exe' : '';
const output = path.join(binDir, `erd-server-${triple}${ext}`);

fs.mkdirSync(work, { recursive: true });
fs.mkdirSync(binDir, { recursive: true });

// pg-native is pg's optional native driver; the pure-JS one is used.
execSync(`npx esbuild server.js --bundle --platform=node --format=cjs --external:pg-native --external:esbuild --outfile="${path.join(work, 'server.cjs')}"`, { cwd: root, stdio: 'inherit' });

fs.writeFileSync(path.join(work, 'sea-config.json'), JSON.stringify({
  main: path.join(work, 'server.cjs'),
  output,
  disableExperimentalSEAWarning: true,
}));
// The executable is a copy of the Node binary that runs --build-sea. On
// Windows that binary is signed, and injecting the app breaks the copied
// signature beyond repair, so the sidecar could never be signed: build from
// a copy whose signature was removed while it was still intact (as Node's
// SEA docs advise).
let node = process.execPath;
if (process.platform === 'win32') {
  const signtool = findSigntool();
  if (signtool) {
    node = path.join(work, 'node.exe');
    fs.copyFileSync(process.execPath, node);
    // Fails harmlessly if this Node build was never signed.
    try { execSync(`"${signtool}" remove /s "${node}"`, { stdio: 'inherit' }); } catch { /* unsigned already */ }
  } else console.warn('signtool not found: the sidecar cannot be code signed');
}
execSync(`"${node}" --build-sea "${path.join(work, 'sea-config.json')}"`, { stdio: 'inherit' });
// macOS refuses to run the modified Node binary until it is re-signed.
if (process.platform === 'darwin') execSync(`codesign --sign - --force "${output}"`);
console.log(`Sidecar: ${path.relative(root, output)}`);

function findSigntool() {
  const kits = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  if (!fs.existsSync(kits)) return null;
  const versions = fs.readdirSync(kits).filter((v) => /^10\./.test(v)).sort().reverse();
  for (const v of versions) {
    const exe = path.join(kits, v, 'x64', 'signtool.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}
