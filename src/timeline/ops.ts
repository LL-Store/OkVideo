/**
 * 时间线编辑算法：纯函数，不依赖 React / store，便于单独测试。
 *
 * 约定：
 * - 时间单位是秒；
 * - 同一轨道内的片段互不重叠；
 * - `duration` 与 `inPoint/outPoint` 始终同步（除字幕 / 纯色片段）。
 */

import type { Clip, Project, Track, TrackType } from '../types.ts';
import {
  MIN_CLIP_DURATION,
  createId,
  createTrack,
} from '../constants.ts';

export const EPSILON = 1e-6;
const OPEN_END = 1e9;

export function clipDuration(clip: Clip): number {
  return Math.max(MIN_CLIP_DURATION, clip.duration);
}

export function clipEnd(clip: Clip): number {
  return clip.start + clipDuration(clip);
}

export function sortedClips(track: Track): Clip[] {
  return [...track.clips].sort((a, b) => a.start - b.start);
}

export function trackDuration(track: Track): number {
  return track.clips.reduce((max, clip) => Math.max(max, clipEnd(clip)), 0);
}

/** 紧挨在 clip 前面的片段（拼接处没有空隙时才算相邻） */
export function previousAdjacentClip(track: Track, clip: Clip): Clip | null {
  const clips = sortedClips(track);
  const index = clips.findIndex((item) => item.id === clip.id);
  if (index <= 0) return null;
  const prev = clips[index - 1];
  return Math.abs(clipEnd(prev) - clip.start) < 0.05 ? prev : null;
}

/** 轨道上所有「两个片段紧挨着」的拼接点 */
export function trackJunctions(track: Track): { time: number; left: Clip; right: Clip }[] {
  const clips = sortedClips(track);
  const result: { time: number; left: Clip; right: Clip }[] = [];
  for (let i = 1; i < clips.length; i += 1) {
    const left = clips[i - 1];
    const right = clips[i];
    if (Math.abs(clipEnd(left) - right.start) < 0.05) {
      result.push({ time: right.start, left, right });
    }
  }
  return result;
}

export function projectDuration(project: Project): number {
  return project.tracks.reduce((max, track) => Math.max(max, trackDuration(track)), 0);
}

/** 某个时刻轨道上生效的片段（同一轨道内最多一个） */
export function activeClipAt(track: Track, time: number): Clip | null {
  for (const clip of track.clips) {
    if (time >= clip.start - EPSILON && time < clipEnd(clip) - EPSILON) {
      return clip;
    }
  }
  return null;
}

/** 某个时刻所有轨道上生效的片段 */
export function activeClipsAt(project: Project, time: number): { track: Track; clip: Clip }[] {
  const result: { track: Track; clip: Clip }[] = [];
  for (const track of project.tracks) {
    if (!track.enabled) continue;
    const clip = activeClipAt(track, time);
    if (clip) result.push({ track, clip });
  }
  return result;
}

export function findClip(project: Project, clipId: string): { track: Track; clip: Clip } | null {
  for (const track of project.tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (clip) return { track, clip };
  }
  return null;
}

export function isMediaClip(clip: Clip): boolean {
  return clip.kind === 'video' || clip.kind === 'audio' || clip.kind === 'image';
}

/** 计算一条轨道上还能放下的空区间：[起点, 最晚起点] */
function freeRanges(track: Track, duration: number, ignoreId?: string): [number, number][] {
  const others = sortedClips(track).filter((clip) => clip.id !== ignoreId);
  const ranges: [number, number][] = [];
  let cursor = 0;
  for (const clip of others) {
    const latestStart = clip.start - duration;
    if (latestStart >= cursor - EPSILON) {
      ranges.push([cursor, Math.max(cursor, latestStart)]);
    }
    cursor = Math.max(cursor, clipEnd(clip));
  }
  ranges.push([cursor, OPEN_END]);
  return ranges;
}

/**
 * 把「期望起点」落到不重叠的位置：
 * 优先落在命中期望位置的空区间里，否则吸附到最近的空区间边缘。
 */
export function resolveStart(
  track: Track,
  duration: number,
  desiredStart: number,
  ignoreId?: string,
): number {
  const ranges = freeRanges(track, duration, ignoreId);
  const desired = Math.max(0, desiredStart);

  for (const [from, to] of ranges) {
    if (desired >= from - EPSILON && desired <= to + EPSILON) {
      return Math.max(from, Math.min(desired, to));
    }
  }

  let best = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (const [from, to] of ranges) {
    const candidate = desired < from ? from : to;
    const delta = Math.abs(candidate - desired);
    if (delta < distance) {
      distance = delta;
      best = Math.max(0, Math.min(candidate, OPEN_END));
    }
  }
  return best;
}

/** 往轨道里放一个片段；返回实际落点 */
export function addClip(track: Track, clip: Clip, desiredStart?: number): number {
  const duration = clipDuration(clip);
  const start = resolveStart(
    track,
    duration,
    desiredStart === undefined ? Number.POSITIVE_INFINITY : desiredStart,
  );
  clip.start = start;
  clip.duration = duration;
  track.clips.push(clip);
  return start;
}

/** 移动片段；返回最终起点 */
export function moveClip(track: Track, clipId: string, desiredStart: number): number {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || track.locked) return clip?.start ?? 0;
  const start = resolveStart(track, clipDuration(clip), desiredStart, clipId);
  clip.start = start;
  return start;
}

/** 拖左边缘：改入点与起点，右边缘不动 */
export function trimClipStart(track: Track, clipId: string, newStart: number): number {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || track.locked) return clip?.start ?? 0;

  const end = clipEnd(clip);
  const prevEnd = sortedClips(track)
    .filter((item) => item.id !== clipId && clipEnd(item) <= clip.start + EPSILON)
    .reduce((max, item) => Math.max(max, clipEnd(item)), 0);

  const minStart = Math.max(prevEnd, 0, isMediaClip(clip) ? clip.start - clip.inPoint / clip.speed : 0);
  const maxStart = end - MIN_CLIP_DURATION;
  const start = Math.max(minStart, Math.min(newStart, maxStart));
  const delta = start - clip.start;

  if (isMediaClip(clip)) {
    clip.inPoint = Math.max(0, Math.min(clip.inPoint + delta * clip.speed, clip.outPoint - MIN_CLIP_DURATION));
  }
  clip.start = start;
  clip.duration = end - start;
  return start;
}

/** 拖右边缘：改时长与出点，起点不动 */
export function trimClipEnd(track: Track, clipId: string, newEnd: number): number {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || track.locked) return clip ? clipEnd(clip) : 0;

  const nextStart = sortedClips(track)
    .filter((item) => item.id !== clipId && item.start >= clipEnd(clip) - EPSILON)
    .reduce((min, item) => Math.min(min, item.start), OPEN_END);

  const maxEnd = Math.min(
    nextStart,
    isMediaClip(clip) && clip.sourceDuration > 0
      ? clip.start + (clip.sourceDuration - clip.inPoint) / clip.speed
      : OPEN_END,
  );
  const end = Math.max(clip.start + MIN_CLIP_DURATION, Math.min(newEnd, maxEnd));
  clip.duration = end - clip.start;
  if (isMediaClip(clip)) {
    clip.outPoint = clip.inPoint + clip.duration * clip.speed;
  }
  return end;
}

/**
 * 修改变速：保持素材入/出点范围不变，按新倍速换算时间线时长。
 * 放慢后如果会撞到后一个片段，就把出点截短到可用空间。
 */
export function setClipSpeed(
  track: Track,
  clipId: string,
  speed: number,
): { speed: number; truncated: boolean } {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || track.locked || clip.kind !== 'video' && clip.kind !== 'audio') {
    return { speed: clip?.speed ?? 1, truncated: false };
  }

  const next = Math.max(0.25, Math.min(4, Number.isFinite(speed) ? speed : 1));
  const sourceRange = Math.max(
    MIN_CLIP_DURATION * clip.speed,
    clip.outPoint - clip.inPoint,
  );
  const nextStart = sortedClips(track)
    .filter((item) => item.id !== clip.id && item.start >= clipEnd(clip) - EPSILON)
    .reduce((min, item) => Math.min(min, item.start), OPEN_END);
  const available = nextStart - clip.start;
  const wanted = sourceRange / next;
  const duration = Math.max(MIN_CLIP_DURATION, Math.min(wanted, available));

  clip.speed = next;
  clip.duration = duration;
  clip.outPoint = clip.inPoint + duration * next;
  return { speed: next, truncated: duration < wanted - EPSILON };
}

/** 在 time 处切开片段；返回切出来的右半段（失败返回 null） */
export function splitClip(track: Track, clipId: string, time: number): Clip | null {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || track.locked) return null;
  if (time <= clip.start + MIN_CLIP_DURATION || time >= clipEnd(clip) - MIN_CLIP_DURATION) {
    return null;
  }

  const originalEnd = clipEnd(clip);
  const right: Clip = {
    ...clip,
    id: createId('clip'),
    start: time,
    duration: originalEnd - time,
    inPoint: clip.inPoint,
    outPoint: clip.outPoint,
    transform: { ...clip.transform },
    filter: { ...clip.filter },
    ...(clip.text ? { text: { ...clip.text } } : {}),
  };
  // 转场只属于原片段起点，切出来的右半段是新的拼接点，默认不带转场
  delete right.transition;

  if (isMediaClip(clip)) {
    clip.outPoint = clip.inPoint + (time - clip.start) * clip.speed;
    right.inPoint = clip.outPoint;
  }
  clip.duration = time - clip.start;

  track.clips.push(right);
  return right;
}

export function deleteClip(track: Track, clipId: string): boolean {
  if (track.locked) return false;
  const index = track.clips.findIndex((item) => item.id === clipId);
  if (index < 0) return false;
  track.clips.splice(index, 1);
  return true;
}

/** 波纹删除：删掉片段并把同轨后续片段整体左移，补上它占用的时长 */
export function rippleDeleteClip(track: Track, clipId: string): boolean {
  if (track.locked) return false;
  const target = track.clips.find((item) => item.id === clipId);
  if (!target) return false;
  const removedDuration = clipDuration(target);
  const removedEnd = clipEnd(target);
  const next = track.clips.filter((item) => item.id !== clipId);
  for (const clip of next) {
    if (clip.start >= removedEnd - 0.001) {
      clip.start = Math.max(0, clip.start - removedDuration);
    }
  }
  track.clips = next;
  return true;
}

/** 复制片段：原样克隆一份，落在原片段之后的空位 */
export function duplicateClip(track: Track, clipId: string): Clip | null {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip) return null;
  const copy: Clip = {
    ...clip,
    id: createId('clip'),
    name: `${clip.name} 副本`,
    transform: { ...clip.transform },
    filter: { ...clip.filter },
    ...(clip.text ? { text: { ...clip.text } } : {}),
  };
  delete copy.transition;
  addClip(track, copy, clipEnd(clip));
  return copy;
}

export function addTrack(project: Project, type: TrackType, index?: number): Track {
  const track = createTrack(type);
  if (index === undefined || index < 0 || index > project.tracks.length) {
    project.tracks.push(track);
  } else {
    project.tracks.splice(index, 0, track);
  }
  return track;
}

export function removeTrack(project: Project, trackId: string): boolean {
  const index = project.tracks.findIndex((track) => track.id === trackId);
  if (index < 0) return false;
  project.tracks.splice(index, 1);
  return true;
}

/** 吸附：把候选起点吸到最近的参考点（片段边界、播放头、0） */
export function snapStart(
  start: number,
  duration: number,
  references: number[],
  tolerance: number,
): number {
  let best = start;
  let distance = tolerance;
  for (const reference of references) {
    for (const candidate of [reference, reference - duration]) {
      const delta = Math.abs(candidate - start);
      if (delta < distance) {
        distance = delta;
        best = candidate;
      }
    }
  }
  return Math.max(0, best);
}

/** 轨道上所有片段的边界点，供吸附使用 */
export function trackReferences(track: Track, ignoreId?: string): number[] {
  const references = [0];
  for (const clip of track.clips) {
    if (clip.id === ignoreId) continue;
    references.push(clip.start, clipEnd(clip));
  }
  return references;
}

export interface SubtitleTimingUpdate {
  id: string;
  start: number;
  duration: number;
}

/**
 * 批量设置字幕片段的起点与时长，并保证同轨不重叠。
 * 起点能保留就保留；与前一个字幕重叠时顺延到它的末尾，时长超出后段空间时自动截短。
 * 返回被自动调整过的条数。
 */
export function applySubtitleTimings(track: Track, updates: SubtitleTimingUpdate[]): number {
  if (track.locked) return 0;
  let adjusted = 0;
  const ordered = [...updates].sort((a, b) => a.start - b.start);

  for (const update of ordered) {
    const clip = track.clips.find((item) => item.id === update.id);
    if (!clip) continue;

    const wantedStart = Number.isFinite(update.start) ? Math.max(0, update.start) : clip.start;
    const wantedDuration = Number.isFinite(update.duration)
      ? Math.max(MIN_CLIP_DURATION, update.duration)
      : clipDuration(clip);

    const others = sortedClips(track).filter((item) => item.id !== clip.id);
    const prevEnd = others
      .filter((item) => item.start <= wantedStart + EPSILON)
      .reduce((max, item) => Math.max(max, clipEnd(item)), 0);
    let start = wantedStart;
    if (start < prevEnd - EPSILON) {
      start = prevEnd;
      adjusted += 1;
    }

    const nextStart = others
      .filter((item) => item.start > start + EPSILON)
      .reduce((min, item) => Math.min(min, item.start), OPEN_END);
    const available = Math.max(MIN_CLIP_DURATION, nextStart - start);
    let duration = wantedDuration;
    if (duration > available + EPSILON) {
      duration = available;
      adjusted += 1;
    }

    clip.start = start;
    clip.duration = duration;
  }

  return adjusted;
}
