/**
 * 压缩器（acompressor）阈值 / 启动 / 释放 / 拐点钳位。
 * 纯函数，便于自测；阈值 -60…0 dB 默认 -20，attack 1…200 ms 默认 20，release 10…1000 ms 默认 250，
 * knee 1…8 默认 2，保留 1 位小数。
 */

export const COMP_THRESHOLD_MIN = -60;
export const COMP_THRESHOLD_MAX = 0;
export const COMP_THRESHOLD_DEFAULT = -20;

export const COMP_ATTACK_MIN = 1;
export const COMP_ATTACK_MAX = 200;
export const COMP_ATTACK_DEFAULT = 20;

export const COMP_RELEASE_MIN = 10;
export const COMP_RELEASE_MAX = 1000;
export const COMP_RELEASE_DEFAULT = 250;

export const COMP_KNEE_MIN = 1;
export const COMP_KNEE_MAX = 8;
export const COMP_KNEE_DEFAULT = 2;

function clampMs(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** 钳位阈值到 -60…0 dB；非法/非有限/undefined 回退默认 -20 dB，取整 */
export function clampCompThreshold(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return COMP_THRESHOLD_DEFAULT;
  return Math.max(COMP_THRESHOLD_MIN, Math.min(COMP_THRESHOLD_MAX, Math.round(value)));
}

/** 钳位启动时间 1…200 ms；非法/非有限/undefined 回退默认 20 ms */
export function clampCompAttack(value: number | undefined): number {
  return clampMs(value, COMP_ATTACK_MIN, COMP_ATTACK_MAX, COMP_ATTACK_DEFAULT);
}

/** 钳位释放时间 10…1000 ms；非法/非有限/undefined 回退默认 250 ms */
export function clampCompRelease(value: number | undefined): number {
  return clampMs(value, COMP_RELEASE_MIN, COMP_RELEASE_MAX, COMP_RELEASE_DEFAULT);
}

/** 钳位拐点 knee 到 1…8；非法/非有限/undefined 回退默认 2，保留 1 位小数 */
export function clampCompKnee(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return COMP_KNEE_DEFAULT;
  const clamped = Math.max(COMP_KNEE_MIN, Math.min(COMP_KNEE_MAX, value));
  return Math.round(clamped * 10) / 10;
}
