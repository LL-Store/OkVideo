/**
 * 三段 EQ 中心频率钳位自测。直接跑 `npm run test:eq`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  clampEqLowFreq,
  clampEqMidFreq,
  clampEqHighFreq,
  clampEqQ,
  EQ_LOW_FREQ_DEFAULT,
  EQ_MID_FREQ_DEFAULT,
  EQ_HIGH_FREQ_DEFAULT,
  EQ_Q_DEFAULT,
} from '../src/timeline/eq.ts';

// 低频端点与非法回退
assert.equal(clampEqLowFreq(10), 20, '低频低于下限钳到 20');
assert.equal(clampEqLowFreq(600), 500, '低频高于上限钳到 500');
assert.equal(clampEqLowFreq(undefined), EQ_LOW_FREQ_DEFAULT, 'undefined 回退 250');
assert.equal(clampEqLowFreq(Number.NaN), EQ_LOW_FREQ_DEFAULT, 'NaN 回退 250');
assert.equal(clampEqLowFreq(250.6), 251, '低频四舍五入取整');

// 中频端点与非法回退
assert.equal(clampEqMidFreq(100), 200, '中频低于下限钳到 200');
assert.equal(clampEqMidFreq(9000), 5000, '中频高于上限钳到 5000');
assert.equal(clampEqMidFreq(undefined), EQ_MID_FREQ_DEFAULT, 'undefined 回退 1000');
assert.equal(clampEqMidFreq(Number.NaN), EQ_MID_FREQ_DEFAULT, 'NaN 回退 1000');

// 高频端点与非法回退
assert.equal(clampEqHighFreq(500), 1000, '高频低于下限钳到 1000');
assert.equal(clampEqHighFreq(20000), 16000, '高频高于上限钳到 16000');
assert.equal(clampEqHighFreq(undefined), EQ_HIGH_FREQ_DEFAULT, 'undefined 回退 4000');
assert.equal(clampEqHighFreq(Infinity), EQ_HIGH_FREQ_DEFAULT, 'Infinity 回退 4000');

// 带宽 Q 端点与非法回退
assert.equal(clampEqQ(0), 0.1, 'Q 低于下限钳到 0.1');
assert.equal(clampEqQ(10), 5, 'Q 高于上限钳到 5');
assert.equal(clampEqQ(undefined), EQ_Q_DEFAULT, 'Q undefined 回退 1');
assert.equal(clampEqQ(Number.NaN), EQ_Q_DEFAULT, 'Q NaN 回退 1');
assert.equal(clampEqQ(2.34), 2.3, 'Q 保留 1 位小数');

console.log('eq 自测通过');
