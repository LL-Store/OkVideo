/**
 * 双轨 xfade 合流前置判定自测：合格片段识别、相邻配对、规划失败回退。
 * `npm run test:xfade-pairs`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import type { Clip } from '../src/types.ts';
import { isXfadeEligible, buildXfadePairs } from '../src/export/xfadeEligibility.ts';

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

// 1. 普通铺满静态视频合格
assert.ok(isXfadeEligible(base({ id: 'a' })));

// 2. 非视频 / 倒放 / 关键帧动画 / 位移 / 缩放 / 翻转 / 裁剪 / 抠像 / 混合 / 发光 / 变速 不合格
assert.equal(isXfadeEligible(base({ id: 'b', kind: 'image' })), false);
assert.equal(isXfadeEligible(base({ id: 'c', reverse: true })), false);
assert.equal(
  isXfadeEligible(base({ id: 'd', keyframes: [{ time: 0, x: 0, y: 0, scale: 1, opacity: 1 }] })),
  false,
);
assert.equal(isXfadeEligible(base({ id: 'e', transform: { x: 10, y: 0, scale: 1, opacity: 1 } })), false);
assert.equal(isXfadeEligible(base({ id: 'f', transform: { x: 0, y: 0, scale: 1.2, opacity: 1 } })), false);
assert.equal(isXfadeEligible(base({ id: 'g', transform: { x: 0, y: 0, scale: 1, opacity: 1, flipH: true } })), false);
assert.equal(isXfadeEligible(base({ id: 'h', transform: { x: 0, y: 0, scale: 1, opacity: 1, crop: { left: 0.1, right: 0, top: 0, bottom: 0 } } })), false);
assert.equal(isXfadeEligible(base({ id: 'i', key: { color: '#00ff00', similarity: 0.3, blend: 0.1, spill: 0 } })), false);
assert.equal(isXfadeEligible(base({ id: 'j', blend: 'multiply' })), false);
assert.equal(isXfadeEligible(base({ id: 'k', filter: { brightness: 0, contrast: 0, saturation: 0, glow: 60 } })), false);
assert.equal(isXfadeEligible(base({ id: 'l', speed: 1.5 })), false);

// 3. 两相邻合格视频 + 后片挂叠化 → 命中一对，规划中点正确
const left = base({ id: 'l', start: 0, duration: 5, outPoint: 5 });
const right = base({
  id: 'r',
  start: 5,
  duration: 5,
  outPoint: 5,
  transition: { kind: 'dissolve', duration: 0.6 },
});
const pairs = buildXfadePairs([left, right]);
assert.equal(pairs.length, 1);
assert.equal(pairs[0].plan.midpoint, 5);
assert.equal(pairs[0].plan.transitionName, 'fade');

// 4. 后片无转场 → 不配
assert.equal(buildXfadePairs([left, base({ id: 'r2', start: 5, duration: 5, outPoint: 5 })]).length, 0);

// 5. 不相邻（有空档）→ 不配
const gap = base({ id: 'gap', start: 6, duration: 5, outPoint: 5 });
assert.equal(buildXfadePairs([left, gap]).length, 0);

// 6. 三片段两对都合格 → 两对
const m1 = base({ id: 'm1', start: 0, duration: 5, outPoint: 5 });
const m2 = base({ id: 'm2', start: 5, duration: 5, outPoint: 5, transition: { kind: 'black', duration: 0.5 } });
const m3 = base({ id: 'm3', start: 10, duration: 5, outPoint: 5, transition: { kind: 'slideLeft', duration: 0.4 } });
assert.equal(buildXfadePairs([m1, m2, m3]).length, 2);

console.log('xfade pairs tests passed: eligibility, adjacent pairing, plan fallback');
