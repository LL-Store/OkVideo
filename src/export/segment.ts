/**
 * 分段渲染：把长工程切成若干时间窗口，每次只交给 ffmpeg 少量输入。
 *
 * 单条命令里塞几百个 `-i` 会有两个硬伤：
 * 1. ffmpeg 启动时会把所有输入同时打开，解码器、文件句柄、缓冲一起涨；
 * 2. `-filter_complex` 串几百层 overlay，命令行长度也会撞上 Windows 的 32K 上限。
 *
 * 所以超过阈值就按时间窗口分段渲染成临时 mp4，最后用 concat 直接拷贝拼接。
 * 段落尽量切在没有片段跨越的位置，避免把一次转场切成两半。
 */

import type { Clip, ClipKeyframe, ClipVolumeKeyframe, Marker, Project, Track } from '../types.ts';
import { clipDuration, clipEnd, projectDuration } from '../timeline/ops.ts';

export interface ExportSegment {
  start: number;
  end: number;
}

/** 单次 ffmpeg 调用的输入数量上限 */
export const MAX_INPUTS_PER_PASS = 48;

const MIN_SEGMENT_SECONDS = 2;
const MAX_SEGMENT_SECONDS = 120;

interface Span {
  start: number;
  end: number;
}

/** 粗估一条命令会产生多少个 `-i`（画面 + 原声各算一路） */
export function estimateInputs(project: Project): number {
  const soloActive = project.tracks.some((track) => track.enabled && track.solo);
  let total = 0;
  for (const track of project.tracks) {
    if (!track.enabled) continue;
    const audioActive = !track.muted && !(soloActive && !track.solo);
    for (const clip of track.clips) {
      if (track.type === 'audio') {
        if (clip.kind === 'audio') total += 1;
        continue;
      }
      total += 1;
      if (audioActive && clip.kind === 'video' && clip.hasAudio) total += 1;
    }
  }
  return total;
}

function collectSpans(project: Project): Span[] {
  const spans: Span[] = [];
  for (const track of project.tracks) {
    if (!track.enabled) continue;
    for (const clip of track.clips) {
      spans.push({ start: clip.start, end: clipEnd(clip) });
    }
  }
  return spans;
}

function countInSegment(spans: Span[], segment: ExportSegment): number {
  let total = 0;
  for (const span of spans) {
    if (span.end > segment.start + 1e-4 && span.start < segment.end - 1e-4) total += 1;
  }
  return total;
}

/**
 * 找一个「没有片段跨越」的切点，越接近 target 越好。
 * 这样分段边界恰好落在两个片段之间，转场不会被切开。
 */
function findSafeCut(spans: Span[], lower: number, upper: number, target: number): number | null {
  const candidates = new Set<number>();
  for (const span of spans) {
    if (span.end > lower && span.end < upper) candidates.add(span.end);
    if (span.start > lower && span.start < upper) candidates.add(span.start);
  }
  let best: number | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const crossing = spans.some(
      (span) => span.start < candidate - 1e-4 && span.end > candidate + 1e-4,
    );
    if (crossing) continue;
    const distance = Math.abs(candidate - target);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best;
}

/** 每段目标时长：按输入密度反推，保证一段里的输入数不超过上限 */
function segmentSeconds(project: Project, duration: number, maxInputs: number): number {
  const inputs = Math.max(1, estimateInputs(project));
  const density = inputs / Math.max(duration, 0.001);
  const ideal = maxInputs / Math.max(density, 0.001);
  return Math.min(MAX_SEGMENT_SECONDS, Math.max(6, ideal * 0.85));
}

/** 输入数仍然超标的段落对半再切 */
function splitHeavy(segments: ExportSegment[], spans: Span[], maxInputs: number): ExportSegment[] {
  const queue = [...segments];
  const result: ExportSegment[] = [];
  let guard = 0;
  while (queue.length && guard < 4096) {
    guard += 1;
    const segment = queue.shift() as ExportSegment;
    const length = segment.end - segment.start;
    if (countInSegment(spans, segment) <= maxInputs || length <= MIN_SEGMENT_SECONDS * 2) {
      result.push(segment);
      continue;
    }
    const target = (segment.start + segment.end) / 2;
    const safe = findSafeCut(
      spans,
      segment.start + MIN_SEGMENT_SECONDS,
      segment.end - MIN_SEGMENT_SECONDS,
      target,
    );
    const cut = Math.min(
      Math.max(safe ?? target, segment.start + MIN_SEGMENT_SECONDS),
      segment.end - MIN_SEGMENT_SECONDS,
    );
    queue.unshift({ start: cut, end: segment.end });
    queue.unshift({ start: segment.start, end: cut });
  }
  return result.sort((a, b) => a.start - b.start);
}

/** 规划分段；不需要分段时返回单段 */
export function planSegments(project: Project, maxInputs = MAX_INPUTS_PER_PASS): ExportSegment[] {
  const duration = projectDuration(project);
  if (duration <= 0.1) return [{ start: 0, end: Math.max(0, duration) }];
  if (estimateInputs(project) <= maxInputs) return [{ start: 0, end: duration }];

  const spans = collectSpans(project);
  const step = segmentSeconds(project, duration, maxInputs);
  const segments: ExportSegment[] = [];
  let start = 0;
  while (start < duration - 0.05) {
    let end = Math.min(duration, start + step);
    if (end < duration) {
      const safe = findSafeCut(spans, start + MIN_SEGMENT_SECONDS, end, end);
      if (safe !== null) end = safe;
    }
    if (end <= start + 0.05) end = Math.min(duration, start + MIN_SEGMENT_SECONDS);
    segments.push({ start, end });
    start = end;
  }
  return splitHeavy(segments, spans, maxInputs);
}

function shiftKeyframes(
  points: ClipKeyframe[],
  frontTrim: number,
  duration: number,
): ClipKeyframe[] | undefined {
  const shifted = points
    .map((point) => ({ ...point, time: point.time - frontTrim }))
    .filter((point) => point.time > -1e-4 && point.time < duration + 1e-4)
    .map((point) => ({ ...point, time: Math.max(0, Math.min(duration, point.time)) }));
  // 少于两个关键帧就算不出插值，直接退回静态参数
  return shifted.length >= 2 ? shifted : undefined;
}

function shiftVolumeKeyframes(
  points: ClipVolumeKeyframe[],
  frontTrim: number,
  duration: number,
): ClipVolumeKeyframe[] | undefined {
  const shifted = points
    .map((point) => ({ ...point, time: point.time - frontTrim }))
    .filter((point) => point.time > -1e-4 && point.time < duration + 1e-4)
    .map((point) => ({ ...point, time: Math.max(0, Math.min(duration, point.time)) }));
  return shifted.length >= 2 ? shifted : undefined;
}

/** 把一个片段裁到窗口内，并把时间轴归零 */
function sliceClip(clip: Clip, segment: ExportSegment): Clip | null {
  const end = clipEnd(clip);
  if (end <= segment.start + 1e-4 || clip.start >= segment.end - 1e-4) return null;

  const frontTrim = Math.max(0, segment.start - clip.start);
  const backTrim = Math.max(0, end - segment.end);
  const duration = clipDuration(clip) - frontTrim - backTrim;
  if (duration <= 0.01) return null;

  const speed = clip.speed && Number.isFinite(clip.speed) ? clip.speed : 1;
  const sourceLinked = clip.kind === 'video' || clip.kind === 'audio';
  const next: Clip = {
    ...clip,
    start: Math.max(0, clip.start - segment.start),
    duration,
  };

  if (sourceLinked) {
    next.inPoint = clip.inPoint + frontTrim * speed;
    next.outPoint = clip.inPoint + (frontTrim + duration) * speed;
  } else {
    next.inPoint = 0;
    next.outPoint = duration;
  }

  // 头被切掉说明原来的拼接点不在这段里了，转场必须丢掉
  if (frontTrim > 1e-4) {
    delete next.transition;
    next.fadeIn = 0;
  }
  if (backTrim > 1e-4) {
    next.fadeOut = 0;
  }

  if (clip.keyframes?.length) {
    const shifted = shiftKeyframes(clip.keyframes, frontTrim, duration);
    if (shifted) next.keyframes = shifted;
    else delete next.keyframes;
  }
  if (clip.volumeKeyframes?.length) {
    const shifted = shiftVolumeKeyframes(clip.volumeKeyframes, frontTrim, duration);
    if (shifted) next.volumeKeyframes = shifted;
    else delete next.volumeKeyframes;
  }

  return next;
}

/** 按窗口裁剪出子工程；时长与时间原点都已归零 */
export function sliceProject(project: Project, segment: ExportSegment): Project {
  const tracks: Track[] = project.tracks.map((track) => ({
    ...track,
    clips: track.clips
      .map((clip) => sliceClip(clip, segment))
      .filter((clip): clip is Clip => clip !== null),
  }));
  const markers: Marker[] = (project.markers ?? [])
    .filter((marker) => marker.time >= segment.start && marker.time < segment.end)
    .map((marker) => ({ ...marker, time: marker.time - segment.start }));

  return { ...project, tracks, markers };
}

/** 工程整体是否有可导出的声音（决定分段要不要给每段补静音轨） */
export function projectHasAudio(project: Project): boolean {
  const soloActive = project.tracks.some((track) => track.enabled && track.solo);
  return project.tracks.some(
    (track) =>
      track.enabled &&
      !track.muted &&
      !(soloActive && !track.solo) &&
      track.type !== 'subtitle' &&
      track.clips.some((clip) => clip.hasAudio && clip.kind !== 'image'),
  );
}