/**
 * 去齿音（deesser）参数钳位。
 * 纯函数，便于自测；f 为归一化频率 0.01…0.95，默认 0.5；
 * m 为最大去齿音量 0…1，默认 0.5，均保留 2 位小数。
 */

export const DEESSER_FREQ_MIN = 0.01;
export const DEESSER_FREQ_MAX = 0.95;
export const DEESSER_FREQ_DEFAULT = 0.5;
export const DEESSER_MAX_MIN = 0;
export const DEESSER_MAX_MAX = 1;
export const DEESSER_MAX_DEFAULT = 0.5;

/** 钳位归一化频率到 0.01…0.95；非法/非有限/undefined 回退默认 0.5，保留 2 位小数 */
export function clampDeesserFreq(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEESSER_FREQ_DEFAULT;
  const clamped = Math.max(DEESSER_FREQ_MIN, Math.min(DEESSER_FREQ_MAX, value));
  return Math.round(clamped * 100) / 100;
}

/** 钳位最大去齿音量到 0…1；非法/非有限/undefined 回退默认 0.5，保留 2 位小数 */
export function clampDeesserMax(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEESSER_MAX_DEFAULT;
  const clamped = Math.max(DEESSER_MAX_MIN, Math.min(DEESSER_MAX_MAX, value));
  return Math.round(clamped * 100) / 100;
}
