/**
 * 转场：数据只存在于「后一个片段」的 transition 字段上，拼接点即该片段起点。
 * 预览与导出共用这里的参数定义，保证两边看起来一致。
 */

import type { Clip, ClipTransition, Project, Track, TransitionKind } from '../types.ts';
import { clipDuration, clipEnd, previousAdjacentClip, zOrder } from './ops.ts';

export const DEFAULT_TRANSITION_DURATION = 0.6;
export const MIN_TRANSITION_DURATION = 0.1;
export const MAX_TRANSITION_DURATION = 3;

/**
 * 钳位转场时长：下限 0.1s、上限 3s，且不超过左右相邻片段各自时长
 * （转场重叠不能把任一片段压成空段）。非法数值回退默认时长。
 */
export function clampTransitionDuration(left: Clip | null, right: Clip, duration: number): number {
  const byLeft = left ? clipEnd(left) - left.start : Number.POSITIVE_INFINITY;
  const byRight = clipDuration(right);
  const max = Math.min(MAX_TRANSITION_DURATION, byLeft, byRight);
  const finite = Number.isFinite(duration) ? duration : DEFAULT_TRANSITION_DURATION;
  const floor = Math.min(MIN_TRANSITION_DURATION, Math.max(0, max));
  return Math.max(floor, Math.min(max, finite));
}

export const TRANSITION_OPTIONS: { kind: TransitionKind; name: string; hint: string }[] = [
  { kind: 'dissolve', name: '叠化', hint: '前后画面交叉溶解' },
  { kind: 'black', name: '黑场', hint: '淡到黑再淡出' },
  { kind: 'white', name: '白场', hint: '闪白后切入' },
  { kind: 'slideLeft', name: '左滑入', hint: '下一个画面从左侧滑入' },
  { kind: 'slideRight', name: '右滑入', hint: '下一个画面从右侧滑入' },
  { kind: 'slideUp', name: '上滑入', hint: '下一个画面从上方滑入' },
  { kind: 'slideDown', name: '下滑入', hint: '下一个画面从下方滑入' },
  { kind: 'wipeLeft', name: '左擦除', hint: '新画面自左向右擦除覆盖' },
  { kind: 'wipeRight', name: '右擦除', hint: '新画面自右向左擦除覆盖' },
  { kind: 'wipeUp', name: '上擦除', hint: '新画面自下而上擦除覆盖' },
  { kind: 'wipeDown', name: '下擦除', hint: '新画面自上而下擦除覆盖' },
  { kind: 'circleCrop', name: '圆形展开', hint: '新画面以圆形扩展开出' },
  { kind: 'circleOpen', name: '圆框打开', hint: '圆框由内向外张开揭示新画面' },
  { kind: 'circleClose', name: '圆框收拢', hint: '圆框由外向内收拢切到新画面' },
  { kind: 'zoomIn', name: '缩放推入', hint: '新画面由小放大推入覆盖' },
  { kind: 'pixelize', name: '像素化', hint: '画面经像素块过渡到新画面' },
  { kind: 'blurTransition', name: '模糊过渡', hint: '画面经模糊溶解到新画面' },
  { kind: 'diagTL', name: '对角左上', hint: '新画面自左上对角擦入' },
  { kind: 'diagBR', name: '对角右下', hint: '新画面自右下对角擦入' },
  { kind: 'smoothLeft', name: '平滑左移', hint: '新画面平滑自左侧移入' },
  { kind: 'smoothRight', name: '平滑右移', hint: '新画面平滑自右侧移入' },
  { kind: 'smoothUp', name: '平滑上移', hint: '新画面平滑自上方移入' },
  { kind: 'smoothDown', name: '平滑下移', hint: '新画面平滑自下方移入' },
  { kind: 'rectCrop', name: '矩形裁剪', hint: '新画面以矩形框扩展开出' },
  { kind: 'distance', name: '距离溶解', hint: '画面按距离渐变溶解' },
  { kind: 'radial', name: '径向展开', hint: '新画面自中心径向展开' },
  { kind: 'vertOpen', name: '竖向打开', hint: '画面竖向由中向两侧打开' },
  { kind: 'vertClose', name: '竖向收拢', hint: '画面竖向向中间收拢' },
  { kind: 'horzOpen', name: '横向打开', hint: '画面横向由中向两侧打开' },
  { kind: 'horzClose', name: '横向收拢', hint: '画面横向向中间收拢' },
  { kind: 'wipeTL', name: '左上擦除', hint: '新画面自左上对角擦除覆盖' },
  { kind: 'wipeTR', name: '右上擦除', hint: '新画面自右上对角擦除覆盖' },
  { kind: 'wipeBL', name: '左下擦除', hint: '新画面自左下对角擦除覆盖' },
  { kind: 'wipeBR', name: '右下擦除', hint: '新画面自右下对角擦除覆盖' },
  { kind: 'diagTR', name: '对角右上', hint: '新画面自右上对角擦入' },
  { kind: 'diagBL', name: '对角左下', hint: '新画面自左下对角擦入' },
  { kind: 'hlSlice', name: '水平左切片', hint: '新画面自水平左切片推入' },
  { kind: 'hrSlice', name: '水平右切片', hint: '新画面自水平右切片推入' },
  { kind: 'vuSlice', name: '垂直上切片', hint: '新画面自垂直上切片推入' },
  { kind: 'vdSlice', name: '垂直下切片', hint: '新画面自垂直下切片推入' },
  { kind: 'squeezeH', name: '横向挤压', hint: '画面横向挤压过渡到新画面' },
  { kind: 'squeezeV', name: '纵向挤压', hint: '画面纵向挤压过渡到新画面' },
  { kind: 'coverLeft', name: '左覆盖', hint: '新画面自左侧推入覆盖' },
  { kind: 'coverRight', name: '右覆盖', hint: '新画面自右侧推入覆盖' },
  { kind: 'coverUp', name: '上覆盖', hint: '新画面自上方推入覆盖' },
  { kind: 'coverDown', name: '下覆盖', hint: '新画面自下方推入覆盖' },
  { kind: 'revealLeft', name: '左揭示', hint: '旧画面自左侧揭开' },
  { kind: 'revealRight', name: '右揭示', hint: '旧画面自右侧揭开' },
  { kind: 'revealUp', name: '上揭示', hint: '旧画面自上方揭开' },
  { kind: 'revealDown', name: '下揭示', hint: '旧画面自下方揭开' },
  { kind: 'hlWind', name: '水平左窗口', hint: '新画面自水平左窗口展开' },
  { kind: 'hrWind', name: '水平右窗口', hint: '新画面自水平右窗口展开' },
  { kind: 'vuWind', name: '垂直上窗口', hint: '新画面自垂直上窗口展开' },
  { kind: 'vdWind', name: '垂直下窗口', hint: '新画面自垂直下窗口展开' },
  { kind: 'fadeGrays', name: '灰阶过渡', hint: '画面经灰阶层次过渡' },
  { kind: 'fadeFast', name: '快速淡入', hint: '节奏更快的淡入淡出' },
  { kind: 'fadeSlow', name: '慢速淡入', hint: '节奏更缓的淡入淡出' },
];

export function isSlideTransition(kind: TransitionKind): boolean {
  return (
    kind === 'slideLeft' || kind === 'slideRight' || kind === 'slideUp' || kind === 'slideDown' ||
    kind === 'smoothLeft' || kind === 'smoothRight' || kind === 'smoothUp' || kind === 'smoothDown'
  );
}

export function isWipeTransition(kind: TransitionKind): boolean {
  return (
    kind === 'wipeLeft' || kind === 'wipeRight' || kind === 'wipeUp' || kind === 'wipeDown' ||
    kind === 'diagTL' || kind === 'diagBR' ||
    kind === 'wipeTL' || kind === 'wipeTR' || kind === 'wipeBL' || kind === 'wipeBR' ||
    kind === 'diagTR' || kind === 'diagBL'
  );
}

export function isCircleTransition(kind: TransitionKind): boolean {
  return kind === 'circleCrop' || kind === 'circleOpen' || kind === 'circleClose';
}

/** 四向基础擦除的预览遮罩方向；其余擦除 / 对角类型返回 null，仍走 alpha 叠化兜底 */
export function wipeMask(
  kind: TransitionKind,
  p: number,
): { dir: 'left' | 'right' | 'top' | 'bottom'; p: number } | null {
  const clamped = Math.min(1, Math.max(0, p));
  switch (kind) {
    case 'wipeLeft':
      return { dir: 'left', p: clamped };
    case 'wipeRight':
      return { dir: 'right', p: clamped };
    case 'wipeUp':
      return { dir: 'top', p: clamped };
    case 'wipeDown':
      return { dir: 'bottom', p: clamped };
    default:
      return null;
  }
}

/** 圆形 / 径向转场预览半径（0..1）；非该族返回 null */
export function circleRadius(kind: TransitionKind, p: number): number | null {
  if (!isCircleTransition(kind) && kind !== 'radial') return null;
  return Math.min(1, Math.max(0, p));
}

export interface RectMask {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** 矩形 / 竖横向开合转场的四边收缩比例（0..1，1 为该边全收）；其余类型返回 null */
export function rectMask(kind: TransitionKind, p: number): RectMask | null {
  const c = 1 - Math.min(1, Math.max(0, p));
  switch (kind) {
    case 'rectCrop':
      return { top: c, right: c, bottom: c, left: c };
    case 'vertOpen':
    case 'vertClose':
      return { top: c, right: 0, bottom: c, left: 0 };
    case 'horzOpen':
    case 'horzClose':
      return { top: 0, right: c, bottom: 0, left: c };
    case 'hlWind':
      return { top: 0, right: 0, bottom: 0, left: c };
    case 'hrWind':
      return { top: 0, right: c, bottom: 0, left: 0 };
    case 'vuWind':
      return { top: 0, right: 0, bottom: c, left: 0 };
    case 'vdWind':
      return { top: c, right: 0, bottom: 0, left: 0 };
    default:
      return null;
  }
}

export interface PushShift {
  /** 位移挂载侧：cover 推新画面层，reveal 移旧画面层 */
  side: 'left' | 'right';
  shiftX: number;
  shiftY: number;
}

/** 挤压转场单轴缩放比例（sx/sy 0..1）；其余类型返回 null */
export function squeezeScale(kind: TransitionKind, p: number): { sx: number; sy: number } | null {
  const k = Math.min(1, Math.max(0, p));
  switch (kind) {
    case 'squeezeH':
      return { sx: k, sy: 1 };
    case 'squeezeV':
      return { sx: 1, sy: k };
    default:
      return null;
  }
}

/** 缩放推入转场整体缩放比例（从 0.4 随进度放到 1）；其余类型返回 null */
export function zoomScale(kind: TransitionKind, p: number): { sx: number; sy: number } | null {
  const k = 0.4 + 0.6 * Math.min(1, Math.max(0, p));
  return kind === 'zoomIn' ? { sx: k, sy: k } : null;
}

/** 模糊过渡转场的初始模糊强度（px，随进度消退到 0）；其余类型返回 null */
export function blurFade(kind: TransitionKind, p: number): number | null {
  if (kind !== 'blurTransition') return null;
  const k = 1 - Math.min(1, Math.max(0, p));
  return Math.max(0, Math.min(20, k * 8));
}

/** 快 / 慢淡入的 alpha 缓动曲线（0..1）；其余类型返回线性 p */
export function fadeAlpha(kind: TransitionKind, p: number): number {
  const t = Math.min(1, Math.max(0, p));
  if (kind === 'fadeFast') return 1 - (1 - t) * (1 - t);
  if (kind === 'fadeSlow') return t * t;
  return t;
}

/** 灰阶过渡的灰度强度（1 全灰 → 0 彩色，随进度消退）；其余类型返回 null */
export function grayscaleFade(kind: TransitionKind, p: number): number | null {
  if (kind !== 'fadeGrays') return null;
  return 1 - Math.min(1, Math.max(0, p));
}

/** 对角 / 四角擦除的出发角与揭示进度；其余类型返回 null */
export function diagMask(
  kind: TransitionKind,
  p: number,
): { corner: 'tl' | 'br' | 'tr' | 'bl'; p: number } | null {
  const clamped = Math.min(1, Math.max(0, p));
  switch (kind) {
    case 'diagTL':
    case 'wipeTL':
      return { corner: 'tl', p: clamped };
    case 'diagBR':
    case 'wipeBR':
      return { corner: 'br', p: clamped };
    case 'diagTR':
    case 'wipeTR':
      return { corner: 'tr', p: clamped };
    case 'diagBL':
    case 'wipeBL':
      return { corner: 'bl', p: clamped };
    default:
      return null;
  }
}

/** 对角 / 四角擦除的 clip-path polygon 字符串；非对角族返回 null */
export function diagPolygon(kind: TransitionKind, p: number): string | null {
  const diag = diagMask(kind, p);
  if (!diag) return null;
  const q = diag.p * 100;
  const r = (1 - diag.p) * 100;
  switch (diag.corner) {
    case 'tl':
      return `polygon(0% 0%, ${q}% 0%, 100% 100%, 0% ${q}%)`;
    case 'br':
      return `polygon(100% 100%, 100% ${r}%, 0% 0%, ${r}% 100%)`;
    case 'tr':
      return `polygon(100% 0%, 100% ${q}%, 0% 100%, ${r}% 0%)`;
    case 'bl':
      return `polygon(0% 100%, ${q}% 100%, 100% 0%, 0% ${r}%)`;
  }
}

/** 覆盖 / 揭示八向与切片四向的位移分量（-1..1 相对画面尺寸）；其余类型返回 null */
export function pushShift(kind: TransitionKind, p: number): PushShift | null {
  const k = 1 - Math.min(1, Math.max(0, p));
  switch (kind) {
    case 'coverLeft':
      return { side: 'right', shiftX: -k, shiftY: 0 };
    case 'coverRight':
      return { side: 'right', shiftX: k, shiftY: 0 };
    case 'coverUp':
      return { side: 'right', shiftX: 0, shiftY: -k };
    case 'coverDown':
      return { side: 'right', shiftX: 0, shiftY: k };
    case 'hlSlice':
      return { side: 'right', shiftX: -k, shiftY: 0 };
    case 'hrSlice':
      return { side: 'right', shiftX: k, shiftY: 0 };
    case 'vuSlice':
      return { side: 'right', shiftX: 0, shiftY: -k };
    case 'vdSlice':
      return { side: 'right', shiftX: 0, shiftY: k };
    case 'revealLeft':
      return { side: 'left', shiftX: -k, shiftY: 0 };
    case 'revealRight':
      return { side: 'left', shiftX: k, shiftY: 0 };
    case 'revealUp':
      return { side: 'left', shiftX: 0, shiftY: -k };
    case 'revealDown':
      return { side: 'left', shiftX: 0, shiftY: k };
    default:
      return null;
  }
}

/** 缩放 / 像素化 / 模糊等形变过渡：预览侧暂以叠化 alpha 渐变兜底 */
export function isMorphTransition(kind: TransitionKind): boolean {
  return kind === 'zoomIn' || kind === 'pixelize' || kind === 'blurTransition';
}

/** 矩形 / 距离 / 径向 / 开合等暂未写专属遮罩的过渡：预览以叠化 alpha 渐变兜底 */
export function isFallbackTransition(kind: TransitionKind): boolean {
  return (
    kind === 'rectCrop' ||
    kind === 'distance' ||
    kind === 'radial' ||
    kind === 'vertOpen' ||
    kind === 'vertClose' ||
    kind === 'horzOpen' ||
    kind === 'horzClose' ||
    kind === 'hlSlice' ||
    kind === 'hrSlice' ||
    kind === 'vuSlice' ||
    kind === 'vdSlice' ||
    kind === 'squeezeH' ||
    kind === 'squeezeV' ||
    kind === 'coverLeft' ||
    kind === 'coverRight' ||
    kind === 'coverUp' ||
    kind === 'coverDown' ||
    kind === 'revealLeft' ||
    kind === 'revealRight' ||
    kind === 'revealUp' ||
    kind === 'revealDown' ||
    kind === 'hlWind' ||
    kind === 'hrWind' ||
    kind === 'vuWind' ||
    kind === 'vdWind' ||
    kind === 'fadeGrays' ||
    kind === 'fadeFast' ||
    kind === 'fadeSlow'
  );
}

export function transitionName(kind: TransitionKind): string {
  return TRANSITION_OPTIONS.find((item) => item.kind === kind)?.name ?? '转场';
}

export interface PreviewLayer {
  track: Track;
  clip: Clip;
  alpha: number;
  /** 该片段已超出自身出点，靠素材尾帧继续显示（叠化时使用） */
  beyondEnd?: boolean;
  /** 滑动转场位移，-1..1 表示相对画面尺寸的比例 */
  shiftX?: number;
  shiftY?: number;
  /** 方向擦除遮罩：p 0→1 为新画面揭示进度；仅四向基础擦除在预览侧用 clip-path 近似 */
  mask?: { dir: 'left' | 'right' | 'top' | 'bottom'; p: number };
  /** 圆形遮罩半径（0..1，相对画面半对角线）；仅圆形转场在预览侧用 clip-path circle 近似 */
  circle?: number;
  /** 矩形 / 开合遮罩四边收缩比例（0..1）；仅对应转场在预览侧用 clip-path inset 近似 */
  rect?: RectMask;
  /** 挤压转场单轴缩放比例（0..1）；仅挤压转场在预览侧用 scale 近似 */
  squeeze?: { sx: number; sy: number };
  /** 模糊过渡初始强度（px，随进度消退）；仅模糊过渡在预览侧用 CSS blur 近似 */
  blur?: number;
  /** 灰阶过渡灰度强度（1 全灰 → 0 彩色，随进度消退）；仅灰阶过渡近似 */
  gray?: number;
  /** 对角 / 四角擦除的 clip-path polygon 字符串；仅对角族在预览侧用 polygon 斜切近似 */
  poly?: string;
}

export interface PreviewFrame {
  layers: PreviewLayer[];
  veil?: { color: string; alpha: number };
}

interface JunctionState {
  left: Clip;
  right: Clip;
  transition: ClipTransition;
  progress: number;
}

function junctionAt(track: Track, time: number): JunctionState | null {
  for (const clip of track.clips) {
    if (!clip.transition) continue;
    const left = previousAdjacentClip(track, clip);
    if (!left) continue;
    const duration = Math.max(0.05, clip.transition.duration);
    if (time >= clip.start && time < clip.start + duration) {
      return {
        left,
        right: clip,
        transition: clip.transition,
        progress: (time - clip.start) / duration,
      };
    }
  }
  return null;
}

/** 当前位置每个轨道要画的图层（含转场额外露出的前一个片段） */
export function previewFrameAt(project: Project, time: number): PreviewFrame {
  const layers: PreviewLayer[] = [];
  let veil: PreviewFrame['veil'];

  for (const track of project.tracks) {
    if (!track.enabled) continue;
    const active = track.clips.find(
      (clip) => time >= clip.start - 1e-6 && time < clipEnd(clip) - 1e-6,
    );
    const junction = junctionAt(track, time);

    if (!junction) {
      if (active) layers.push({ track, clip: active, alpha: 1 });
      continue;
    }

    const { left, right, transition, progress } = junction;
    const p = Math.min(1, Math.max(0, progress));

    if (
      transition.kind === 'dissolve' ||
      isWipeTransition(transition.kind) ||
      isCircleTransition(transition.kind) ||
      isMorphTransition(transition.kind) ||
      isFallbackTransition(transition.kind)
    ) {
      // 叠化 / 擦除：前一个片段保持不透明并延长显示，后一个片段逐渐盖上来；
      // 四向基础擦除用方向遮罩揭示（alpha 保持 1），其余以 alpha 渐变兜底
      const mask = wipeMask(transition.kind, p);
      const circle = circleRadius(transition.kind, p);
      const rect = rectMask(transition.kind, p);
      const push = pushShift(transition.kind, p);
      const squeeze = squeezeScale(transition.kind, p) ?? zoomScale(transition.kind, p);
      const blur = blurFade(transition.kind, p);
      const gray = grayscaleFade(transition.kind, p);
      const poly = diagPolygon(transition.kind, p);
      const reveal =
        mask !== null || circle !== null || rect !== null || push !== null ||
        squeeze !== null || blur !== null || gray !== null || poly !== null;
      const leftShift = push?.side === 'left' ? { shiftX: push.shiftX, shiftY: push.shiftY } : {};
      const rightShift = push?.side === 'right' ? { shiftX: push.shiftX, shiftY: push.shiftY } : {};
      if (!active) layers.push({ track, clip: left, alpha: 1, beyondEnd: true, ...leftShift });
      else {
        layers.push({ track, clip: left, alpha: 1, beyondEnd: time >= clipEnd(left), ...leftShift });
        layers.push({
          track,
          clip: right,
          alpha: reveal ? 1 : fadeAlpha(transition.kind, p),
          mask: mask ?? undefined,
          circle: circle ?? undefined,
          rect: rect ?? undefined,
          squeeze: squeeze ?? undefined,
          blur: blur ?? undefined,
          gray: gray ?? undefined,
          poly: poly ?? undefined,
          ...rightShift,
        });
      }
    } else if (isSlideTransition(transition.kind)) {
      // 前一个片段保持尾帧，后一个画面从画外滑入
      layers.push({ track, clip: left, alpha: 1, beyondEnd: true });
      const shiftX =
        transition.kind === 'slideLeft' || transition.kind === 'smoothLeft'
          ? -(1 - p)
          : transition.kind === 'slideRight' || transition.kind === 'smoothRight'
            ? 1 - p
            : 0;
      const shiftY =
        transition.kind === 'slideUp' || transition.kind === 'smoothUp'
          ? -(1 - p)
          : transition.kind === 'slideDown' || transition.kind === 'smoothDown'
            ? 1 - p
            : 0;
      layers.push({
        track,
        clip: right,
        alpha: 1,
        shiftX,
        shiftY,
      });
    } else if (transition.kind === 'black') {
      const leftAlpha = p < 0.5 ? 1 - p * 2 : 0;
      const rightAlpha = p < 0.5 ? 0 : (p - 0.5) * 2;
      if (leftAlpha > 0 && !active) layers.push({ track, clip: left, alpha: leftAlpha, beyondEnd: true });
      if (leftAlpha > 0 && active) layers.push({ track, clip: left, alpha: leftAlpha, beyondEnd: time >= clipEnd(left) });
      if (active) layers.push({ track, clip: active, alpha: rightAlpha });
    } else {
      // 白场：画面先被白闪盖住，中段后再揭出后一个视频
      const flash = Math.sin(Math.PI * p);
      veil = { color: '#ffffff', alpha: flash };
      if (!active) layers.push({ track, clip: left, alpha: 1, beyondEnd: true });
      else {
        layers.push({ track, clip: left, alpha: 1, beyondEnd: time >= clipEnd(left) });
        layers.push({ track, clip: right, alpha: Math.min(1, p * 1.4) });
      }
    }
  }

  const ordered = [...layers].sort((a, b) => zOrder(a.clip) - zOrder(b.clip));

  return { layers: ordered, veil };
}

/** 后一个片段能否在这个位置接受转场（只允许视频 / 叠加轨的相邻拼接处） */
export function canAcceptTransition(track: Track, clip: Clip): boolean {
  if (track.type !== 'video' && track.type !== 'overlay') return false;
  if (clip.kind === 'text') return false;
  return previousAdjacentClip(track, clip) !== null;
}

export interface ThumbLayerStyle {
  opacity: number;
  clipPath?: string;
  transform?: string;
}

/**
 * 面板转场卡片示意：按进度 p(0..1) 计算「新画面」层的遮罩 / 位移 / 缩放，
 * 方向参数与播放器预览同源，仅用于缩略图循环演示。
 */
export function thumbLayer(kind: TransitionKind, p: number): ThumbLayerStyle {
  const t = Math.min(1, Math.max(0, p));
  const mask = wipeMask(kind, t);
  const circle = circleRadius(kind, t);
  const rect = rectMask(kind, t);
  const push = pushShift(kind, t);
  const squeeze = squeezeScale(kind, t) ?? zoomScale(kind, t);
  const poly = diagPolygon(kind, t);

  // 滑动转场：新画面从画外滑入
  if (isSlideTransition(kind)) {
    const sx =
      kind === 'slideLeft' || kind === 'smoothLeft' ? -(1 - t)
      : kind === 'slideRight' || kind === 'smoothRight' ? 1 - t : 0;
    const sy =
      kind === 'slideUp' || kind === 'smoothUp' ? -(1 - t)
      : kind === 'slideDown' || kind === 'smoothDown' ? 1 - t : 0;
    return { opacity: 1, transform: `translate(${sx * 100}%, ${sy * 100}%)` };
  }

  const style: ThumbLayerStyle = { opacity: fadeAlpha(kind, t) };

  if (poly !== null) {
    style.clipPath = poly;
  } else if (circle !== null) {
    style.clipPath = `circle(${circle * 50}% at 50% 50%)`;
  } else if (mask) {
    const hidden = (1 - t) * 100;
    const top = mask.dir === 'top' ? hidden : 0;
    const right = mask.dir === 'left' ? hidden : 0;
    const bottom = mask.dir === 'bottom' ? hidden : 0;
    const left = mask.dir === 'right' ? hidden : 0;
    style.clipPath = `inset(${top}% ${right}% ${bottom}% ${left}%)`;
  } else if (rect) {
    style.clipPath = `inset(${rect.top * 50}% ${rect.right * 50}% ${rect.bottom * 50}% ${rect.left * 50}%)`;
  }

  if (push) {
    style.transform = `translate(${push.shiftX * 100}%, ${push.shiftY * 100}%)`;
  } else if (squeeze) {
    style.transform = `scale(${squeeze.sx}, ${squeeze.sy})`;
  }

  return style;
}
