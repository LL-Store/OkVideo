/**
 * 限幅器启动/释放时间钳位自测。直接跑 `npm run test:limiter`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  LIMITER_DEFAULT_ATTACK,
  LIMITER_ATTACK_MIN,
  LIMITER_ATTACK_MAX,
  LIMITER_DEFAULT_RELEASE,
  LIMITER_RELEASE_MIN,
  LIMITER_RELEASE_MAX,
  clampLimiterAttack,
  clampLimiterRelease,
} from '../src/timeline/limiter.ts';

// 启动时间：端点钳位、非法回退、取整
assert.equal(clampLimiterAttack(0), LIMITER_ATTACK_MIN, 'attack 低于下限钳到 1ms');
assert.equal(clampLimiterAttack(999), LIMITER_ATTACK_MAX, 'attack 高于上限钳到 200ms');
assert.equal(clampLimiterAttack(undefined), LIMITER_DEFAULT_ATTACK, 'undefined 回退默认 5ms');
assert.equal(clampLimiterAttack(Number.NaN), LIMITER_DEFAULT_ATTACK, 'NaN 回退默认 5ms');
assert.equal(clampLimiterAttack(4.6), 5, 'attack 四舍五入取整');
assert.equal(clampLimiterAttack(5), 5, 'attack 域内保留');

// 释放时间：端点钳位、非法回退、取整
assert.equal(clampLimiterRelease(1), LIMITER_RELEASE_MIN, 'release 低于下限钳到 10ms');
assert.equal(clampLimiterRelease(9999), LIMITER_RELEASE_MAX, 'release 高于上限钳到 1000ms');
assert.equal(clampLimiterRelease(Number.POSITIVE_INFINITY), LIMITER_DEFAULT_RELEASE, '非有限回退默认 50ms');
assert.equal(clampLimiterRelease(50), 50, 'release 域内保留');

console.log('limiter 自测通过');
