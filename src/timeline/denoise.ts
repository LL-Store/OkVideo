/**
 * 降噪强度（hqdn3d）钳位与归一化。
 * 纯函数，便于自测；亮度 / 色彩两组强度各自 0–100。
 */

export const DENOISE_LEVEL_MIN = 0;
export const DENOISE_LEVEL_MAX = 100;

/** 钳位降噪强度到 0…100；非法/非有限/undefined 回退 0，取整 */
export function clampDenoiseLevel(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  return Math.max(DENOISE_LEVEL_MIN, Math.min(DENOISE_LEVEL_MAX, Math.round(value)));
}

/** 强度 0…100 → 归一化系数 0…1 */
export function denoiseK(level: number | undefined): number {
  return clampDenoiseLevel(level) / 100;
}

/**
 * 解析色彩降噪强度：0 / 未设置表示跟随亮度降噪；否则钳位到 0…100。
 * 返回参与 hqdn3d 色彩通道计算的强度值。
 */
export function clampDenoiseChroma(chroma: number | undefined, luma: number): number {
  const level = clampDenoiseLevel(chroma);
  return level === 0 ? clampDenoiseLevel(luma) : level;
}
