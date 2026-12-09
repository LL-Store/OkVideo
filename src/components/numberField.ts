/**
 * 数字输入归一纯函数（与 UI 组件解耦，便于参数自测）。
 */

/** 把原始输入串归一为有限数并钳位到 [min, max]；空串 / 非法输入回退 fallback。 */
export function normalizeFieldNumber(
  raw: string,
  min: number | undefined,
  max: number | undefined,
  fallback: number,
): number {
  const trimmed = raw.trim();
  if (trimmed === '') return fallback;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return fallback;
  const lo = min ?? -Infinity;
  const hi = max ?? Infinity;
  return Math.max(lo, Math.min(hi, parsed));
}
