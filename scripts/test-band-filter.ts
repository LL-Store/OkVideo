/**
 * 带通/带阻带宽 Q 值钳位自测。直接跑 `npm run test:band-filter`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import { BAND_Q_DEFAULT, BAND_Q_MIN, BAND_Q_MAX, clampBandQ } from '../src/timeline/bandFilter.ts';

// 端点钳位
assert.equal(clampBandQ(0), BAND_Q_MIN, 'Q 低于下限钳到 0.1');
assert.equal(clampBandQ(100), BAND_Q_MAX, 'Q 高于上限钳到 20');

// 非法/非有限/undefined 回退默认
assert.equal(clampBandQ(undefined), BAND_Q_DEFAULT, 'undefined 回退默认 1');
assert.equal(clampBandQ(Number.NaN), BAND_Q_DEFAULT, 'NaN 回退默认 1');
assert.equal(clampBandQ(Number.POSITIVE_INFINITY), BAND_Q_DEFAULT, '非有限回退默认 1');

// 域内保留，保留 1 位小数
assert.equal(clampBandQ(1), 1, '域内值原样');
assert.equal(clampBandQ(3.14), 3.1, '保留 1 位小数');
assert.equal(clampBandQ(0.15), 0.2, '1 位小数四舍五入');

console.log('band-filter 自测通过');
