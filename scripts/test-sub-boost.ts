/**
 * 低音增强截止频率钳位自测。直接跑 `npm run test:sub-boost`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  SUBBOOST_CUTOFF_DEFAULT,
  SUBBOOST_CUTOFF_MIN,
  SUBBOOST_CUTOFF_MAX,
  clampSubBoostCutoff,
} from '../src/timeline/subBoost.ts';

// 端点钳位
assert.equal(clampSubBoostCutoff(0), SUBBOOST_CUTOFF_MIN, 'cutoff 低于下限钳到 20Hz');
assert.equal(clampSubBoostCutoff(999), SUBBOOST_CUTOFF_MAX, 'cutoff 高于上限钳到 200Hz');

// 非法/非有限/undefined 回退默认
assert.equal(clampSubBoostCutoff(undefined), SUBBOOST_CUTOFF_DEFAULT, 'undefined 回退默认 100Hz');
assert.equal(clampSubBoostCutoff(Number.NaN), SUBBOOST_CUTOFF_DEFAULT, 'NaN 回退默认 100Hz');
assert.equal(clampSubBoostCutoff(Number.NEGATIVE_INFINITY), SUBBOOST_CUTOFF_DEFAULT, '非有限回退默认 100Hz');

// 域内保留，取整
assert.equal(clampSubBoostCutoff(100), 100, '域内值原样');
assert.equal(clampSubBoostCutoff(88.6), 89, '四舍五入取整');

console.log('sub-boost 自测通过');
