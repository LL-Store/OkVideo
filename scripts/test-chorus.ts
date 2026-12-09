/**
 * 合唱延迟 / 扫频速度钳位自测。直接跑 `npm run test:chorus`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  clampChorusDelay,
  clampChorusSpeed,
  clampChorusInGain,
  clampChorusOutGain,
  CHORUS_DELAY_DEFAULT,
  CHORUS_SPEED_DEFAULT,
  CHORUS_IN_GAIN_DEFAULT,
} from '../src/timeline/chorus.ts';

// 延迟端点与非法回退
assert.equal(clampChorusDelay(10), 20, '延迟低于下限钳到 20');
assert.equal(clampChorusDelay(150), 100, '延迟高于上限钳到 100');
assert.equal(clampChorusDelay(undefined), CHORUS_DELAY_DEFAULT, 'undefined 回退 40');
assert.equal(clampChorusDelay(Number.NaN), CHORUS_DELAY_DEFAULT, 'NaN 回退 40');
assert.equal(clampChorusDelay(63.6), 64, '延迟四舍五入取整');

// 速度端点与非法回退
assert.equal(clampChorusSpeed(0.01), 0.1, '速度低于下限钳到 0.1');
assert.equal(clampChorusSpeed(5), 2, '速度高于上限钳到 2');
assert.equal(clampChorusSpeed(undefined), CHORUS_SPEED_DEFAULT, 'undefined 回退 0.4');
assert.equal(clampChorusSpeed(Infinity), CHORUS_SPEED_DEFAULT, 'Infinity 回退 0.4');
assert.ok(Math.abs(clampChorusSpeed(0.34) - 0.3) < 1e-9, '速度保留 1 位小数');

// 输入增益端点与非法回退
assert.equal(clampChorusInGain(-0.1), 0, '输入增益低于下限钳到 0');
assert.equal(clampChorusInGain(1.2), 1, '输入增益高于上限钳到 1');
assert.equal(clampChorusInGain(undefined), CHORUS_IN_GAIN_DEFAULT, '输入增益 undefined 回退 0.4');
assert.equal(clampChorusInGain(Number.NaN), CHORUS_IN_GAIN_DEFAULT, '输入增益 NaN 回退 0.4');
assert.ok(Math.abs(clampChorusInGain(0.456) - 0.46) < 1e-9, '输入增益保留 2 位小数');

// 输出增益端点与非法回退
assert.equal(clampChorusOutGain(-0.1), 0, '输出增益低于下限钳到 0');
assert.equal(clampChorusOutGain(1.2), 1, '输出增益高于上限钳到 1');
assert.equal(clampChorusOutGain(undefined), CHORUS_IN_GAIN_DEFAULT, '输出增益 undefined 回退 0.4');
assert.equal(clampChorusOutGain(Infinity), CHORUS_IN_GAIN_DEFAULT, '输出增益 Infinity 回退 0.4');
assert.ok(Math.abs(clampChorusOutGain(0.344) - 0.34) < 1e-9, '输出增益保留 2 位小数');

console.log('chorus 自测通过');
