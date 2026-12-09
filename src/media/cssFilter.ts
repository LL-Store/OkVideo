/**
 * 片段调色 → 浏览器 CSS filter 映射（纯前端，不依赖原生层）。
 *
 * 导出链走 ffmpeg 滤镜；预览侧用 CSS filter 做尽量一致的近似，让基础调整在时间线上即时可见。
 * 能被 CSS filter 直接表达的项在此映射；色温 / 色调 / 三段冷暖 / HSL 定向 / 曲线 / LUT 等
 * CSS 无法精确表达的项不在此处理，仍仅导出应用。
 */

import type { ClipFilter } from '../types.ts';

export interface CssFilterResult {
  /** 逐条 CSS filter 片段（未拼接） */
  parts: string[];
  /** 可直接赋给 style.filter 的拼接串 */
  filter: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : 0));
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** 由片段调色构造 CSS color filter 链；无可映射项时返回空串。 */
export function buildCssColorFilter(filter: ClipFilter): CssFilterResult {
  const parts: string[] = [];

  // 曝光补偿：EV 对数增益，CSS brightness 用 2^exposure 近似
  const exposure = clamp(filter.exposure ?? 0, -3, 3);
  if (Math.abs(exposure) > 1e-3) {
    parts.push(`brightness(${round(Math.pow(2, exposure))})`);
  }

  const brightness = filter.brightness ?? 0;
  if (Math.abs(brightness) > 1e-3) {
    parts.push(`brightness(${round(Math.max(0, 1 + brightness))})`);
  }

  const contrast = filter.contrast ?? 0;
  if (Math.abs(contrast) > 1e-3) {
    parts.push(`contrast(${round(Math.max(0, 1 + contrast))})`);
  }

  // 饱和度叠加自然饱和度（vibrance 近似抬升低饱和，这里做温和增量）
  let saturation = 1 + (filter.saturation ?? 0);
  const vibrance = clamp(filter.vibrance ?? 0, 0, 100);
  saturation += (vibrance / 100) * 0.5;
  if (Math.abs(saturation - 1) > 1e-3) {
    parts.push(`saturate(${round(Math.max(0, saturation))})`);
  }

  const hue = filter.hue ?? 0;
  if (Math.abs(hue) > 1e-3) {
    parts.push(`hue-rotate(${round(hue, 1)}deg)`);
  }

  if (filter.blackWhite) parts.push('grayscale(1)');
  if (filter.negative) parts.push('invert(1)');

  return { parts, filter: parts.join(' ') };
}
