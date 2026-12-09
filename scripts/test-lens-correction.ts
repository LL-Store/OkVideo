/**
 * 镜头畸变径向系数钳位与映射自测。直接跑 `npm run test:lens-correction`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import { clampLensDistort, lensK } from '../src/timeline/lensCorrection.ts';

// 钳位端点与非法回退
assert.equal(clampLensDistort(-150), -100, '低于下限钳到 -100');
assert.equal(clampLensDistort(150), 100, '高于上限钳到 100');
assert.equal(clampLensDistort(undefined), 0, 'undefined 回退 0');
assert.equal(clampLensDistort(Number.NaN), 0, 'NaN 回退 0');
assert.equal(clampLensDistort(45.6), 46, '四舍五入取整');

// 系数映射
assert.equal(lensK(100), 0.5, '满正映射 0.5');
assert.equal(lensK(-100), -0.5, '满负映射 -0.5');
assert.ok(Math.abs(lensK(50) - 0.25) < 1e-9, '50 映射 0.25');
assert.equal(lensK(0), 0, '0 映射 0');
assert.equal(lensK(undefined), 0, '非法输入系数回退 0');

console.log('lens-correction 自测通过');
