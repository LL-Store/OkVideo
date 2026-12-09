/**
 * 搁架截止频率钳位自测。直接跑 `npm run test:shelf`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  clampShelfBassFreq,
  clampShelfTrebleFreq,
  SHELF_BASS_DEFAULT,
  SHELF_TREBLE_DEFAULT,
} from '../src/timeline/shelf.ts';

// 低频搁架端点与非法回退
assert.equal(clampShelfBassFreq(10), 20, '低频低于下限钳到 20');
assert.equal(clampShelfBassFreq(600), 500, '低频高于上限钳到 500');
assert.equal(clampShelfBassFreq(undefined), SHELF_BASS_DEFAULT, 'undefined 回退 100');
assert.equal(clampShelfBassFreq(Number.NaN), SHELF_BASS_DEFAULT, 'NaN 回退 100');
assert.equal(clampShelfBassFreq(100.6), 101, '低频四舍五入取整');

// 高频搁架端点与非法回退
assert.equal(clampShelfTrebleFreq(500), 1000, '高频低于下限钳到 1000');
assert.equal(clampShelfTrebleFreq(20000), 16000, '高频高于上限钳到 16000');
assert.equal(clampShelfTrebleFreq(undefined), SHELF_TREBLE_DEFAULT, 'undefined 回退 3000');
assert.equal(clampShelfTrebleFreq(Infinity), SHELF_TREBLE_DEFAULT, 'Infinity 回退 3000');

console.log('shelf 自测通过');
