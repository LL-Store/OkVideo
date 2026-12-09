/**
 * 调整图层：把调整层的调色参数合并到时段重叠的下层片段上（路线 A：合并到下层片段）。
 *
 * 调整层本身不引入素材、不参与合成；其调色滤镜在导出时叠加到
 * 与它时段相交的下层视频 / 图像片段。本模块只做纯函数，便于自测。
 */

import type { Clip, ClipFilter, Project } from '../types.ts';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** 两段时间是否相交（半开区间 [start, start+duration)） */
export function segmentsOverlap(
  aStart: number,
  aDuration: number,
  bStart: number,
  bDuration: number,
): boolean {
  return aStart < bStart + bDuration && bStart < aStart + aDuration;
}

/** 收集与指定片段时段重叠的所有调整层片段 */
export function collectAdjustmentClips(project: Project, clip: Clip): Clip[] {
  if (clip.kind === 'adjust') return [];
  const result: Clip[] = [];
  for (const track of project.tracks) {
    for (const other of track.clips) {
      if (other.kind !== 'adjust') continue;
      if (segmentsOverlap(clip.start, clip.duration, other.start, other.duration)) {
        result.push(other);
      }
    }
  }
  return result;
}

/** 叠加两个 -100…100 的调色值并钳位 */
function mix100(base: number | undefined, adj: number | undefined): number {
  return clamp((base ?? 0) + (adj ?? 0), -100, 100);
}

/** 数值强度叠加：基础值 + 各调整层取值求和后钳到 [min, max]，忽略 undefined */
function sumNumber(
  base: number | undefined,
  adjustments: Clip[],
  key: keyof ClipFilter,
  min: number,
  max: number,
): number {
  const adj = adjustments.reduce((acc, clip) => acc + ((clip.filter[key] as number | undefined) ?? 0), 0);
  return clamp((base ?? 0) + adj, min, max);
}

/** 开关项合并：基础片段或任一调整层开启即为开（OR） */
function orFlag(base: ClipFilter, adjustments: Clip[], key: keyof ClipFilter): boolean {
  return Boolean(base[key]) || adjustments.some((clip) => Boolean(clip.filter[key]));
}

/**
 * 把若干调整层的调色参数合并到基础滤镜上。
 * 调色项（亮度/对比/饱和/色温/冷暖/HSL/色相/Gamma）与特效强度、降噪开关一并合并；
 * LUT / 曲线无法叠加，保留基础片段原值。
 */
export function mergeAdjustmentFilters(
  base: ClipFilter,
  adjustments: Clip[],
): ClipFilter {
  if (!adjustments.length) return base;

  const sum100 = (key: 'temperature' | 'tint' | 'balanceShadow' | 'balanceMid' | 'balanceHighlight' | 'hslSaturation' | 'hslLightness'): number =>
    mix100(base[key], adjustments.reduce((acc, clip) => acc + (clip.filter[key] ?? 0), 0));

  const merged: ClipFilter = {
    ...base,
    brightness: clamp(base.brightness + adjustments.reduce((a, c) => a + (c.filter.brightness ?? 0), 0), -1, 1),
    contrast: clamp(base.contrast + adjustments.reduce((a, c) => a + (c.filter.contrast ?? 0), 0), -1, 1),
    saturation: clamp(base.saturation + adjustments.reduce((a, c) => a + (c.filter.saturation ?? 0), 0), -1, 1),
    temperature: sum100('temperature'),
    tint: sum100('tint'),
    balanceShadow: sum100('balanceShadow'),
    balanceMid: sum100('balanceMid'),
    balanceHighlight: sum100('balanceHighlight'),
    hslSaturation: sum100('hslSaturation'),
    hslLightness: sum100('hslLightness'),
    hue: clamp((base.hue ?? 0) + adjustments.reduce((a, c) => a + (c.filter.hue ?? 0), 0), -180, 180),
    gamma: clamp((base.gamma ?? 1) * adjustments.reduce((a, c) => a * (c.filter.gamma ?? 1), 1), 0.2, 3),
  };

  // 0–100 特效强度：叠加后钳到 100
  const strength0100: (keyof ClipFilter)[] = [
    'glow', 'sharpen', 'grain', 'denoise', 'cas', 'tmedian', 'edgeBlur', 'trail',
    'glitch', 'vignette', 'pixelize', 'posterize', 'motionBlur', 'autoContrast', 'vibrance',
  ];
  for (const key of strength0100) {
    (merged[key] as number | undefined) = sumNumber(base[key] as number | undefined, adjustments, key, 0, 100);
  }

  // 模糊半径 0–20px；跨域对称项 -100…100；曝光 -3…3 EV
  merged.blur = sumNumber(base.blur, adjustments, 'blur', 0, 20);
  merged.lensDistort = sumNumber(base.lensDistort, adjustments, 'lensDistort', -100, 100);
  merged.colorTemp = sumNumber(base.colorTemp, adjustments, 'colorTemp', -100, 100);
  merged.exposure = sumNumber(base.exposure, adjustments, 'exposure', -3, 3);

  // 降噪 / 画面开关：任一调整层开启即开（OR）
  const flags: (keyof ClipFilter)[] = [
    'denoiseStrong', 'bm3d', 'deband', 'deblock', 'deinterlace', 'chromaDenoise', 'gradfun',
    'temporalDenoise', 'negative', 'blackWhite', 'autoWhite', 'deFlicker',
  ];
  for (const key of flags) {
    (merged[key] as boolean | undefined) = orFlag(base, adjustments, key);
  }

  // 定向色组：基础片段未指定时沿用调整层色组
  if (!merged.hslColor) {
    for (const clip of adjustments) {
      if (clip.filter.hslColor) {
        merged.hslColor = clip.filter.hslColor;
        break;
      }
    }
  }

  return merged;
}
