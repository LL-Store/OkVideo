/**
 * 片段音量关键帧：预览按时间线性插值，导出翻译成 ffmpeg volume 的时间表达式。
 * 时间相对片段入点，0–2 的音量范围与属性面板的音量滑杆一致。
 */

import type { Clip, ClipVolumeKeyframe } from '../types.ts';

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
}

/** 去重（同一时间后者覆盖前者）并按时间排序 */
export function normalizeVolumeKeyframes(
  points: ClipVolumeKeyframe[] | undefined,
  duration: number,
): ClipVolumeKeyframe[] {
  if (!points?.length) return [];
  const byTime = new Map<string, ClipVolumeKeyframe>();
  for (const point of points) {
    const time = clamp(Number(point.time), 0, Math.max(0, duration));
    byTime.set(time.toFixed(3), {
      time,
      volume: clamp(Number(point.volume), 0, 2),
    });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** 片段内本地时间取值；首尾之外保持首尾，中间线性插值 */
export function sampleVolumeKeyframes(clip: Clip, localTime: number): number {
  const points = clip.volumeKeyframes ?? [];
  if (!points.length) return clip.volume;
  const time = Math.max(0, localTime);
  if (time <= points[0].time) return points[0].volume;
  const last = points[points.length - 1];
  if (time >= last.time) return last.volume;
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    if (time >= from.time && time <= to.time) {
      const span = Math.max(0.0001, to.time - from.time);
      const ratio = (time - from.time) / span;
      return from.volume + (to.volume - from.volume) * ratio;
    }
  }
  return clip.volume;
}

function round(value: number): string {
  return Number.isFinite(value) ? value.toFixed(4).replace(/\.?0+$/, '') || '0' : '0';
}

/** ffmpeg volume 表达式；variable 通常传 't' */
export function volumeKeyframeExpression(
  points: ClipVolumeKeyframe[] | undefined,
  variable = 't',
): string | null {
  if (!points?.length) return null;
  const sorted = [...points].sort((a, b) => a.time - b.time);
  if (sorted.length === 1) return round(sorted[0].volume);
  let expression = round(sorted[sorted.length - 1].volume);
  for (let index = sorted.length - 2; index >= 0; index -= 1) {
    const from = sorted[index];
    const to = sorted[index + 1];
    const span = Math.max(0.0001, to.time - from.time);
    const between = `${round(from.volume)}+(${round(to.volume)}-${round(from.volume)})*(${variable}-${round(from.time)})/${round(span)}`;
    expression = `if(lt(${variable},${round(to.time)}),${between},${expression})`;
    if (index === 0) {
      expression = `if(lt(${variable},${round(from.time)}),${round(from.volume)},${expression})`;
    }
  }
  return expression;
}
