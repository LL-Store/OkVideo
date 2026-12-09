/**
 * 镜头畸变校正（lenscorrection）径向系数钳位与映射。
 * 纯函数，便于自测；k1/k2 面板档位 -100…100，映射系数 -0.5…0.5，默认 0。
 */

export const LENS_DISTORT_MIN = -100;
export const LENS_DISTORT_MAX = 100;
export const LENS_K_COEFF_RANGE = 0.5;

/** 钳位畸变档位到 -100…100；非法/非有限/undefined 回退 0，取整 */
export function clampLensDistort(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  return Math.max(LENS_DISTORT_MIN, Math.min(LENS_DISTORT_MAX, Math.round(value)));
}

/** 档位 -100…100 → 径向系数 -0.5…0.5，保留 3 位小数 */
export function lensK(distort: number | undefined): number {
  const clamped = clampLensDistort(distort);
  return Math.round((clamped / 100) * LENS_K_COEFF_RANGE * 1000) / 1000;
}
