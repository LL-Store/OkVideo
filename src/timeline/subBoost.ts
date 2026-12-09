/**
 * 低音增强（asubboost）截止频率钳位。
 * 纯函数，便于自测；cutoff 范围 20…200 Hz，默认 100，取整。
 */

export const SUBBOOST_CUTOFF_MIN = 20;
export const SUBBOOST_CUTOFF_MAX = 200;
export const SUBBOOST_CUTOFF_DEFAULT = 100;

/** 钳位截止频率到 20…200 Hz；非法/非有限/undefined 回退默认 100，取整 */
export function clampSubBoostCutoff(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return SUBBOOST_CUTOFF_DEFAULT;
  return Math.max(SUBBOOST_CUTOFF_MIN, Math.min(SUBBOOST_CUTOFF_MAX, Math.round(value)));
}
