/**
 * 颤音频率钳位自测。直接跑 `npm run test:vibrato`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  VIBRATO_RATE_DEFAULT,
  VIBRATO_RATE_MIN,
  VIBRATO_RATE_MAX,
  VIBRATO_DEPTH_DEFAULT,
  VIBRATO_DEPTH_MIN,
  VIBRATO_DEPTH_MAX,
  clampVibratoRate,
  clampVibratoDepth,
} from '../src/timeline/vibrato.ts';

// 端点钳位
assert.equal(clampVibratoRate(0), VIBRATO_RATE_MIN, '频率低于下限钳到 0.1Hz');
assert.equal(clampVibratoRate(999), VIBRATO_RATE_MAX, '频率高于上限钳到 20Hz');

// 非法/非有限/undefined 回退默认
assert.equal(clampVibratoRate(undefined), VIBRATO_RATE_DEFAULT, 'undefined 回退默认 5Hz');
assert.equal(clampVibratoRate(Number.NaN), VIBRATO_RATE_DEFAULT, 'NaN 回退默认 5Hz');
assert.equal(clampVibratoRate(Number.NEGATIVE_INFINITY), VIBRATO_RATE_DEFAULT, '非有限回退默认 5Hz');

// 域内保留，保留 1 位小数
assert.equal(clampVibratoRate(5), 5, '域内值原样');
assert.equal(clampVibratoRate(6.66), 6.7, '1 位小数四舍五入');

// 深度端点与非法回退
assert.equal(clampVibratoDepth(-1), VIBRATO_DEPTH_MIN, '深度低于下限钳到 0');
assert.equal(clampVibratoDepth(2), VIBRATO_DEPTH_MAX, '深度高于上限钳到 1');
assert.equal(clampVibratoDepth(undefined), VIBRATO_DEPTH_DEFAULT, '深度 undefined 回退 0.5');
assert.equal(clampVibratoDepth(Number.NaN), VIBRATO_DEPTH_DEFAULT, '深度 NaN 回退 0.5');
assert.equal(clampVibratoDepth(0.6789), 0.679, '深度保留 3 位小数');

console.log('vibrato 自测通过');
