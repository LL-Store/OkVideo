/**
 * 噪声门阈值换算自测：dB 钳位与线性幅度映射。直接跑 `npm run test:audio-gate`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  GATE_DEFAULT_DB,
  GATE_DB_MAX,
  GATE_DB_MIN,
  GATE_DEFAULT_RATIO,
  GATE_RATIO_MIN,
  GATE_RATIO_MAX,
  GATE_DEFAULT_ATTACK,
  GATE_ATTACK_MIN,
  GATE_ATTACK_MAX,
  GATE_DEFAULT_RELEASE,
  GATE_RELEASE_MIN,
  GATE_RELEASE_MAX,
  clampGateDb,
  gateDbToLinear,
  clampGateRatio,
  clampGateAttack,
  clampGateRelease,
} from '../src/timeline/audioGate.ts';

// 钳位端点与非法回退
assert.equal(clampGateDb(-80), GATE_DB_MIN, '低于下限钳到 -60 dB');
assert.equal(clampGateDb(0), GATE_DB_MAX, '高于上限钳到 -10 dB');
assert.equal(clampGateDb(Number.NaN), GATE_DEFAULT_DB, 'NaN 回退默认 -30 dB');
assert.equal(clampGateDb(Number.NEGATIVE_INFINITY), GATE_DEFAULT_DB, '非有限值回退默认');
assert.equal(clampGateDb(-30), -30, '域内值原样保留');

// -30 dB ≈ 0.03162 线性幅度
const mid = gateDbToLinear(-30);
assert.ok(mid > 0.031 && mid < 0.032, `-30 dB 线性 ≈ 0.0316，实际 ${mid}`);

// dB 越高（越响）线性幅度越大，单调递增
const low = gateDbToLinear(-60);
const high = gateDbToLinear(-10);
assert.ok(low < high, '阈值越响线性幅度越大');
assert.ok(low > 0 && high <= 1, '线性幅度落在 (0, 1]');

// 非法 dB 回退默认，不抛错
assert.equal(gateDbToLinear(Number.NaN), gateDbToLinear(GATE_DEFAULT_DB));

// 压制比：端点钳位、非法回退默认
assert.equal(clampGateRatio(0), GATE_RATIO_MIN, 'ratio 低于下限钳到 1');
assert.equal(clampGateRatio(50), GATE_RATIO_MAX, 'ratio 高于上限钳到 10');
assert.equal(clampGateRatio(Number.NaN), GATE_DEFAULT_RATIO, 'ratio 非法回退默认 2');
assert.equal(clampGateRatio(3), 3, 'ratio 域内保留');

// 启动时间：端点钳位、非法回退默认
assert.equal(clampGateAttack(0), GATE_ATTACK_MIN, 'attack 低于下限钳到 1ms');
assert.equal(clampGateAttack(999), GATE_ATTACK_MAX, 'attack 高于上限钳到 200ms');
assert.equal(clampGateAttack(Number.POSITIVE_INFINITY), GATE_DEFAULT_ATTACK, 'attack 非有限回退默认 20ms');
assert.equal(clampGateAttack(45.6), 46, 'attack 四舍五入取整');

// 释放时间：端点钳位、非法回退默认
assert.equal(clampGateRelease(5), GATE_RELEASE_MIN, 'release 低于下限钳到 20ms');
assert.equal(clampGateRelease(5000), GATE_RELEASE_MAX, 'release 高于上限钳到 1000ms');
assert.equal(clampGateRelease(Number.NEGATIVE_INFINITY), GATE_DEFAULT_RELEASE, 'release 非有限回退默认 250ms');
assert.equal(clampGateRelease(250), 250, 'release 域内保留');

console.log('audio-gate 自测通过');
