/**
 * 小波降噪（afwtdn）分解层数钳位。
 * 纯函数，便于自测；levels 1…12，默认 10，取整。
 */

export const WAVELET_LEVELS_MIN = 1;
export const WAVELET_LEVELS_MAX = 12;
export const WAVELET_LEVELS_DEFAULT = 10;

/** 钳位分解层数到 1…12；非法/非有限/undefined 回退默认 10，取整 */
export function clampWaveletLevels(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return WAVELET_LEVELS_DEFAULT;
  return Math.max(WAVELET_LEVELS_MIN, Math.min(WAVELET_LEVELS_MAX, Math.round(value)));
}
