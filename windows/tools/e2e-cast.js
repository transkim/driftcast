'use strict';
// End-to-end check of Cast this PC: opens the app, lets it find tools/fake-tv.js, casts,
// and saves screenshots. Needs a display (xvfb-run on Linux).
const { _electron: electron } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

(async () => {
  const out = process.argv[2] || path.join(__dirname, '..', 'shots');
  fs.mkdirSync(out, { recursive: true });
  const tv = spawn('node', [path.join(__dirname, 'fake-tv.js'), '8', path.join(out, 'cast.h264'), '1280'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let tvOut = '';
  tv.stdout.on('data', (d) => { tvOut += d; process.stdout.write(d); });
  const app = await electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--disable-gpu', path.join(__dirname, '..')], // the GPU path breaks X11 capture under xvfb
    env: { ...process.env, DRIFTCAST_PROFILE: fs.mkdtempSync(path.join(os.tmpdir(), 'dc-cast-')) },
  });
  const win = await app.firstWindow();
  win.on('console', (m) => { if (!/Security Warning/.test(m.text())) console.log('[renderer]', m.text()); });
  await win.click('#tab-cast');
  await win.waitForSelector('.source');
  await win.waitForSelector('.device', { timeout: 10000 });
  await win.waitForTimeout(500);
  await win.screenshot({ path: `${out}/cast-pick.png` });
  await win.click('.device');
  await win.waitForFunction(() => window.dcCastStats.frames > 20, null, { timeout: 15000 });
  await win.screenshot({ path: `${out}/cast-casting.png` });
  await new Promise((r) => tv.on('close', r));
  await win.waitForSelector('#cast:not([hidden])', { timeout: 5000 });
  console.log('cast stats', JSON.stringify(await win.evaluate(() => window.dcCastStats)));
  console.log('note:', await win.textContent('#cast-note'));
  await app.close();
  if (!/FAKE-TV \{/.test(tvOut)) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
