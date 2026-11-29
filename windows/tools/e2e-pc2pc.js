'use strict';
// PC to PC: one copy of the app receives, a second copy finds it and casts its screen.
// Needs a display (xvfb-run on Linux).
const { _electron: electron } = require('playwright');
const path = require('path');
const fs = require('fs');
const os = require('os');

const launch = (tag) => electron.launch({
  executablePath: require('electron'),
  args: ['--no-sandbox', '--disable-gpu', path.join(__dirname, '..')],
  env: { ...process.env, DRIFTCAST_PROFILE: fs.mkdtempSync(path.join(os.tmpdir(), 'dc-' + tag + '-')) },
});

(async () => {
  const out = process.argv[2] || path.join(__dirname, '..', 'shots');
  fs.mkdirSync(out, { recursive: true });
  const tx = await launch('tx');
  const txWin = await tx.firstWindow();
  txWin.on('console', (m) => { if (!/Security Warning/.test(m.text())) console.log('[tx]', m.text()); });
  // list screens before the second window opens (X11 capture under xvfb trips over two windows)
  await txWin.click('#tab-cast');
  await txWin.waitForSelector('.source');
  const rx = await launch('rx');
  const rxWin = await rx.firstWindow();
  await rxWin.waitForSelector('#name:not(:empty)');

  // the sound tap turns Web Audio into 48 kHz stereo s16le blocks
  const tap = await txWin.evaluate(async () => {
    const ac = new AudioContext({ sampleRate: 48000 });
    await ac.audioWorklet.addModule('pcm-tap.js');
    const osc = ac.createOscillator();
    const node = new AudioWorkletNode(ac, 'pcm-tap', { outputChannelCount: [2] });
    const got = [];
    node.port.onmessage = (e) => got.push(new Int16Array(e.data));
    osc.connect(node); node.connect(ac.destination); osc.start();
    await new Promise((r) => setTimeout(r, 500));
    ac.close();
    return { blocks: got.length, len: got[0] && got[0].length, peak: got.length ? Math.max(...got[got.length - 1]) : 0 };
  });
  console.log('pcm tap', JSON.stringify(tap));

  await txWin.waitForSelector('.device', { timeout: 10000 });
  console.log('tx sees', await txWin.$$eval('.device b', (b) => b.map((x) => x.textContent)));
  await txWin.click('.device');
  await rxWin.waitForSelector('#ask:not([hidden])', { timeout: 10000 });
  console.log('rx asks:', await rxWin.textContent('#ask-title'));
  await rxWin.screenshot({ path: `${out}/pc2pc-allow.png` });
  await rxWin.click('#allow');
  await rxWin.waitForSelector('#watch.has-video', { timeout: 15000 });
  await rxWin.waitForTimeout(2000);
  console.log('rx stats', JSON.stringify(await rxWin.evaluate(() => window.dcStats)));
  await rxWin.screenshot({ path: `${out}/pc2pc-watching.png` });
  await rxWin.click('#stop', { force: true });
  await txWin.waitForSelector('#cast:not([hidden])', { timeout: 5000 });
  console.log('tx note after rx stopped:', await txWin.textContent('#cast-note'));
  await tx.close();
  await rx.close();
})().catch((e) => { console.error(e); process.exit(1); });
