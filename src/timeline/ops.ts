/**
 * 时间线编辑算法：纯函数，不依赖 React / store，便于单独测试。
 *
 * 约定：
 * - 时间单位是秒；
 * - 同一轨道内的片段互不重叠；
 * - `duration` 与 `inPoint/outPoint` 始终同步（除字幕 / 纯色片段）。
 */

import type { Clip, MediaAsset, Project, SnapStrength, Track, TrackType } from '../types.ts';
import {
  MIN_CLIP_DURATION,
  createClip,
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

/** 叠放层级键：缺省 0 */
export function zOrder(clip: Clip): number {
  return typeof clip.zIndex === 'number' && Number.isFinite(clip.zIndex) ? clip.zIndex : 0;
}

/** 按叠放层级稳定排序（值大的在上、排在后面渲染）；同层级保持原顺序 */
export function sortByZIndex<T extends Clip>(clips: T[]): T[] {
  return [...clips].sort((a, b) => zOrder(a) - zOrder(b));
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

/** 选取主视频轨：优先未锁定的 video 轨，其次任意 video 轨；无则 null */
export function findMainVideoTrack(project: Project): Track | null {
  return (
    project.tracks.find((track) => track.type === 'video' && !track.locked) ??
    project.tracks.find((track) => track.type === 'video') ??
    null
  );
}

/**
 * 收集一组片段及其同一视音频链接的全部成员 id（去重、保持出现顺序）。
 * 未链接的片段只返回自身；用于删除 / 复制 / 再制时连带链接成员。
 */
export function collectLinkMembers(project: Project, clipIds: string[]): string[] {
  const byId = new Map<string, Clip>();
  for (const track of project.tracks) {
    for (const clip of track.clips) byId.set(clip.id, clip);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of clipIds) {
    const anchor = byId.get(id);
    const linkId = anchor?.linkId;
    const members = linkId
      ? project.tracks.flatMap((track) => track.clips).filter((clip) => clip.linkId === linkId)
      : [anchor ?? ({ id } as Clip)];
    for (const member of members) {
      if (!seen.has(member.id)) {
        seen.add(member.id);
        out.push(member.id);
      }
    }
  }
  return out;
}

/** 收集工程内所有引用同一旧源路径的媒体片段 id（路径不区分大小写，保序去重，排除字幕/纯色） */
export function collectSourceClipIds(project: Project, source: string): string[] {
  const target = source.trim().toLowerCase();
  if (!target) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.kind === 'text' || clip.kind === 'color') continue;
      if (!clip.source || seen.has(clip.id)) continue;
      if (clip.source.trim().toLowerCase() === target) {
        seen.add(clip.id);
        out.push(clip.id);
      }
    }
  }
  return out;
}

/** 从选中 id 中筛出可替换的媒体片段（排除字幕 / 纯色），保序去重 */
export function selectBatchReplaceable(project: Project, clipIds: string[]): Clip[] {
  const wanted = new Set(clipIds);
  const seen = new Set<string>();
  const out: Clip[] = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (!wanted.has(clip.id)) continue;
      if (clip.kind === 'text' || clip.kind === 'color') continue;
      if (seen.has(clip.id)) continue;
      seen.add(clip.id);
      out.push(clip);
    }
  }
  return out;
}

/** 替换素材的类型兼容：音频片段只能换音频；视频 / 图片不能换成音频；字幕 / 纯色不可换 */
export function isReplaceCompatible(clip: Clip, asset: MediaAsset): boolean {  if (clip.kind === 'text' || clip.kind === 'color') return false;
  if (clip.kind === 'audio' && asset.kind !== 'audio') return false;
  if ((clip.kind === 'video' || clip.kind === 'image') && asset.kind === 'audio') return false;
  return true;
}

/** 原地把片段源替换为新素材，保留位置 / 变换 / 滤镜 / 关键帧；不兼容返回 false */
export function applyClipSource(clip: Clip, asset: MediaAsset): boolean {
  if (!isReplaceCompatible(clip, asset)) return false;

  clip.source = asset.path;
  clip.missing = false;
  clip.sourceDuration = asset.duration;
  clip.hasAudio = asset.kind === 'audio' ? true : asset.hasAudio;
  clip.kind = asset.kind === 'image' ? 'image' : clip.kind === 'audio' ? 'audio' : 'video';
  clip.name = asset.name || clip.name;

  if (clip.kind === 'image') {
    clip.inPoint = 0;
    clip.outPoint = 0;
  } else if (clip.sourceDuration > 0) {
    const speed = Math.max(0.25, clip.speed || 1);
    clip.inPoint = 0;
    const usable = Math.min(clip.duration * speed, clip.sourceDuration);
    clip.outPoint = Math.max(MIN_CLIP_DURATION * speed, usable);
    clip.duration = (clip.outPoint - clip.inPoint) / speed;
  }
  return true;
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
function freeRanges(track: Track, duration: number, ignore: Set<string>): [number, number][] {
  const others = sortedClips(track).filter((clip) => !ignore.has(clip.id));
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
  ignoreIds?: string[] | Set<string>,
): number {
  const ignore = ignoreIds instanceof Set ? ignoreIds : new Set(ignoreIds ?? []);
  const ranges = freeRanges(track, duration, ignore);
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

/** 移动片段；返回最终起点。ignoreIds 内的片段视为随组整体平移，不参与重叠避让 */
export function moveClip(
  track: Track,
  clipId: string,
  desiredStart: number,
  ignoreIds?: string[],
): number {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || track.locked) return clip?.start ?? 0;
  const ignore = new Set(ignoreIds ?? []);
  ignore.add(clipId);
  const start = resolveStart(track, clipDuration(clip), desiredStart, ignore);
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

/**
 * 插入式静帧撑开：在 cutTime 处切开视频片段，切口插入一段静帧，
 * 原片段后半段与同轨后续片段整体后移 stillDur（不替换整段，只在切口撑开）。
 * 静帧素材引用（source / name）由调用方回填；返回新建的静帧片段，切口非法返回 null。
 */
export function splitInsertStillFrame(
  track: Track,
  clipId: string,
  cutTime: number,
  stillDur: number,
  still: { source: string; name: string; sourceDuration?: number },
): Clip | null {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || track.locked) return null;
  const originalEnd = clipEnd(clip);
  if (cutTime <= clip.start + MIN_CLIP_DURATION || cutTime >= originalEnd - MIN_CLIP_DURATION) return null;

  const dur = Math.max(MIN_CLIP_DURATION, stillDur);

  const right: Clip = {
    ...clip,
    id: createId('clip'),
    start: cutTime + dur,
    duration: originalEnd - cutTime,
    inPoint: clip.inPoint,
    outPoint: clip.outPoint,
    transform: { ...clip.transform },
    filter: { ...clip.filter },
    ...(clip.text ? { text: { ...clip.text } } : {}),
  };
  // 转场只属于原片段起点，切出来的右半段是新拼接点，默认不带转场
  delete right.transition;

  if (isMediaClip(clip)) {
    const splitIn = clip.inPoint + (cutTime - clip.start) * clip.speed;
    clip.outPoint = splitIn;
    right.inPoint = splitIn;
  }
  clip.duration = cutTime - clip.start;

  const stillClip = createClip({
    kind: 'image',
    name: still.name,
    source: still.source,
    sourceDuration: still.sourceDuration ?? 0,
    duration: dur,
    start: cutTime,
    hasAudio: false,
  });

  // 同轨原片段之后的片段整体后移 dur，腾出静帧位置
  for (const item of track.clips) {
    if (item.id === clip.id) continue;
    if (item.start >= originalEnd - EPSILON) item.start += dur;
  }

  const others = track.clips.filter((item) => item.id !== clip.id);
  track.clips = [clip, stillClip, right, ...others].sort((a, b) => a.start - b.start);
  return stillClip;
}

/** 跨轨波纹：把切口时刻之后、其余轨道上起点不早于切口的片段整体后移 dur；目标轨跳过，锁定轨不动，覆盖切口的相交片段不切碎 */
export function shiftTracksAfterCut(
  project: Project,
  cutTime: number,
  dur: number,
  excludeTrackId: string,
): number {
  const d = Math.max(MIN_CLIP_DURATION, dur);
  let moved = 0;
  for (const track of project.tracks) {
    if (track.id === excludeTrackId || track.locked) continue;
    for (const item of track.clips) {
      if (item.start >= cutTime - EPSILON) {
        item.start += d;
        moved += 1;
      }
    }
  }
  return moved;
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

/**
 * 波纹裁剪右边缘：改当前片段出点，其后相邻片段整体随动平移。
 * 拉长时后续片段被推开，缩短时后续片段前移填补空隙；素材时长仍是硬约束。
 * 返回钳位后的结束点。
 */
export function rippleTrimEnd(track: Track, clipId: string, newEnd: number): number {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || track.locked) return clip ? clipEnd(clip) : 0;

  const originEnd = clipEnd(clip);
  let maxEnd = OPEN_END;
  if (isMediaClip(clip) && clip.sourceDuration > 0) {
    maxEnd = clip.start + (clip.sourceDuration - clip.inPoint) / clip.speed;
  }
  const end = Math.max(clip.start + MIN_CLIP_DURATION, Math.min(newEnd, maxEnd));
  const delta = end - originEnd;

  clip.duration = end - clip.start;
  if (isMediaClip(clip)) {
    clip.outPoint = clip.inPoint + clip.duration * clip.speed;
  }

  if (Math.abs(delta) > EPSILON) {
    for (const item of sortedClips(track)) {
      if (item.start >= originEnd - EPSILON) item.start += delta;
    }
  }
  return end;
}

/**
 * 波纹裁剪左边缘：改当前片段起点，其后相邻片段整体随动平移。
 * 起点后移缩短开头、后续前移；起点前移拉长开头、后续后移；素材入点仍是硬约束。
 * 返回钳位后的起点。
 */
export function rippleTrimStart(track: Track, clipId: string, newStart: number): number {
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || track.locked) return clip?.start ?? 0;

  const originStart = clip.start;
  const originEnd = clipEnd(clip);
  let minStart = 0;
  if (isMediaClip(clip)) {
    minStart = originStart - clip.inPoint / clip.speed;
  }
  const start = Math.max(minStart, Math.min(newStart, originEnd - MIN_CLIP_DURATION));
  const delta = start - originStart;

  if (Math.abs(delta) > EPSILON) {
    for (const item of sortedClips(track)) {
      if (item.start >= originEnd - EPSILON) item.start += delta;
    }
  }

  if (isMediaClip(clip)) {
    clip.inPoint = Math.max(0, Math.min(clip.inPoint + delta * clip.speed, clip.outPoint - MIN_CLIP_DURATION * clip.speed));
  }
  clip.start = start;
  clip.duration = originEnd - start;
  return start;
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

/** 各吸附档位对应的吸附窗口（像素）；阈值越大越容易吸上去 */
export const SNAP_PIXEL_TOLERANCE: Record<'low' | 'medium' | 'high', number> = {
  low: 5,
  medium: 8,
  high: 12,
};

export const MIN_SNAP_PX = 2;
export const MAX_SNAP_PX = 30;

/** 钳位自定义吸附窗口像素：非法值回退 8，区间 [2, 30]，取整 */
export function clampSnapPx(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 8;
  return Math.max(MIN_SNAP_PX, Math.min(MAX_SNAP_PX, Math.round(n)));
}

/** 取某档位的吸附窗口像素阈值；自定义档用钳位后的自定义值，非法档位回退中档 */
export function snapPixelTolerance(
  strength: SnapStrength | undefined,
  customPx?: number,
): number {
  if (strength === 'custom') return clampSnapPx(customPx);
  return SNAP_PIXEL_TOLERANCE[strength ?? 'medium'] ?? SNAP_PIXEL_TOLERANCE.medium;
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

/** 框选活动边吸附到最近片段边缘（像素域）：tolerance 内命中返回边缘坐标与命中点，否则原值 */
export function snapToEdges(
  value: number,
  edges: number[],
  tolerance: number,
): { value: number; hit: number | null } {
  let best: number | null = null;
  let distance = tolerance;
  for (const edge of edges) {
    if (!Number.isFinite(edge)) continue;
    const delta = Math.abs(edge - value);
    if (delta < distance) {
      distance = delta;
      best = edge;
    }
  }
  return best === null ? { value, hit: null } : { value: best, hit: best };
}

/** 吸附命中的对齐方式：start 为片段起点贴参考点，end 为片段末尾贴参考点 */
export type SnapAlign = 'start' | 'end';

export interface SnapReference {
  time: number;
  align: SnapAlign;
}

/**
 * 返回当前吸附命中的参考点（片段边界 / 播放头 / 0）及其对齐方式，未命中返回 null。
 * 与 snapStart 同窗口同候选，供时间线绘制对齐参考线；参考线都画在参考点本身，
 * align 区分是起点对齐还是末尾对齐。
 */
export function snapReference(
  start: number,
  duration: number,
  references: number[],
  tolerance: number,
): SnapReference | null {
  let best: SnapReference | null = null;
  let distance = tolerance;
  for (const reference of references) {
    const startDelta = Math.abs(reference - start);
    if (startDelta < distance) {
      distance = startDelta;
      best = { time: reference, align: 'start' };
    }
    const endCandidate = reference - duration;
    const endDelta = Math.abs(endCandidate - start);
    if (endDelta < distance) {
      distance = endDelta;
      best = { time: reference, align: 'end' };
    }
  }
  return best;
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

/**
 * 一键整理字幕轨：按起点排序后消除硬重叠，保留每条自身时长，
 * 相邻两条之间留 gap（秒）的小间隙；起点不足时把后一条整体后移。
 * 返回被推后调整的条数。
 */
export function packSubtitles(track: Track, gap = 0.05): number {
  if (track.locked) return 0;
  let adjusted = 0;
  const ordered = sortedClips(track);
  let prevEnd = 0;

  for (const clip of ordered) {
    let start = clip.start;
    const desired = prevEnd > 0 ? prevEnd + gap : 0;
    if (start < desired - EPSILON) {
      start = desired;
      adjusted += 1;
    }
    clip.start = Math.max(0, start);
    prevEnd = clipEnd(clip);
  }

  return adjusted;
}

/** 轴对齐矩形（像素），x0/y0 与 x1/y1 不要求大小顺序 */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 两个轴对齐矩形是否相交（框选命中用）；不含仅边界相切 */
export function boxesOverlap(a: Box, b: Box): boolean {
  const ax0 = Math.min(a.x0, a.x1);
  const ax1 = Math.max(a.x0, a.x1);
  const ay0 = Math.min(a.y0, a.y1);
  const ay1 = Math.max(a.y0, a.y1);
  const bx0 = Math.min(b.x0, b.x1);
  const bx1 = Math.max(b.x0, b.x1);
  const by0 = Math.min(b.y0, b.y1);
  const by1 = Math.max(b.y0, b.y1);
  return ax0 < bx1 && bx0 < ax1 && ay0 < by1 && by0 < ay1;
}
