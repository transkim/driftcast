'use strict';
/* global driftcast, DriftcastSizes, VideoEncoder, VideoFrame, MediaStreamTrackProcessor */
// Cast this PC: capture a screen or window, encode H.264 with WebCodecs, hand packets to main.
(() => {
  const $ = (id) => document.getElementById(id);
  const dc = window.driftcast;
  const FPS = 30;
  const KEY_EVERY_MS = 2000;
  const KIND = { tv: 'TV', pc: 'Computer', phone: 'Phone', tablet: 'Tablet' };
  const store = {
    get: (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  };
  const castStats = (window.dcCastStats = { frames: 0, keys: 0, pcm: 0, size: null, codec: null, hw: null });

  // ---------- tabs ----------
  function showTab(which) {
    $('tab-receive').classList.toggle('on', which === 'receive');
    $('tab-cast').classList.toggle('on', which === 'cast');
    $('idle').hidden = which !== 'receive';
    $('cast').hidden = which !== 'cast';
    store.set('tab', which);
    if (which === 'cast') loadSources();
  }
  $('tab-receive').addEventListener('click', () => showTab('receive'));
  $('tab-cast').addEventListener('click', () => showTab('cast'));

  // ---------- options ----------
  $('quality').value = store.get('quality', 'sharp');
  $('sound').value = store.get('sound', 'tv');
  $('quality').addEventListener('change', () => store.set('quality', $('quality').value));
  $('sound').addEventListener('change', () => store.set('sound', $('sound').value));
  if (dc.platform !== 'win32') $('sound-row').hidden = true; // system sound capture is Windows only

  // ---------- what to show ----------
  let sourceId = null;
  async function loadSources() {
    let list = [];
    try { list = await dc.castSources(); } catch (e) { console.warn('sources', e); }
    if (!list.some((s) => s.id === sourceId)) sourceId = (list.find((s) => s.screen) || list[0] || {}).id || null;
    const box = $('sources');
    box.textContent = '';
    for (const s of list) {
      const b = document.createElement('button');
      b.className = 'source' + (s.id === sourceId ? ' on' : '');
      b.title = s.name;
      if (s.thumb) { const img = document.createElement('img'); img.src = s.thumb; img.alt = ''; b.appendChild(img); }
      else { const d = document.createElement('div'); d.className = 'blank'; b.appendChild(d); }
      const t = document.createElement('span');
      t.textContent = s.screen ? (s.name === 'Entire screen' || /^Screen \d/.test(s.name) ? s.name : 'Screen: ' + s.name) : s.name;
      b.appendChild(t);
      b.addEventListener('click', () => {
        sourceId = s.id;
        for (const x of box.children) x.classList.toggle('on', x === b);
      });
      box.appendChild(b);
    }
  }

  // ---------- where to show it ----------
  function showDevices(list) {
    const box = $('devices');
    box.textContent = '';
    for (const d of list) {
      const b = document.createElement('button');
      b.className = 'device';
      const n = document.createElement('b');
      n.textContent = d.name;
      const k = document.createElement('small');
      k.textContent = (KIND[d.kind] || 'Screen') + ' · ' + d.host;
      b.append(n, k);
      b.addEventListener('click', () => startCast({ host: d.host, port: d.port, name: d.name }));
      box.appendChild(b);
    }
    $('no-devices').hidden = list.length > 0;
  }
  dc.devices().then(showDevices);
  dc.onDevices(showDevices);
  dc.onCastNote((m) => { $('cast-note').textContent = m; });

  $('manual-go').addEventListener('click', () => {
    const v = $('manual-addr').value.trim();
    const m = /^([0-9]{1,3}(?:\.[0-9]{1,3}){3}|[a-z0-9.-]+)(?::(\d+))?$/i.exec(v);
    if (!m) { $('cast-note').textContent = 'Type the address shown on the TV, like 192.168.1.20'; return; }
    store.set('manual', v);
    startCast({ host: m[1], port: m[2] ? Number(m[2]) : 47900, name: m[1] });
  });
  $('manual-addr').value = store.get('manual', '');
  $('manual-addr').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('manual-go').click(); });

  // ---------- casting ----------
  let cast = null;

  function setState(state, detail) {
    $('cast-state').textContent = state;
    $('cast-detail').textContent = detail || '';
  }

  async function pickEncoder(w, h, bitrate) {
    const base = { width: w, height: h, bitrate, framerate: FPS, latencyMode: 'realtime', bitrateMode: 'variable', avc: { format: 'annexb' } };
    // Constrained Baseline plays on every TV; level 4.0 covers 1080p30
    for (const codec of ['avc1.42E028', 'avc1.4D4028', 'avc1.640028']) {
      for (const hardwareAcceleration of ['prefer-hardware', 'no-preference', 'prefer-software']) {
        const cfg = { ...base, codec, hardwareAcceleration };
        try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch {}
      }
    }
    return null;
  }

  async function startCast(target) {
    if (cast) return;
    if (!sourceId) await loadSources();
    const sound = dc.platform === 'win32' ? $('sound').value : 'pc';
    const sharp = $('quality').value === 'sharp';
    const me = (cast = { target, stream: null, encoder: null, ticker: null, audio: null, last: null, live: false, wantKey: true });
    $('cast-note').textContent = '';
    $('cast-to').textContent = target.name;
    setState('Connecting…');
    $('home').hidden = true;
    $('casting').hidden = false;

    try {
      await dc.castPrepare({ sourceId, sound });
      me.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: FPS }, audio: sound !== 'pc' });
      if (cast !== me) return cleanup(me);
      const vt = me.stream.getVideoTracks()[0];
      if (!vt) throw new Error('Could not capture the screen');
      vt.addEventListener('ended', () => { if (cast === me) stopCast('The window you were showing was closed'); });

      // newest captured picture; the ticker re-sends it so a still screen keeps the TV fed
      const reader = new MediaStreamTrackProcessor({ track: vt }).readable.getReader();
      const first = await reader.read();
      if (first.done) throw new Error('Could not capture the screen');
      me.last = first.value;
      (async () => {
        for (;;) {
          const { value, done } = await reader.read();
          if (done || cast !== me) { if (value) value.close(); break; }
          if (me.last) me.last.close();
          me.last = value;
        }
      })().catch(() => {});

      const srcW = me.last.displayWidth, srcH = me.last.displayHeight;
      const hasAudio = me.stream.getAudioTracks().length > 0;
      setState('Waiting for ' + target.name + ' to allow…', 'Press Allow on the TV.');
      const reply = await dc.castConnect({ ...target, sizes: DriftcastSizes.candidates(srcW, srcH), audio: hasAudio });
      if (cast !== me) return cleanup(me);
      if (!reply.ok) return stopCast(reply.reason, true);
      if (reply.name) $('cast-to').textContent = reply.name;

      const [w, h] = DriftcastSizes.pick(srcW, srcH, sharp ? 1920 : 1280, reply.sizes);
      const cfg = await pickEncoder(w, h, sharp ? 8_000_000 : 5_000_000);
      if (!cfg) throw new Error('This PC has no H.264 video encoder');
      castStats.size = w + 'x' + h; castStats.codec = cfg.codec; castStats.hw = cfg.hardwareAcceleration;
      me.encoder = new VideoEncoder({
        output: (chunk) => {
          if (cast !== me) return;
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          const key = chunk.type === 'key';
          castStats.frames++;
          if (key) castStats.keys++;
          dc.castFrame({ key, pts: chunk.timestamp, data, w, h });
        },
        error: (e) => { if (cast === me) stopCast('The video encoder stopped: ' + e.message, true); },
      });
      me.encoder.configure(cfg);

      // draw into a fixed-size picture (black bars if a window changes shape)
      const canvas = new OffscreenCanvas(w, h);
      const g = canvas.getContext('2d', { alpha: false });
      const t0 = performance.now();
      let lastKey = 0;
      me.ticker = new Worker('ticker.js');
      me.ticker.onmessage = () => {
        if (cast !== me || !me.last || me.encoder.state !== 'configured') return;
        if (me.encoder.encodeQueueSize > 2) return; // encoder is behind: skip this tick
        const f = me.last;
        const s = Math.min(w / f.displayWidth, h / f.displayHeight);
        const dw = Math.round(f.displayWidth * s), dh = Math.round(f.displayHeight * s);
        g.fillStyle = '#000';
        if (dw < w || dh < h) g.fillRect(0, 0, w, h);
        try { g.drawImage(f, (w - dw) >> 1, (h - dh) >> 1, dw, dh); } catch { return; }
        const now = performance.now();
        const frame = new VideoFrame(canvas, { timestamp: Math.round((now - t0) * 1000) });
        const keyFrame = me.wantKey || now - lastKey >= KEY_EVERY_MS;
        if (keyFrame) { me.wantKey = false; lastKey = now; }
        me.encoder.encode(frame, { keyFrame });
        frame.close();
      };
      me.ticker.postMessage(Math.round(1000 / FPS));

      if (hasAudio) await startAudio(me);
      me.live = true;
      setState('Casting to', w + ' × ' + h + (hasAudio ? (sound === 'tv' ? ', sound on the TV' : ', sound on both') : ', picture only'));
    } catch (e) {
      console.warn('cast failed', e);
      if (cast === me) stopCast(e && e.message ? e.message : 'Casting failed', true);
    }
  }

  async function startAudio(me) {
    const ac = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    me.audio = ac;
    await ac.audioWorklet.addModule('pcm-tap.js');
    const src = ac.createMediaStreamSource(new MediaStream(me.stream.getAudioTracks()));
    const tap = new AudioWorkletNode(ac, 'pcm-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    tap.port.onmessage = (e) => { if (cast === me) { castStats.pcm++; dc.castPcm(new Uint8Array(e.data)); } };
    src.connect(tap);
    tap.connect(ac.destination); // silent: keeps the tap running
    if (ac.state !== 'running') await ac.resume().catch(() => {});
  }

  function cleanup(me) {
    if (me.ticker) { me.ticker.terminate(); me.ticker = null; }
    if (me.encoder && me.encoder.state !== 'closed') { try { me.encoder.close(); } catch {} }
    if (me.audio) { me.audio.close().catch(() => {}); me.audio = null; }
    if (me.stream) for (const t of me.stream.getTracks()) t.stop();
    if (me.last) { try { me.last.close(); } catch {} me.last = null; }
  }

  /** Ends the cast. tell = the main side should hang up too. */
  function stopCast(message, tell = true) {
    const me = cast;
    if (!me) return;
    cast = null;
    cleanup(me);
    if (tell) dc.castStop();
    $('casting').hidden = true;
    $('home').hidden = false;
    $('cast-note').textContent = message || '';
  }

  dc.onCastKey(() => { if (cast) cast.wantKey = true; });
  dc.onCastEnded(({ message }) => { if (cast && cast.live) stopCast(message || 'Cast ended', false); });
  $('cast-stop').addEventListener('click', () => stopCast(''));
  $('cast-min').addEventListener('click', () => dc.minimize());

  showTab(store.get('tab', 'receive') === 'cast' ? 'cast' : 'receive');
})();
