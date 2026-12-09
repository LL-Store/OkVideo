/**
 * 合唱（chorus）延迟、扫频速度与增益钳位。
 * 纯函数，便于自测；延迟基准 20…100 ms 默认 40，扫频速度 0.1…2 Hz 默认 0.4；
 * 输入/输出增益 0…1，默认 0.4，保留 2 位小数。
 */

export const CHORUS_DELAY_MIN = 20;
export const CHORUS_DELAY_MAX = 100;
export const CHORUS_DELAY_DEFAULT = 40;

export const CHORUS_SPEED_MIN = 0.1;
export const CHORUS_SPEED_MAX = 2;
export const CHORUS_SPEED_DEFAULT = 0.4;

export const CHORUS_GAIN_MIN = 0;
export const CHORUS_GAIN_MAX = 1;
export const CHORUS_IN_GAIN_DEFAULT = 0.4;
export const CHORUS_OUT_GAIN_DEFAULT = 0.4;

/** 钳位延迟基准到 20…100 ms；非法/非有限/undefined 回退默认 40，取整 */
export function clampChorusDelay(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return CHORUS_DELAY_DEFAULT;
  return Math.max(CHORUS_DELAY_MIN, Math.min(CHORUS_DELAY_MAX, Math.round(value)));
}

/** 钳位扫频速度到 0.1…2 Hz；非法/非有限/undefined 回退默认 0.4，保留 1 位小数 */
export function clampChorusSpeed(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return CHORUS_SPEED_DEFAULT;
  const clamped = Math.max(CHORUS_SPEED_MIN, Math.min(CHORUS_SPEED_MAX, value));
  return Math.round(clamped * 10) / 10;
}

/** 钳位增益到 0…1；非法/非有限/undefined 回退给定默认值，保留 2 位小数 */
function clampChorusGain(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  const clamped = Math.max(CHORUS_GAIN_MIN, Math.min(CHORUS_GAIN_MAX, value));
  return Math.round(clamped * 100) / 100;
}

/** 钳位输入增益到 0…1；非法/非有限/undefined 回退默认 0.4，保留 2 位小数 */
export function clampChorusInGain(value: number | undefined): number {
  return clampChorusGain(value, CHORUS_IN_GAIN_DEFAULT);
}

/** 钳位输出增益到 0…1；非法/非有限/undefined 回退默认 0.4，保留 2 位小数 */
export function clampChorusOutGain(value: number | undefined): number {
  return clampChorusGain(value, CHORUS_OUT_GAIN_DEFAULT);
}
