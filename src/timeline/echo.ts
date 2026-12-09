/**
 * 回声（aecho）延迟、衰减与增益钳位。
 * 纯函数，便于自测；延迟 20…300 ms 默认 40，衰减 0.05…0.6 默认 0.3；
 * 输入/输出增益 0…1，默认 0.8 / 0.9，保留 2 位小数。
 */

export const ECHO_DELAY_MIN = 20;
export const ECHO_DELAY_MAX = 300;
export const ECHO_DELAY_DEFAULT = 40;

export const ECHO_DECAY_MIN = 0.05;
export const ECHO_DECAY_MAX = 0.6;
export const ECHO_DECAY_DEFAULT = 0.3;

export const ECHO_GAIN_MIN = 0;
export const ECHO_GAIN_MAX = 1;
export const ECHO_IN_GAIN_DEFAULT = 0.8;
export const ECHO_OUT_GAIN_DEFAULT = 0.9;

/** 钳位延迟到 20…300 ms；非法/非有限/undefined 回退默认 40，取整 */
export function clampEchoDelay(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return ECHO_DELAY_DEFAULT;
  return Math.max(ECHO_DELAY_MIN, Math.min(ECHO_DELAY_MAX, Math.round(value)));
}

/** 钳位衰减到 0.05…0.6；非法/非有限/undefined 回退默认 0.3，保留 2 位小数 */
export function clampEchoDecay(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return ECHO_DECAY_DEFAULT;
  const clamped = Math.max(ECHO_DECAY_MIN, Math.min(ECHO_DECAY_MAX, value));
  return Math.round(clamped * 100) / 100;
}

/** 钳位增益到 0…1；非法/非有限/undefined 回退给定默认值，保留 2 位小数 */
function clampEchoGain(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  const clamped = Math.max(ECHO_GAIN_MIN, Math.min(ECHO_GAIN_MAX, value));
  return Math.round(clamped * 100) / 100;
}

/** 钳位输入增益到 0…1；非法/非有限/undefined 回退默认 0.8，保留 2 位小数 */
export function clampEchoInGain(value: number | undefined): number {
  return clampEchoGain(value, ECHO_IN_GAIN_DEFAULT);
}

/** 钳位输出增益到 0…1；非法/非有限/undefined 回退默认 0.9，保留 2 位小数 */
export function clampEchoOutGain(value: number | undefined): number {
  return clampEchoGain(value, ECHO_OUT_GAIN_DEFAULT);
}
