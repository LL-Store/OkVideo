/** 波形峰值归一化纯函数自测。 */

import assert from 'node:assert/strict';
import { normalizePeaks } from '../src/media/waveformPeaks.ts';

// 空数组回退空
assert.deepEqual(normalizePeaks([]), []);

// 全零不除零，原样返回全零
assert.deepEqual(normalizePeaks([0, 0, 0]), [0, 0, 0]);

// 按最大值归一到 0..1，最大桶为 1
const norm = normalizePeaks([0.2, 0.8, 0.4]);
assert.ok(Math.abs(norm[1] - 1) < 1e-9);
assert.ok(Math.abs(norm[0] - 0.25) < 1e-9);
assert.ok(Math.abs(norm[2] - 0.5) < 1e-9);

// 负值 / 非有限值按 0 处理，结果钳在 0..1
const dirty = normalizePeaks([-0.5, NaN, 1.2, 0.6]);
assert.deepEqual(dirty[0], 0);
assert.deepEqual(dirty[1], 0);
assert.ok(Math.abs(dirty[2] - 1) < 1e-9);
assert.ok(Math.abs(dirty[3] - 0.5) < 1e-9);

console.log('waveform normalizePeaks tests passed: empty, all-zero, scale to max, dirty clamp');
