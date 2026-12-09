/**
 * 响度读数持久化：按素材文件路径保存离线测量结果，跨会话保留。
 *
 * 与收藏 / 备注同模式，用稳定路径而非会话内素材 id；读数不参与工程序列化，
 * 仅本地缓存。损坏记录静默回退为空映射；非法数值条目剔除。
 */

import type { LoudnessReading } from '../media/loudness';

const LOUDNESS_KEY = 'okvideo:loudness';

function isValidReading(value: unknown): value is LoudnessReading {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.integrated === 'number' && Number.isFinite(r.integrated) &&
    typeof r.truePeak === 'number' && Number.isFinite(r.truePeak) &&
    typeof r.lra === 'number' && Number.isFinite(r.lra)
  );
}

/** 读取全部读数：路径 → 响度读数。 */
export function readLoudness(): Record<string, LoudnessReading> {
  try {
    const raw = localStorage.getItem(LOUDNESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, LoudnessReading> = {};
    for (const [path, reading] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof path === 'string' && path.length > 0 && isValidReading(reading)) {
        out[path] = reading;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeLoudness(map: Record<string, LoudnessReading>): void {
  try {
    localStorage.setItem(LOUDNESS_KEY, JSON.stringify(map));
  } catch {
    // 存储空间不足等情况忽略，不影响正常编辑
  }
}

/** 写入一条读数；空路径忽略。返回更新后的映射。 */
export function setLoudness(path: string, reading: LoudnessReading): Record<string, LoudnessReading> {
  if (!path || !isValidReading(reading)) return readLoudness();
  const next = { ...readLoudness(), [path]: reading };
  writeLoudness(next);
  return next;
}

/** 移除单条读数。 */
export function removeLoudness(path: string): void {
  const next = readLoudness();
  delete next[path];
  writeLoudness(next);
}

/** 清空全部读数。 */
export function clearLoudness(): void {
  try {
    localStorage.removeItem(LOUDNESS_KEY);
  } catch {
    // 忽略
  }
}
