/**
 * 合流单元分组自测：合格配对归为 xfade 单元，其余为 single，顺序保持时间序。
 * `npm run test:xfade-units`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import type { Clip } from '../src/types.ts';
import { buildTimelineUnits } from '../src/export/xfadeUnits.ts';

const base = (over: Partial<Clip> = {}): Clip => ({
  id: 'c',
  kind: 'video',
  name: '片段',
  source: '/v/clip.mp4',
  sourceDuration: 10,
  inPoint: 0,
  outPoint: 5,
  start: 0,
  duration: 5,
  speed: 1,
  volume: 1,
  fadeIn: 0,
  fadeOut: 0,
  transform: { x: 0, y: 0, scale: 1, opacity: 1 },
  filter: { brightness: 0, contrast: 0, saturation: 0 },
  hasAudio: false,
  ...over,
});

// 1. 无配对 → 全部 single，顺序不变
const only = [base({ id: 'a', start: 0 }), base({ id: 'b', start: 5 })];
const u1 = buildTimelineUnits(only);
assert.equal(u1.length, 2);
assert.ok(u1.every((u) => u.type === 'single'));

// 2. 一对合格 → 一个 xfade 单元，左右归属正确
const left = base({ id: 'l', start: 0, duration: 5, outPoint: 5 });
const right = base({
  id: 'r',
  start: 5,
  duration: 5,
  outPoint: 5,
  transition: { kind: 'dissolve', duration: 0.6 },
});
const u2 = buildTimelineUnits([left, right]);
assert.equal(u2.length, 1);
assert.equal(u2[0].type, 'xfade');
if (u2[0].type === 'xfade') {
  assert.equal(u2[0].pair.left.id, 'l');
  assert.equal(u2[0].pair.right.id, 'r');
}

// 3. 前单 + 配对 + 后单 → 顺序 single / xfade / single
const head = base({ id: 'h', start: 0, duration: 2, outPoint: 2 });
const midL = base({ id: 'ml', start: 2, duration: 5, outPoint: 5 });
const midR = base({
  id: 'mr',
  start: 7,
  duration: 5,
  outPoint: 5,
  transition: { kind: 'black', duration: 0.5 },
});
const tail = base({ id: 't', start: 12, duration: 3, outPoint: 3 });
const u3 = buildTimelineUnits([head, midL, midR, tail]);
assert.deepEqual(u3.map((u) => u.type), ['single', 'xfade', 'single']);

// 4. 中间片段带位移（不合格）→ 两对都不成立，全部 single
const k1 = base({ id: 'k1', start: 0, duration: 5, outPoint: 5 });
const k2 = base({
  id: 'k2',
  start: 5,
  duration: 5,
  outPoint: 5,
  transform: { x: 10, y: 0, scale: 1, opacity: 1 },
  transition: { kind: 'dissolve', duration: 0.6 },
});
const k3 = base({ id: 'k3', start: 10, duration: 5, outPoint: 5, transition: { kind: 'dissolve', duration: 0.5 } });
const u4 = buildTimelineUnits([k1, k2, k3]);
assert.ok(u4.every((u) => u.type === 'single'));

// 5. 三片段两对都合格 → 两个 xfade 单元
const m1 = base({ id: 'm1', start: 0, duration: 5, outPoint: 5 });
const m2 = base({ id: 'm2', start: 5, duration: 5, outPoint: 5, transition: { kind: 'black', duration: 0.5 } });
const m3 = base({ id: 'm3', start: 10, duration: 5, outPoint: 5, transition: { kind: 'slideLeft', duration: 0.4 } });
const u5 = buildTimelineUnits([m1, m2, m3]);
assert.equal(u5.length, 2);
assert.ok(u5.every((u) => u.type === 'xfade'));

console.log('xfade units tests passed: pairing grouping, order, fallback');
