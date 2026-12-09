/**
 * 片段画面关键帧：位置 / 缩放 / 不透明度。
 *
 * 预览用 sampleKeyframes 逐帧取值；导出把同一组关键帧翻译成 ffmpeg 时间表达式，
 * scale 使用 eval=frame，位置写入 overlay 的 x/y，透明度写入 geq 的 alpha。
 */

import type { Clip, ClipKeyframe, ClipTransform } from '../types.ts';

export type KeyframeProperty = 'x' | 'y' | 'scale' | 'opacity';
export type KeyframeEasing = NonNullable<ClipKeyframe['easing']>;

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
}

/** 按缓动方式把线性进度 [0,1] 映射为曲线进度；供采样与曲线绘制复用 */
export function easedRatio(ratio: number, easing: KeyframeEasing = 'linear'): number {
  const r = clamp(ratio, 0, 1);
  if (easing === 'easeIn') return r * r;
  if (easing === 'easeOut') return 1 - (1 - r) * (1 - r);
  if (easing === 'easeInOut') return r < 0.5 ? 2 * r * r : 1 - (-2 * r + 2) ** 2 / 2;
  return r;
}

function easeRatio(ratio: number, easing: KeyframeEasing = 'linear'): number {
  return easedRatio(ratio, easing);
}

function normalizeEasing(value: ClipKeyframe['easing']): KeyframeEasing {
  return value === 'easeIn' || value === 'easeOut' || value === 'easeInOut' ? value : 'linear';
}

/** 去掉重复时间点（后者覆盖前者）并按时间排序 */
export function normalizeKeyframes(points: ClipKeyframe[] | undefined, duration: number): ClipKeyframe[] {
  if (!points?.length) return [];
  const byTime = new Map<string, ClipKeyframe>();
  for (const point of points) {
    const time = clamp(Number(point.time), 0, Math.max(0, duration));
    byTime.set(time.toFixed(3), {
      time,
      x: Number.isFinite(point.x) ? point.x : 0,
      y: Number.isFinite(point.y) ? point.y : 0,
      scale: clamp(Number(point.scale), 0.05, 5),
      opacity: clamp(Number(point.opacity), 0, 1),
      easing: normalizeEasing(point.easing),
    });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export function hasTransformKeyframes(clip: Clip): boolean {
  return (clip.keyframes?.length ?? 0) > 0;
}

/** 按片段内本地时间取值；首尾之外保持首尾值，中间线性插值 */
export function sampleKeyframes(clip: Clip, localTime: number): ClipTransform {
  const points = clip.keyframes ?? [];
  if (!points.length) return clip.transform;
  const time = Math.max(0, localTime);
  if (time <= points[0].time) {
    return {
      ...clip.transform,
      x: points[0].x,
      y: points[0].y,
      scale: points[0].scale,
      opacity: points[0].opacity,
    };
  }
  const last = points[points.length - 1];
  if (time >= last.time) {
    return {
      ...clip.transform,
      x: last.x,
      y: last.y,
      scale: last.scale,
      opacity: last.opacity,
    };
  }
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    if (time >= from.time && time <= to.time) {
      const span = Math.max(0.0001, to.time - from.time);
      const ratio = easeRatio((time - from.time) / span, from.easing);
      const mix = (a: number, b: number) => a + (b - a) * ratio;
      return {
        ...clip.transform,
        x: mix(from.x, to.x),
        y: mix(from.y, to.y),
        scale: mix(from.scale, to.scale),
        opacity: mix(from.opacity, to.opacity),
      };
    }
  }
  return clip.transform;
}

function round(value: number): string {
  return Number.isFinite(value) ? value.toFixed(4).replace(/\.?0+$/, '') || '0' : '0';
}

function easeExpression(ratio: string, easing: ClipKeyframe['easing']): string {
  if (easing === 'easeIn') return `pow(${ratio},2)`;
  if (easing === 'easeOut') return `(1-pow(1-${ratio},2))`;
  if (easing === 'easeInOut') {
    return `if(lt(${ratio},0.5),2*pow(${ratio},2),1-pow(-2*${ratio}+2,2)/2)`;
  }
  return ratio;
}

/**
 * 生成基于时间变量的线性插值表达式。
 * variable 传 't' 给 scale / overlay，传 'T' 给 geq。
 */
export function keyframeExpression(
  points: ClipKeyframe[] | undefined,
  property: KeyframeProperty,
  variable: string,
): string {
  if (!points?.length) return '0';
  const sorted = [...points].sort((a, b) => a.time - b.time);
  if (sorted.length === 1) return round(sorted[0][property]);
  let expression = round(sorted[sorted.length - 1][property]);
  for (let index = sorted.length - 2; index >= 0; index -= 1) {
    const from = sorted[index];
    const to = sorted[index + 1];
    const span = Math.max(0.0001, to.time - from.time);
    const ratio = `(${variable}-${round(from.time)})/${round(span)}`;
    const eased = easeExpression(ratio, from.easing);
    const between =
      `${round(from[property])}+(${round(to[property])}-${round(from[property])})*` +
      `(${eased})`;
    expression = `if(lt(${variable},${round(to.time)}),${between},${expression})`;
    if (index === 0) {
      expression = `if(lt(${variable},${round(from.time)}),${round(from[property])},${expression})`;
    }
  }
  return expression;
}
