/**
 * 噪声门阈值换算：专业噪声门用 dB 阈值，导出 agate 需要线性幅度。
 * 纯函数，便于自测；阈值范围 -60…-10 dB，非法值回退默认 -30 dB。
 */

export const GATE_DB_MIN = -60;
export const GATE_DB_MAX = -10;
export const GATE_DEFAULT_DB = -30;

/** 压制比 ratio 范围 1…10，默认 2（agate） */
export const GATE_RATIO_MIN = 1;
export const GATE_RATIO_MAX = 10;
export const GATE_DEFAULT_RATIO = 2;
/** 启动时间 attack（ms）范围 1…200，默认 20 */
export const GATE_ATTACK_MIN = 1;
export const GATE_ATTACK_MAX = 200;
export const GATE_DEFAULT_ATTACK = 20;
/** 释放时间 release（ms）范围 20…1000，默认 250 */
export const GATE_RELEASE_MIN = 20;
export const GATE_RELEASE_MAX = 1000;
export const GATE_DEFAULT_RELEASE = 250;

/** 钳位噪声门阈值到 -60…-10 dB；非法/非有限回退默认 -30 dB */
export function clampGateDb(db: number): number {
  if (!Number.isFinite(db)) return GATE_DEFAULT_DB;
  return Math.max(GATE_DB_MIN, Math.min(GATE_DB_MAX, db));
}

/** dB 阈值 → 线性幅度（agate threshold） */
export function gateDbToLinear(db: number): number {
  return Math.pow(10, clampGateDb(db) / 20);
}

function clampRange(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** 钳位压制比 1…10；非法/非有限回退默认 2 */
export function clampGateRatio(value: number | undefined): number {
  return clampRange(value, GATE_RATIO_MIN, GATE_RATIO_MAX, GATE_DEFAULT_RATIO);
}

/** 钳位启动时间 1…200 ms；非法/非有限回退默认 20 ms */
export function clampGateAttack(value: number | undefined): number {
  return clampRange(value, GATE_ATTACK_MIN, GATE_ATTACK_MAX, GATE_DEFAULT_ATTACK);
}

/** 钳位释放时间 20…1000 ms；非法/非有限回退默认 250 ms */
export function clampGateRelease(value: number | undefined): number {
  return clampRange(value, GATE_RELEASE_MIN, GATE_RELEASE_MAX, GATE_DEFAULT_RELEASE);
}

