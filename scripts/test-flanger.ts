/**
 * 镶边速度钳位自测。直接跑 `npm run test:flanger`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  FLANGER_SPEED_DEFAULT,
  FLANGER_SPEED_MIN,
  FLANGER_SPEED_MAX,
  clampFlangerSpeed,
  clampFlangerRegen,
  FLANGER_REGEN_DEFAULT,
  clampFlangerDelay,
  FLANGER_DELAY_DEFAULT,
  clampFlangerShape,
  FLANGER_SHAPE_SINE,
  FLANGER_SHAPE_TRIANGLE,
  clampFlangerPhase,
  FLANGER_PHASE_DEFAULT,
  clampFlangerInterp,
  FLANGER_INTERP_LINEAR,
  FLANGER_INTERP_QUADRATIC,
} from '../src/timeline/flanger.ts';

// 端点钳位
assert.equal(clampFlangerSpeed(0), FLANGER_SPEED_MIN, '速度低于下限钳到 0.1Hz');
assert.equal(clampFlangerSpeed(999), FLANGER_SPEED_MAX, '速度高于上限钳到 10Hz');

// 非法/非有限/undefined 回退默认
assert.equal(clampFlangerSpeed(undefined), FLANGER_SPEED_DEFAULT, 'undefined 回退默认 0.5Hz');
assert.equal(clampFlangerSpeed(Number.NaN), FLANGER_SPEED_DEFAULT, 'NaN 回退默认 0.5Hz');
assert.equal(clampFlangerSpeed(Number.POSITIVE_INFINITY), FLANGER_SPEED_DEFAULT, '非有限回退默认 0.5Hz');

// 域内保留，保留 1 位小数
assert.equal(clampFlangerSpeed(0.5), 0.5, '域内值原样');
assert.equal(clampFlangerSpeed(3.33), 3.3, '1 位小数四舍五入');

// 再生反馈端点与非法回退
assert.equal(clampFlangerRegen(-120), -95, '反馈低于下限钳到 -95');
assert.equal(clampFlangerRegen(120), 95, '反馈高于上限钳到 95');
assert.equal(clampFlangerRegen(undefined), FLANGER_REGEN_DEFAULT, '反馈 undefined 回退 0');
assert.equal(clampFlangerRegen(Number.NaN), FLANGER_REGEN_DEFAULT, '反馈 NaN 回退 0');
assert.equal(clampFlangerRegen(30.6), 31, '反馈四舍五入取整');

// 基础延迟端点与非法回退
assert.equal(clampFlangerDelay(-1), 0, '延迟低于下限钳到 0');
assert.equal(clampFlangerDelay(40), 30, '延迟高于上限钳到 30');
assert.equal(clampFlangerDelay(undefined), FLANGER_DELAY_DEFAULT, '延迟 undefined 回退 0');
assert.equal(clampFlangerDelay(Number.NaN), FLANGER_DELAY_DEFAULT, '延迟 NaN 回退 0');
assert.equal(clampFlangerDelay(7.6), 8, '延迟四舍五入取整');

// 波形枚举：仅 1 三角，其余回退正弦
assert.equal(clampFlangerShape(FLANGER_SHAPE_TRIANGLE), FLANGER_SHAPE_TRIANGLE, '三角保留');
assert.equal(clampFlangerShape(FLANGER_SHAPE_SINE), FLANGER_SHAPE_SINE, '正弦保留');
assert.equal(clampFlangerShape(undefined), FLANGER_SHAPE_SINE, 'undefined 回退正弦');
assert.equal(clampFlangerShape(Number.NaN), FLANGER_SHAPE_SINE, 'NaN 回退正弦');
assert.equal(clampFlangerShape(5), FLANGER_SHAPE_SINE, '非法枚举回退正弦');

// 扫频相位端点与非法回退
assert.equal(clampFlangerPhase(-1), 0, '相位低于下限钳到 0');
assert.equal(clampFlangerPhase(400), 360, '相位高于上限钳到 360');
assert.equal(clampFlangerPhase(undefined), FLANGER_PHASE_DEFAULT, '相位 undefined 回退 25');
assert.equal(clampFlangerPhase(Number.NaN), FLANGER_PHASE_DEFAULT, '相位 NaN 回退 25');
assert.equal(clampFlangerPhase(90.4), 90, '相位四舍五入取整');

// 插值枚举：仅 1 二次，其余回退线性
assert.equal(clampFlangerInterp(FLANGER_INTERP_QUADRATIC), FLANGER_INTERP_QUADRATIC, '二次保留');
assert.equal(clampFlangerInterp(FLANGER_INTERP_LINEAR), FLANGER_INTERP_LINEAR, '线性保留');
assert.equal(clampFlangerInterp(undefined), FLANGER_INTERP_LINEAR, 'undefined 回退线性');
assert.equal(clampFlangerInterp(Number.NaN), FLANGER_INTERP_LINEAR, 'NaN 回退线性');
assert.equal(clampFlangerInterp(5), FLANGER_INTERP_LINEAR, '非法枚举回退线性');

console.log('flanger 自测通过');
