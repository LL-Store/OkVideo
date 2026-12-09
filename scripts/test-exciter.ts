/**
 * 高频激励起始频率钳位自测。直接跑 `npm run test:exciter`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  EXCITER_FREQ_DEFAULT,
  EXCITER_FREQ_MIN,
  EXCITER_FREQ_MAX,
  clampExciterFreq,
  clampExciterDrive,
  EXCITER_DRIVE_DEFAULT,
} from '../src/timeline/exciter.ts';

// 端点钳位
assert.equal(clampExciterFreq(0), EXCITER_FREQ_MIN, 'freq 低于下限钳到 2000Hz');
assert.equal(clampExciterFreq(99999), EXCITER_FREQ_MAX, 'freq 高于上限钳到 12000Hz');

// 非法/非有限/undefined 回退默认
assert.equal(clampExciterFreq(undefined), EXCITER_FREQ_DEFAULT, 'undefined 回退默认 7500Hz');
assert.equal(clampExciterFreq(Number.NaN), EXCITER_FREQ_DEFAULT, 'NaN 回退默认 7500Hz');
assert.equal(clampExciterFreq(Number.POSITIVE_INFINITY), EXCITER_FREQ_DEFAULT, '非有限回退默认 7500Hz');

// 域内保留，取整
assert.equal(clampExciterFreq(7500), 7500, '域内值原样');
assert.equal(clampExciterFreq(6666.6), 6667, '四舍五入取整');

// 谐波量端点钳位
assert.equal(clampExciterDrive(0), 0.1, 'drive 低于下限钳到 0.1');
assert.equal(clampExciterDrive(20), 10, 'drive 高于上限钳到 10');

// 非法/非有限/undefined 回退默认
assert.equal(clampExciterDrive(undefined), EXCITER_DRIVE_DEFAULT, 'drive undefined 回退 8.5');
assert.equal(clampExciterDrive(Number.NaN), EXCITER_DRIVE_DEFAULT, 'drive NaN 回退 8.5');
assert.equal(clampExciterDrive(-Infinity), EXCITER_DRIVE_DEFAULT, 'drive 非有限回退 8.5');

// 域内保留 1 位小数
assert.equal(clampExciterDrive(8.5), 8.5, 'drive 域内值原样');
assert.equal(clampExciterDrive(6.76), 6.8, 'drive 保留 1 位小数');

console.log('exciter 自测通过');
