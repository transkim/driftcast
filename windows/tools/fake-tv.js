'use strict';
// Pretends to be an Android TV running Driftcast: sends a beacon, accepts one cast,
// checks the packets and saves the video to an .h264 file so ffmpeg can prove it plays.
// usage: node tools/fake-tv.js <seconds> <out.h264> [maxLongSide]
const net = require('net');
const dgram = require('dgram');
const fs = require('fs');
const P = require('../src/protocol');

const secs = Number(process.argv[2] || 8);
const outFile = process.argv[3] || 'cast.h264';
const maxLong = Number(process.argv[4] || 1920);
const out = fs.createWriteStream(outFile);
const stats = { configs: 0, keys: 0, deltas: 0, pcm: 0, pcmBytes: 0, pings: 0, size: null, hello: null };

const server = net.createServer((s) => {
  let head = Buffer.alloc(0);
  let parser = null;
  s.on('data', (buf) => {
    if (!parser) {
      head = Buffer.concat([head, buf]);
      const got = P.takeLine(head);
      if (!got) return;
      stats.hello = JSON.parse(got.line.slice(P.HELLO.length));
      const sizes = (stats.hello.sizes || []).filter(([w, h]) => Math.max(w, h) <= maxLong);
      s.write(JSON.stringify({ ok: true, name: 'Fake TV', sizes }) + '\n');
      parser = new P.PacketParser();
      setTimeout(() => s.write(P.packet(P.T.REQUEST_KEY)), 1500);
      setTimeout(() => { s.write(P.packet(P.T.STOP)); setTimeout(() => finish(), 800); }, secs * 1000);
      buf = got.rest;
    }
    for (const p of parser.push(buf)) {
      if (p.type === P.T.VIDEO_CONFIG) {
        stats.configs++;
        stats.size = p.data.readUInt16BE(0) + 'x' + p.data.readUInt16BE(2);
        out.write(p.data.subarray(4));
      } else if (p.type === P.T.VIDEO_KEY || p.type === P.T.VIDEO_DELTA) {
        if (!stats.configs) throw new Error('frame before config');
        p.type === P.T.VIDEO_KEY ? stats.keys++ : stats.deltas++;
        out.write(p.data);
      } else if (p.type === P.T.AUDIO_PCM) { stats.pcm++; stats.pcmBytes += p.data.length; }
      else if (p.type === P.T.PING) stats.pings++;
    }
  });
  s.on('error', () => {});
});
function finish() {
  out.end(() => { console.log('FAKE-TV', JSON.stringify(stats)); process.exit(0); });
}
server.listen(47950, () => {
  const b = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  b.bind(() => {
    b.setBroadcast(true);
    const msg = Buffer.from(JSON.stringify({ app: 'driftcast', v: 1, id: 'fake-tv', name: 'Fake TV', kind: 'tv', port: 47950 }));
    const tick = () => { for (const to of [...P.broadcastTargets(), '127.0.0.1']) b.send(msg, P.BEACON_PORT, to, () => {}); };
    tick();
    setInterval(tick, 1000);
  });
});
setTimeout(() => { console.log('FAKE-TV timeout', JSON.stringify(stats)); process.exit(1); }, (secs + 60) * 1000);
