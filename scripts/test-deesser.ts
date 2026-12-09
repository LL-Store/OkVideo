/**
 * 去齿音频率钳位自测。直接跑 `npm run test:deesser`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import { DEESSER_FREQ_DEFAULT, DEESSER_FREQ_MIN, DEESSER_FREQ_MAX, clampDeesserFreq, clampDeesserMax, DEESSER_MAX_DEFAULT } from '../src/timeline/deesser.ts';

// 端点钳位
assert.equal(clampDeesserFreq(0), DEESSER_FREQ_MIN, '频率低于下限钳到 0.01');
assert.equal(clampDeesserFreq(2), DEESSER_FREQ_MAX, '频率高于上限钳到 0.95');

// 非法/非有限/undefined 回退默认
assert.equal(clampDeesserFreq(undefined), DEESSER_FREQ_DEFAULT, 'undefined 回退默认 0.5');
assert.equal(clampDeesserFreq(Number.NaN), DEESSER_FREQ_DEFAULT, 'NaN 回退默认 0.5');
assert.equal(clampDeesserFreq(Number.NEGATIVE_INFINITY), DEESSER_FREQ_DEFAULT, '非有限回退默认 0.5');

// 域内保留，保留 2 位小数
assert.equal(clampDeesserFreq(0.5), 0.5, '域内值原样');
assert.equal(clampDeesserFreq(0.344), 0.34, '保留 2 位小数');

// 最大去齿音量端点钳位
assert.equal(clampDeesserMax(-0.2), 0, '最大去齿低于下限钳到 0');
assert.equal(clampDeesserMax(1.4), 1, '最大去齿高于上限钳到 1');

// 非法/非有限/undefined 回退默认
assert.equal(clampDeesserMax(undefined), DEESSER_MAX_DEFAULT, '最大去齿 undefined 回退 0.5');
assert.equal(clampDeesserMax(Number.NaN), DEESSER_MAX_DEFAULT, '最大去齿 NaN 回退 0.5');
assert.equal(clampDeesserMax(Infinity), DEESSER_MAX_DEFAULT, '最大去齿 Infinity 回退 0.5');

// 域内保留 2 位小数
assert.equal(clampDeesserMax(0.5), 0.5, '最大去齿域内值原样');
assert.equal(clampDeesserMax(0.666), 0.67, '最大去齿保留 2 位小数');

console.log('deesser 自测通过');
