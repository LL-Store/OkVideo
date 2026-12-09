/**
 * 小波降噪分解层数钳位自测。直接跑 `npm run test:wavelet`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  WAVELET_LEVELS_DEFAULT,
  WAVELET_LEVELS_MIN,
  WAVELET_LEVELS_MAX,
  clampWaveletLevels,
} from '../src/timeline/wavelet.ts';

// 端点钳位
assert.equal(clampWaveletLevels(0), WAVELET_LEVELS_MIN, '层数低于下限钳到 1');
assert.equal(clampWaveletLevels(20), WAVELET_LEVELS_MAX, '层数高于上限钳到 12');

// 非法/非有限/undefined 回退默认
assert.equal(clampWaveletLevels(undefined), WAVELET_LEVELS_DEFAULT, 'undefined 回退默认 10');
assert.equal(clampWaveletLevels(Number.NaN), WAVELET_LEVELS_DEFAULT, 'NaN 回退默认 10');
assert.equal(clampWaveletLevels(-Infinity), WAVELET_LEVELS_DEFAULT, '非有限回退默认 10');

// 域内保留，取整
assert.equal(clampWaveletLevels(10), 10, '域内值原样');
assert.equal(clampWaveletLevels(7.6), 8, '四舍五入取整');

console.log('wavelet 自测通过');
