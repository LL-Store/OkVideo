/**
 * 音频非局部均值降噪（anlmdn）参数钳位。
 * 纯函数，便于自测；research 为研究窗时长 0.002…0.02 s，默认 0.006，保留 3 位小数。
 */

export const ANLMDN_RESEARCH_MIN = 0.002;
export const ANLMDN_RESEARCH_MAX = 0.02;
export const ANLMDN_RESEARCH_DEFAULT = 0.006;

/** 钳位研究窗时长到 0.002…0.02 s；非法/非有限/undefined 回退默认 0.006，保留 3 位小数 */
export function clampAnlmdnResearch(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return ANLMDN_RESEARCH_DEFAULT;
  const clamped = Math.max(ANLMDN_RESEARCH_MIN, Math.min(ANLMDN_RESEARCH_MAX, value));
  return Math.round(clamped * 1000) / 1000;
}
