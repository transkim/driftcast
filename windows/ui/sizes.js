'use strict';
// Picture sizes offered to a receiver (same steps as the Android sender). Used by the UI and the tests.
(function (root) {
  const LONG_SIDES = [1920, 1600, 1440, 1280, 1088, 960, 864, 720, 640, 480];

  /** Scales w x h so the long side is at most L, rounded to multiples of 16. */
  function scaled(w, h, L) {
    const s = Math.min(1, L / Math.max(w, h));
    return [Math.max(16, Math.round((w * s) / 16) * 16), Math.max(16, Math.round((h * s) / 16) * 16)];
  }

  /** Every size we might send for a w x h source, biggest first, no repeats. */
  function candidates(w, h) {
    const seen = new Set();
    const out = [];
    for (const L of LONG_SIDES) {
      const c = scaled(w, h, L);
      const k = c[0] + 'x' + c[1];
      if (!seen.has(k)) { seen.add(k); out.push(c); }
    }
    return out;
  }

  /** Biggest candidate no wider than max that the receiver accepted (null list = anything). */
  function pick(w, h, max, accepted) {
    const ok = accepted ? new Set(accepted.map((a) => a[0] + 'x' + a[1])) : null;
    let last = null;
    for (const c of candidates(w, h)) {
      if (Math.max(c[0], c[1]) > max) continue;
      last = c;
      if (!ok || ok.has(c[0] + 'x' + c[1])) return c;
    }
    return last || scaled(w, h, 480);
  }

  const api = { LONG_SIDES, scaled, candidates, pick };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DriftcastSizes = api;
})(this);
