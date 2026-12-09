/**
 * 实时电平表归一化自测：峰值 / 分贝 → 0…1 表显。直接跑 `npm run test:meter`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import { dbToLevel, peakToLevel } from '../src/preview/levelMeter.ts';

// 分贝归一化端点与钳位
assert.equal(dbToLevel(-60), 0, '下限 -60 dB → 0');
assert.equal(dbToLevel(0), 1, '上限 0 dB → 1');
assert.equal(dbToLevel(-120), 0, '低于下限钳到 0');
assert.equal(dbToLevel(10), 1, '高于上限钳到 1');
assert.equal(dbToLevel(NaN), 0, '非法分贝回退 0');

// 线性峰值映射
assert.equal(peakToLevel(0), 0, '零峰值 → 0');
assert.equal(peakToLevel(1), 1, '满峰值 → 1');
assert.equal(peakToLevel(-0.5), 0, '负峰值回退 0');
assert.equal(peakToLevel(Number.NaN), 0, 'NaN 回退 0');
assert.equal(peakToLevel(Number.POSITIVE_INFINITY), 0, 'Infinity 回退 0');

// 0.5 峰值 ≈ -6.02 dB，表显约 0.90
const half = peakToLevel(0.5);
assert.ok(half > 0.89 && half < 0.91, `0.5 峰值表显 ≈ 0.90，实际 ${half}`);

console.log('meter 自测通过');
