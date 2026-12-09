/**
 * 压缩器阈值 / 启动 / 释放钳位自测。直接跑 `npm run test:compressor`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  clampCompThreshold,
  clampCompAttack,
  clampCompRelease,
  clampCompKnee,
  COMP_THRESHOLD_DEFAULT,
  COMP_ATTACK_DEFAULT,
  COMP_RELEASE_DEFAULT,
  COMP_KNEE_DEFAULT,
} from '../src/timeline/compressor.ts';

// 阈值端点与非法回退
assert.equal(clampCompThreshold(-70), -60, '阈值低于下限钳到 -60');
assert.equal(clampCompThreshold(10), 0, '阈值高于上限钳到 0');
assert.equal(clampCompThreshold(undefined), COMP_THRESHOLD_DEFAULT, 'undefined 回退 -20');
assert.equal(clampCompThreshold(Number.NaN), COMP_THRESHOLD_DEFAULT, 'NaN 回退 -20');
assert.equal(clampCompThreshold(-20.6), -21, '阈值四舍五入取整');

// 启动端点与非法回退
assert.equal(clampCompAttack(0), 1, '启动低于下限钳到 1');
assert.equal(clampCompAttack(300), 200, '启动高于上限钳到 200');
assert.equal(clampCompAttack(undefined), COMP_ATTACK_DEFAULT, 'undefined 回退 20');
assert.equal(clampCompAttack(Number.NaN), COMP_ATTACK_DEFAULT, 'NaN 回退 20');

// 释放端点与非法回退
assert.equal(clampCompRelease(5), 10, '释放低于下限钳到 10');
assert.equal(clampCompRelease(2000), 1000, '释放高于上限钳到 1000');
assert.equal(clampCompRelease(undefined), COMP_RELEASE_DEFAULT, 'undefined 回退 250');
assert.equal(clampCompRelease(Infinity), COMP_RELEASE_DEFAULT, 'Infinity 回退 250');

// 拐点端点与非法回退
assert.equal(clampCompKnee(0), 1, '拐点低于下限钳到 1');
assert.equal(clampCompKnee(10), 8, '拐点高于上限钳到 8');
assert.equal(clampCompKnee(undefined), COMP_KNEE_DEFAULT, '拐点 undefined 回退 2');
assert.equal(clampCompKnee(Number.NaN), COMP_KNEE_DEFAULT, '拐点 NaN 回退 2');
assert.equal(clampCompKnee(4.26), 4.3, '拐点保留 1 位小数');

console.log('compressor 自测通过');
