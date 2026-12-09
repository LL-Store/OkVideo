/**
 * 带通 / 带阻（陷波）带宽 Q 值换算与钳位。
 * 纯函数，便于自测；Q 范围 0.1…20，默认 1。
 * Q 越高带宽越窄（陷波越尖），Q 越低带宽越宽。
 */

export const BAND_Q_MIN = 0.1;
export const BAND_Q_MAX = 20;
export const BAND_Q_DEFAULT = 1;

/** 钳位带宽 Q 到 0.1…20；非法/非有限/undefined 回退默认 1，保留 1 位小数 */
export function clampBandQ(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return BAND_Q_DEFAULT;
  const clamped = Math.max(BAND_Q_MIN, Math.min(BAND_Q_MAX, value));
  return Math.round(clamped * 10) / 10;
}
