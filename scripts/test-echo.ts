/**
 * 回声延迟 / 衰减钳位自测。直接跑 `npm run test:echo`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  clampEchoDelay,
  clampEchoDecay,
  clampEchoInGain,
  clampEchoOutGain,
  ECHO_DELAY_DEFAULT,
  ECHO_DECAY_DEFAULT,
  ECHO_IN_GAIN_DEFAULT,
  ECHO_OUT_GAIN_DEFAULT,
} from '../src/timeline/echo.ts';

// 延迟端点与非法回退
assert.equal(clampEchoDelay(10), 20, '延迟低于下限钳到 20');
assert.equal(clampEchoDelay(400), 300, '延迟高于上限钳到 300');
assert.equal(clampEchoDelay(undefined), ECHO_DELAY_DEFAULT, 'undefined 回退 40');
assert.equal(clampEchoDelay(Number.NaN), ECHO_DELAY_DEFAULT, 'NaN 回退 40');
assert.equal(clampEchoDelay(40.6), 41, '延迟四舍五入取整');

// 衰减端点与非法回退
assert.equal(clampEchoDecay(0), 0.05, '衰减低于下限钳到 0.05');
assert.equal(clampEchoDecay(0.9), 0.6, '衰减高于上限钳到 0.6');
assert.equal(clampEchoDecay(undefined), ECHO_DECAY_DEFAULT, 'undefined 回退 0.3');
assert.equal(clampEchoDecay(Number.NaN), ECHO_DECAY_DEFAULT, 'NaN 回退 0.3');
assert.ok(Math.abs(clampEchoDecay(0.344) - 0.34) < 1e-9, '衰减保留 2 位小数');

// 输入增益端点与非法回退
assert.equal(clampEchoInGain(-0.1), 0, '输入增益低于下限钳到 0');
assert.equal(clampEchoInGain(1.2), 1, '输入增益高于上限钳到 1');
assert.equal(clampEchoInGain(undefined), ECHO_IN_GAIN_DEFAULT, '输入增益 undefined 回退 0.8');
assert.equal(clampEchoInGain(Number.NaN), ECHO_IN_GAIN_DEFAULT, '输入增益 NaN 回退 0.8');
assert.ok(Math.abs(clampEchoInGain(0.777) - 0.78) < 1e-9, '输入增益保留 2 位小数');

// 输出增益端点与非法回退
assert.equal(clampEchoOutGain(-0.1), 0, '输出增益低于下限钳到 0');
assert.equal(clampEchoOutGain(1.2), 1, '输出增益高于上限钳到 1');
assert.equal(clampEchoOutGain(undefined), ECHO_OUT_GAIN_DEFAULT, '输出增益 undefined 回退 0.9');
assert.equal(clampEchoOutGain(Infinity), ECHO_OUT_GAIN_DEFAULT, '输出增益 Infinity 回退 0.9');
assert.ok(Math.abs(clampEchoOutGain(0.914) - 0.91) < 1e-9, '输出增益保留 2 位小数');

console.log('echo 自测通过');
