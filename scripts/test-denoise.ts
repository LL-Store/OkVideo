/**
 * 降噪强度钳位与亮度/色彩分调自测。直接跑 `npm run test:denoise`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import { clampDenoiseLevel, denoiseK, clampDenoiseChroma } from '../src/timeline/denoise.ts';

// 钳位端点与非法回退
assert.equal(clampDenoiseLevel(-5), 0, '低于下限钳到 0');
assert.equal(clampDenoiseLevel(150), 100, '高于上限钳到 100');
assert.equal(clampDenoiseLevel(undefined), 0, 'undefined 回退 0');
assert.equal(clampDenoiseLevel(Number.NaN), 0, 'NaN 回退 0');
assert.equal(clampDenoiseLevel(45.6), 46, '四舍五入取整');

// 归一化系数
assert.equal(denoiseK(0), 0, '0 强度系数 0');
assert.equal(denoiseK(100), 1, '满强度系数 1');
assert.ok(Math.abs(denoiseK(50) - 0.5) < 1e-9, '50 强度系数 0.5');

// 色彩降噪：0 / 未设置跟随亮度
assert.equal(clampDenoiseChroma(0, 60), 60, '色彩为 0 跟随亮度');
assert.equal(clampDenoiseChroma(undefined, 60), 60, '色彩未设置跟随亮度');
assert.equal(clampDenoiseChroma(30, 60), 30, '色彩独立取值');
assert.equal(clampDenoiseChroma(200, 60), 100, '色彩超上限钳到 100');

console.log('denoise 自测通过');
