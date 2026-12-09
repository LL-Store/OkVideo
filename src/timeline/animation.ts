/**
 * 片段级入场 / 出场动画预设。
 *
 * 不另建动画引擎：预设一键翻译成既有的位置 / 缩放 / 不透明度关键帧
 * （预览 sampleKeyframes 与导出 keyframeExpression 同源复用）；淡入 / 淡出
 * 直接复用片段的 fadeIn / fadeOut 秒数。应用后即为普通关键帧，可继续手调。
 */

import type { Clip, ClipKeyframe } from '../types.ts';

export type EntrancePreset =
  | 'none'
  | 'fade'
  | 'zoomIn'
  | 'springIn'
  | 'slideLeft'
  | 'slideRight'
  | 'slideUp'
  | 'slideDown';

export type ExitPreset =
  | 'none'
  | 'fade'
  | 'zoomOut'
  | 'springOut'
  | 'slideLeft'
  | 'slideRight'
  | 'slideUp'
  | 'slideDown';

export interface StageSize {
  width: number;
  height: number;
}

export const ANIMATION_PRESET_DURATION = 0.35;

interface TransformBase {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

/** 应用入场 / 出场预设后回写到片段的补丁 */
export interface AnimationPatch {
  keyframes: ClipKeyframe[];
  fadeIn: number;
  fadeOut: number;
}

function baseOf(clip: Clip): TransformBase {
  return {
    x: clip.transform.x,
    y: clip.transform.y,
    scale: Math.max(0.05, clip.transform.scale || 1),
    opacity: Math.max(0, Math.min(1, clip.transform.opacity)),
  };
}

/** 入场起始态：相对基准的偏移与初值 */
function entranceStart(preset: EntrancePreset, base: TransformBase, size: StageSize): TransformBase {
  const dx = size.width * 0.15;
  const dy = size.height * 0.15;
  switch (preset) {
    case 'zoomIn':
    case 'springIn':
      return { x: base.x, y: base.y, scale: base.scale * 0.6, opacity: 0 };
    case 'slideLeft':
      return { x: base.x - dx, y: base.y, scale: base.scale, opacity: base.opacity };
    case 'slideRight':
      return { x: base.x + dx, y: base.y, scale: base.scale, opacity: base.opacity };
    case 'slideUp':
      return { x: base.x, y: base.y + dy, scale: base.scale, opacity: base.opacity };
    case 'slideDown':
      return { x: base.x, y: base.y - dy, scale: base.scale, opacity: base.opacity };
    default:
      return base;
  }
}

/** 出场结束态：相对基准的偏移与末值 */
function exitEnd(preset: ExitPreset, base: TransformBase, size: StageSize): TransformBase {
  const dx = size.width * 0.15;
  const dy = size.height * 0.15;
  switch (preset) {
    case 'zoomOut':
    case 'springOut':
      return { x: base.x, y: base.y, scale: base.scale * 0.6, opacity: 0 };
    case 'slideLeft':
      return { x: base.x - dx, y: base.y, scale: base.scale, opacity: base.opacity };
    case 'slideRight':
      return { x: base.x + dx, y: base.y, scale: base.scale, opacity: base.opacity };
    case 'slideUp':
      return { x: base.x, y: base.y - dy, scale: base.scale, opacity: base.opacity };
    case 'slideDown':
      return { x: base.x, y: base.y + dy, scale: base.scale, opacity: base.opacity };
    default:
      return base;
  }
}

function point(time: number, state: TransformBase, easing?: ClipKeyframe['easing']): ClipKeyframe {
  return {
    time: Number(time.toFixed(3)),
    x: Math.round(state.x * 1000) / 1000,
    y: Math.round(state.y * 1000) / 1000,
    scale: Math.round(state.scale * 1000) / 1000,
    opacity: Math.round(state.opacity * 1000) / 1000,
    easing,
  };
}

/**
 * 根据入场 / 出场预设生成关键帧与淡入淡出补丁。
 * @param clip 当前片段（基准变换取 transform）
 * @param entrance 入场预设
 * @param exit 出场预设
 * @param size 工程画幅（位移偏移按比例换算）
 */
export function applyAnimation(
  clip: Clip,
  entrance: EntrancePreset,
  exit: ExitPreset,
  size: StageSize,
): AnimationPatch {
  const duration = Math.max(0.1, clipDurationOf(clip));
  const d = Math.min(ANIMATION_PRESET_DURATION, duration / 2);
  const base = baseOf(clip);

  const keyframes: ClipKeyframe[] = [];
  let fadeIn = 0;
  let fadeOut = 0;

  const hasEntranceMotion = entrance !== 'none' && entrance !== 'fade';
  const hasExitMotion = exit !== 'none' && exit !== 'fade';

  const overshoot = (): TransformBase => ({
    x: base.x,
    y: base.y,
    scale: Math.round(base.scale * 1.12 * 1000) / 1000,
    opacity: base.opacity,
  });

  if (entrance === 'fade') fadeIn = d;
  if (exit === 'fade') fadeOut = d;

  if (hasEntranceMotion) {
    const start = entranceStart(entrance, base, size);
    if (entrance === 'springIn') {
      // 回弹：起幅缩小透明 → 过冲到 112% → 落回基准
      keyframes.push(point(0, start, 'easeOut'));
      keyframes.push(point(Number((0.55 * d).toFixed(3)), overshoot()));
      keyframes.push(point(d, base));
    } else {
      keyframes.push(point(0, start, 'easeOut'));
      keyframes.push(point(d, base));
    }
  }
  if (hasExitMotion) {
    if (exit === 'springOut') {
      // 回弹出场：基准 → 先轻微过冲放大 → 落幅缩小透明
      keyframes.push(point(Math.max(d, duration - d), base));
      keyframes.push(point(Number((duration - 0.45 * d).toFixed(3)), overshoot()));
      keyframes.push(point(duration, exitEnd(exit, base, size), 'easeIn'));
    } else {
      keyframes.push(point(Math.max(d, duration - d), base));
      keyframes.push(point(duration, exitEnd(exit, base, size), 'easeIn'));
    }
  }

  // 合并同时间点（基准点去重），按时间排序
  const byTime = new Map<string, ClipKeyframe>();
  for (const kf of keyframes) {
    const key = kf.time.toFixed(3);
    byTime.set(key, { ...(byTime.get(key) ?? {}), ...kf });
  }
  const sorted = [...byTime.values()].sort((a, b) => a.time - b.time);

  return { keyframes: sorted, fadeIn, fadeOut };
}

function clipDurationOf(clip: Clip): number {
  return Math.max(0.1, clip.duration || clip.sourceDuration || 0.1);
}

/** 组合动画：一套预设同时绑定入场 + 出场配对，一键应用 */
export type ComboPreset =
  | 'none'
  | 'fadeFade'
  | 'zoomInOut'
  | 'springInOut'
  | 'slideLTR'
  | 'slideRTL'
  | 'slideUTD'
  | 'slideDTU';

export interface ComboOption {
  value: ComboPreset;
  label: string;
  entrance: EntrancePreset;
  exit: ExitPreset;
}

export const ANIMATION_COMBOS: ComboOption[] = [
  { value: 'none', label: '无', entrance: 'none', exit: 'none' },
  { value: 'fadeFade', label: '淡入 · 淡出', entrance: 'fade', exit: 'fade' },
  { value: 'zoomInOut', label: '缩放进入 · 缩放退出', entrance: 'zoomIn', exit: 'zoomOut' },
  { value: 'springInOut', label: '回弹进入 · 回弹退出', entrance: 'springIn', exit: 'springOut' },
  { value: 'slideLTR', label: '左滑入 · 右滑出', entrance: 'slideLeft', exit: 'slideRight' },
  { value: 'slideRTL', label: '右滑入 · 左滑出', entrance: 'slideRight', exit: 'slideLeft' },
  { value: 'slideUTD', label: '上滑入 · 下滑出', entrance: 'slideUp', exit: 'slideDown' },
  { value: 'slideDTU', label: '下滑入 · 上滑出', entrance: 'slideDown', exit: 'slideUp' },
];

/** 由当前入场 / 出场反查匹配的组合预设；自由配对不匹配时回退「无」 */
export function comboFor(entrance: EntrancePreset, exit: ExitPreset): ComboPreset {
  const hit = ANIMATION_COMBOS.find((item) => item.entrance === entrance && item.exit === exit);
  return hit ? hit.value : 'none';
}
