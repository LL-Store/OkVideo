/**
 * 音频波形峰值归一化纯函数：把一组桶内峰值按最大值缩放到 0..1。
 *
 * 不依赖 Tauri / DOM / 原生层，便于参数自测；解码取峰值由上层编排完成。
 */

/** 原始峰值（非负）归一化到 0..1；空数组回退空，全零时不除零、原样返回。 */
export function normalizePeaks(raw: number[]): number[] {
  if (!raw.length) return [];
  const overall = raw.reduce((max, value) => Math.max(max, Number.isFinite(value) ? value : 0), 0) || 1;
  return raw.map((value) => {
    const n = Number.isFinite(value) ? value : 0;
    return Math.max(0, Math.min(1, n / overall));
  });
}
