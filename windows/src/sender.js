'use strict';
// "Cast this PC": finds Driftcast screens on the Wi-Fi and streams this PC's screen to one.
// The window (ui/cast.js) captures and encodes; this side does discovery and the network.
const { ipcMain, desktopCapturer, session: eSession } = require('electron');
const net = require('net');
const dgram = require('dgram');
const P = require('./protocol');

const KIND_ORDER = { tv: 0, pc: 1, tablet: 2, phone: 3 };

let ctx = null; // { send, settings(), version, window() }
const devices = new Map();
let discSock = null;
let expireTimer = null;
let picked = null; // { sourceId, sound } for the next getDisplayMedia call
let cast = null;   // current outgoing cast

function deviceList() {
  return [...devices.values()]
    .map(({ id, name, kind, host, port }) => ({ id, name, kind, host, port }))
    .sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || a.name.localeCompare(b.name));
}
const pushDevices = () => ctx.send('devices', deviceList());

function startDiscovery() {
  stopDiscovery();
  discSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  discSock.on('error', (e) => {
    console.warn('discovery', e.message);
    ctx.send('cast-note', 'Could not listen for screens (' + e.code + '). You can still enter an address.');
  });
  discSock.on('message', (msg, rinfo) => {
    let b;
    try { b = JSON.parse(msg.toString('utf8')); } catch { return; }
    if (!b || b.app !== 'driftcast' || !b.id || b.id === ctx.settings().id) return;
    const d = {
      id: String(b.id),
      name: String(b.name || 'Screen').slice(0, 60),
      kind: String(b.kind || 'tv'),
      host: rinfo.address,
      port: Number(b.port) || P.STREAM_PORT,
      seen: Date.now(),
    };
    const prev = devices.get(d.id);
    devices.set(d.id, d);
    if (!prev || prev.name !== d.name || prev.host !== d.host || prev.port !== d.port || prev.kind !== d.kind) pushDevices();
  });
  discSock.bind(P.BEACON_PORT);
  expireTimer = setInterval(() => {
    let changed = false;
    for (const [id, d] of devices) if (Date.now() - d.seen > 4500) { devices.delete(id); changed = true; }
    if (changed) pushDevices();
  }, 1000);
}
function stopDiscovery() {
  if (expireTimer) clearInterval(expireTimer);
  expireTimer = null;
  if (discSock) { try { discSock.close(); } catch {} discSock = null; }
}

// ---------- the outgoing cast ----------
function connect({ host, port, name, sizes, audio }) {
  return new Promise((resolve) => {
    if (cast) endCast(null);
    const socket = net.connect({ host, port: port || P.STREAM_PORT });
    const me = { socket, name: name || host, stage: 'connect', csd: null, cw: 0, ch: 0, dropping: false, ping: null };
    cast = me;
    let head = Buffer.alloc(0);
    let parser = null;
    const answer = (r) => { if (me.stage !== 'done-handshake') { me.stage = 'done-handshake'; resolve(r); } };

    socket.setNoDelay(true);
    socket.setTimeout(6000);
    socket.on('timeout', () => {
      answer({ ok: false, reason: me.stage === 'connect' ? 'Could not reach ' + me.name + '. Same Wi-Fi?' : me.name + ' did not answer' });
      socket.destroy();
    });
    socket.on('error', (e) => {
      answer({ ok: false, reason: e.code === 'ECONNREFUSED' ? me.name + ' is not ready to receive. Open Driftcast on it.'
        : 'Could not reach ' + me.name + '. Same Wi-Fi?' });
    });
    socket.on('close', () => {
      answer({ ok: false, reason: 'Connection to ' + me.name + ' was lost' });
      if (cast === me) endCast(parser ? 'Connection to ' + me.name + ' was lost' : null);
    });
    socket.on('connect', () => {
      me.stage = 'hello';
      socket.setTimeout(65000); // the TV may wait up to a minute for someone to press Allow
      const s = ctx.settings();
      const hello = {
        name: s.name, id: s.id, audio: !!audio, kind: 'pc', model: 'Windows PC', app: ctx.version, sizes: sizes || [],
      };
      socket.write(P.HELLO + JSON.stringify(hello) + '\n');
    });
    socket.on('data', (buf) => {
      if (!parser) {
        head = Buffer.concat([head, buf]);
        if (head.length > 4096) return socket.destroy();
        const got = P.takeLine(head);
        if (!got) return;
        let reply = {};
        try { reply = JSON.parse(got.line); } catch {}
        if (!reply.ok) {
          answer({ ok: false, reason: reply.reason === 'busy' ? me.name + ' is showing another device' : me.name + ' said no' });
          socket.destroy();
          return;
        }
        socket.setTimeout(0);
        parser = new P.PacketParser();
        me.ping = setInterval(() => write(me, P.packet(P.T.PING)), 3000);
        answer({ ok: true, name: reply.name || me.name, sizes: Array.isArray(reply.sizes) ? reply.sizes : null });
        buf = got.rest;
        if (!buf.length) return;
      }
      let list;
      try { list = parser.push(buf); } catch { return socket.destroy(); }
      for (const p of list) {
        if (p.type === P.T.REQUEST_KEY) ctx.send('cast-key');
        else if (p.type === P.T.STOP) endCast(me.name + ' stopped the cast');
      }
    });
  });
}

function write(me, buf) {
  if (me.socket.destroyed) return;
  try { me.socket.write(buf); } catch {}
}

/** One encoded picture from the window. Sends a new VIDEO_CONFIG whenever SPS/PPS or size change. */
function onFrame({ key, pts, data, w, h }) {
  const me = cast;
  if (!me || me.stage !== 'done-handshake' || me.socket.destroyed) return;
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (key) {
    const nals = P.splitNals(bytes);
    const sps = nals.find((n) => n.type === 7);
    const pps = nals.find((n) => n.type === 8);
    if (sps && pps) {
      const csd = Buffer.concat([sps.data, pps.data]);
      if (!me.csd || !me.csd.equals(csd) || me.cw !== w || me.ch !== h) {
        me.csd = csd; me.cw = w; me.ch = h;
        const cfg = Buffer.alloc(4 + csd.length);
        cfg.writeUInt16BE(w, 0);
        cfg.writeUInt16BE(h, 2);
        csd.copy(cfg, 4);
        write(me, P.packet(P.T.VIDEO_CONFIG, 0, cfg));
      }
    }
    if (!me.csd) return; // the receiver can't start without SPS/PPS
  } else if (!me.csd) {
    return;
  }
  // Wi-Fi can't keep up: skip pictures until the queue drains, then restart from a key frame
  const backlog = me.socket.writableLength;
  if (!key && (me.dropping || backlog > 1.5 * 1024 * 1024)) {
    if (!me.dropping) { me.dropping = true; ctx.send('cast-key'); }
    return;
  }
  if (key) {
    if (backlog > 3 * 1024 * 1024) { me.dropping = true; ctx.send('cast-key'); return; }
    me.dropping = false;
  }
  write(me, P.packet(key ? P.T.VIDEO_KEY : P.T.VIDEO_DELTA, pts, bytes));
}

function onPcm(data) {
  const me = cast;
  if (!me || me.stage !== 'done-handshake' || me.socket.destroyed) return;
  if (me.socket.writableLength > 2 * 1024 * 1024) return;
  write(me, P.packet(P.T.AUDIO_PCM, 0, Buffer.from(data.buffer, data.byteOffset, data.byteLength)));
}

/** Ends the cast. message null = ended by this PC (no notice needed). */
function endCast(message) {
  const me = cast;
  if (!me) return;
  cast = null;
  if (me.ping) clearInterval(me.ping);
  if (!me.socket.destroyed) {
    write(me, P.packet(P.T.BYE));
    me.socket.end();
    setTimeout(() => me.socket.destroy(), 500);
  }
  ctx.send('cast-ended', { message });
}

let lastSources = [];
/** Screens and windows that can be shown. Gives up after 5 s (some capture drivers hang) and reuses the last list. */
async function sources(thumbs) {
  const thumbnailSize = thumbs ? { width: 320, height: 180 } : { width: 0, height: 0 };
  const get = (types) => Promise.race([
    desktopCapturer.getSources({ types, thumbnailSize }).catch(() => null),
    new Promise((r) => setTimeout(() => r(null), 5000)),
  ]);
  const screens = await get(['screen']);
  const windows = await get(['window']);
  if (screens || windows) {
    const keep = (list, prefix) => list || lastSources.filter((s) => s.id.startsWith(prefix));
    lastSources = [...keep(screens, 'screen:'), ...keep(windows, 'window:')]
      .map((s) => ({ id: s.id, name: s.name, thumbnail: s.thumbnail }));
  }
  return lastSources;
}

function init(c) {
  ctx = c;
  // getDisplayMedia() in the window gets the screen or window picked in our own list
  eSession.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
    try {
      const want = picked;
      let src = want && lastSources.find((s) => s.id === want.sourceId);
      if (!src) src = (await sources(false)).find((s) => s.id.startsWith('screen:'));
      if (!src) return cb({});
      const streams = { video: { id: src.id, name: src.name } };
      if (want && want.sound !== 'pc' && process.platform === 'win32') {
        streams.audio = want.sound === 'tv' ? 'loopbackWithMute' : 'loopback';
      }
      cb(streams);
    } catch (e) {
      console.warn('display media', e);
      cb({});
    }
  });

  ipcMain.handle('devices', () => deviceList());
  ipcMain.handle('cast-sources', async () => {
    const all = await sources(true);
    const own = c.window() ? c.window().getMediaSourceId() : '';
    return all
      .filter((s) => s.id !== own && s.name)
      .map((s) => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), thumb: !s.thumbnail || s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL() }));
  });
  ipcMain.handle('cast-prepare', (_e, p) => { picked = { sourceId: String(p.sourceId || ''), sound: String(p.sound || 'tv') }; return true; });
  ipcMain.handle('cast-connect', (_e, target) => connect(target));
  ipcMain.on('cast-frame', (_e, f) => onFrame(f));
  ipcMain.on('cast-pcm', (_e, d) => onPcm(d));
  ipcMain.on('cast-stop', (_e, message) => endCast(message || null));
  startDiscovery();
}

module.exports = { init, startDiscovery, stopDiscovery, endCast };
