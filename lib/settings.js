/**
 * lib/settings.js
 * ------------------------------------------------------------------
 * Keeps the viewer's localStorage in a file, for the desktop app only.
 * The app serves the page on a different port at every launch, and a
 * browser ties localStorage to the port, so on its own it would start out
 * empty each time. The page is served with a script that fills localStorage
 * from the file and sends later changes back (POST /api/settings).
 * ------------------------------------------------------------------
 */
const fs = require('fs');

/* { key: string }, as in localStorage. A missing or damaged file is empty. */
function readSettings(file) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch { return {}; }
}

/* Merges { key: string | null } into the file; null removes a key. Written
   to a temporary file first, so a crash can't leave half a file. */
function updateSettings(file, changes) {
  const settings = new Map(Object.entries(readSettings(file)));
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) settings.delete(key); else settings.set(key, String(value));
  }
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(Object.fromEntries(settings)), { mode: 0o600 });
  fs.renameSync(temp, file);
}

/* Runs in the page, before anything reads localStorage. */
function syncLocalStorage(saved) {
  localStorage.clear(); // left by an earlier launch that had the same port
  for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);

  let pending = null;
  let sending = false;
  async function send() {
    if (sending) return;
    sending = true; // one request at a time, so an older value can't land last
    while (pending) {
      const body = JSON.stringify(pending);
      pending = null;
      await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
        .catch((err) => console.error('Settings not saved:', err));
    }
    sending = false;
  }
  const { setItem, removeItem } = Storage.prototype;
  const changed = (storage, key, value) => {
    if (storage !== localStorage) return;
    pending = { ...pending, [key]: value };
    send();
  };
  Storage.prototype.setItem = function (key, value) {
    setItem.call(this, key, value);
    changed(this, key, String(value));
  };
  Storage.prototype.removeItem = function (key) {
    removeItem.call(this, key);
    changed(this, key, null);
  };
}

/* index.html with the script above as the first thing in <head>. */
function withSettings(html, file) {
  const saved = JSON.stringify(readSettings(file)).replace(/</g, '\\u003c');
  return String(html).replace('<head>', () => `<head>\n<script>(${syncLocalStorage})(${saved});</script>`);
}

module.exports = { readSettings, updateSettings, withSettings };
