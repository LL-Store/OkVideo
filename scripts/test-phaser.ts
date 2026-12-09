/**
 * 相位速度钳位自测。直接跑 `npm run test:phaser`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  PHASER_SPEED_DEFAULT,
  PHASER_SPEED_MIN,
  PHASER_SPEED_MAX,
  PHASER_DELAY_DEFAULT,
  PHASER_DECAY_DEFAULT,
  PHASER_DECAY_MIN,
  PHASER_DECAY_MAX,
  PHASER_TYPE_DEFAULT,
  clampPhaserSpeed,
  clampPhaserDelay,
  clampPhaserDecay,
  clampPhaserType,
} from '../src/timeline/phaser.ts';

// 端点钳位
assert.equal(clampPhaserSpeed(0), PHASER_SPEED_MIN, '速度低于下限钳到 0.1Hz');
assert.equal(clampPhaserSpeed(999), PHASER_SPEED_MAX, '速度高于上限钳到 2Hz');

// 非法/非有限/undefined 回退默认
assert.equal(clampPhaserSpeed(undefined), PHASER_SPEED_DEFAULT, 'undefined 回退默认 0.5Hz');
assert.equal(clampPhaserSpeed(Number.NaN), PHASER_SPEED_DEFAULT, 'NaN 回退默认 0.5Hz');
assert.equal(clampPhaserSpeed(Number.NEGATIVE_INFINITY), PHASER_SPEED_DEFAULT, '非有限回退默认 0.5Hz');

// 域内保留，保留 1 位小数
assert.equal(clampPhaserSpeed(0.5), 0.5, '域内值原样');
assert.equal(clampPhaserSpeed(0.88), 0.9, '1 位小数四舍五入');

// 延迟端点与非法回退
assert.equal(clampPhaserDelay(-1), 0, '延迟低于下限钳到 0');
assert.equal(clampPhaserDelay(9), 5, '延迟高于上限钳到 5');
assert.equal(clampPhaserDelay(undefined), PHASER_DELAY_DEFAULT, '延迟 undefined 回退 3');
assert.equal(clampPhaserDelay(Number.NaN), PHASER_DELAY_DEFAULT, '延迟 NaN 回退 3');
assert.equal(clampPhaserDelay(3.6), 4, '延迟四舍五入取整');

// 衰减端点与非法回退
assert.equal(clampPhaserDecay(-1), PHASER_DECAY_MIN, '衰减低于下限钳到 0');
assert.equal(clampPhaserDecay(2), PHASER_DECAY_MAX, '衰减高于上限钳到 0.99');
assert.equal(clampPhaserDecay(undefined), PHASER_DECAY_DEFAULT, '衰减 undefined 回退 0.4');
assert.equal(clampPhaserDecay(Number.NaN), PHASER_DECAY_DEFAULT, '衰减 NaN 回退 0.4');
assert.equal(clampPhaserDecay(0.5555), 0.556, '衰减保留 3 位小数');

// 类型枚举：仅 1 保留，其余回退 0
assert.equal(clampPhaserType(1), 1, 'type 1 正弦保留');
assert.equal(clampPhaserType(0), PHASER_TYPE_DEFAULT, 'type 0 三角保留');
assert.equal(clampPhaserType(undefined), PHASER_TYPE_DEFAULT, 'type undefined 回退 0');
assert.equal(clampPhaserType(2), PHASER_TYPE_DEFAULT, 'type 非法值回退 0');

console.log('phaser 自测通过');
