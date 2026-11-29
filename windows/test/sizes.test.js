'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../ui/sizes');

test('candidates follow the screen shape, multiples of 16, biggest first', () => {
  const c = S.candidates(1920, 1080);
  assert.deepStrictEqual(c[0], [1920, 1088]);
  assert.deepStrictEqual(c[3], [1280, 720]);
  for (const [w, h] of c) { assert.strictEqual(w % 16, 0); assert.strictEqual(h % 16, 0); }
});

test('small sources are not scaled up', () => {
  assert.deepStrictEqual(S.candidates(800, 600)[0], [800, 608]);
});

test('pick respects the quality cap and what the TV accepted', () => {
  assert.deepStrictEqual(S.pick(2560, 1440, 1920, null), [1920, 1088]);
  assert.deepStrictEqual(S.pick(1920, 1080, 1280, null), [1280, 720]);
  assert.deepStrictEqual(S.pick(1920, 1080, 1920, [[1280, 720], [960, 544]]), [1280, 720]);
  assert.deepStrictEqual(S.pick(1920, 1080, 1920, []), [480, 272]);
});
