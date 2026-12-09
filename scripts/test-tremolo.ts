/**
 * 震音频率与深度钳位自测。直接跑 `npm run test:tremolo`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  TREMOLO_RATE_DEFAULT,
  TREMOLO_RATE_MIN,
  TREMOLO_RATE_MAX,
  TREMOLO_DEPTH_DEFAULT,
  TREMOLO_DEPTH_MIN,
  TREMOLO_DEPTH_MAX,
  clampTremoloRate,
  clampTremoloDepth,
} from '../src/timeline/tremolo.ts';

// 频率端点与非法回退
assert.equal(clampTremoloRate(0), TREMOLO_RATE_MIN, '频率低于下限钳到 0.1Hz');
assert.equal(clampTremoloRate(999), TREMOLO_RATE_MAX, '频率高于上限钳到 20Hz');
assert.equal(clampTremoloRate(undefined), TREMOLO_RATE_DEFAULT, 'undefined 回退默认 5Hz');
assert.equal(clampTremoloRate(Number.NaN), TREMOLO_RATE_DEFAULT, 'NaN 回退默认 5Hz');
assert.equal(clampTremoloRate(6.66), 6.7, '频率保留 1 位小数');

// 深度端点与非法回退
assert.equal(clampTremoloDepth(-1), TREMOLO_DEPTH_MIN, '深度低于下限钳到 0');
assert.equal(clampTremoloDepth(2), TREMOLO_DEPTH_MAX, '深度高于上限钳到 1');
assert.equal(clampTremoloDepth(undefined), TREMOLO_DEPTH_DEFAULT, '深度 undefined 回退 0.5');
assert.equal(clampTremoloDepth(Number.NaN), TREMOLO_DEPTH_DEFAULT, '深度 NaN 回退 0.5');
assert.equal(clampTremoloDepth(0.6789), 0.679, '深度保留 3 位小数');

console.log('tremolo 自测通过');
