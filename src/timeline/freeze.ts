/**
 * 定格帧相关的纯时间线换算（无 ffmpeg / DOM 依赖，便于 Node 单测）。
 */

import type { Clip } from '../types.ts';

/** 片段在时间线上的本地偏移（秒）换算成源素材时间；越界裁剪到入 / 出点 */
export function sourceTimeAt(clip: Clip, localT: number): number {
  const clamped = Math.max(0, Math.min(localT, clip.duration));
  return Math.max(0, clip.inPoint + clamped * clip.speed);
}
