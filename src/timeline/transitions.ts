/**
 * 转场：数据只存在于「后一个片段」的 transition 字段上，拼接点即该片段起点。
 * 预览与导出共用这里的参数定义，保证两边看起来一致。
 */

import type { Clip, ClipTransition, Project, Track, TransitionKind } from '../types.ts';
import { clipEnd, previousAdjacentClip } from './ops.ts';

export const DEFAULT_TRANSITION_DURATION = 0.6;

export const TRANSITION_OPTIONS: { kind: TransitionKind; name: string; hint: string }[] = [
  { kind: 'dissolve', name: '叠化', hint: '前后画面交叉溶解' },
  { kind: 'black', name: '黑场', hint: '淡到黑再淡出' },
  { kind: 'white', name: '白场', hint: '闪白后切入' },
  { kind: 'slideLeft', name: '左滑入', hint: '下一个画面从左侧滑入' },
  { kind: 'slideRight', name: '右滑入', hint: '下一个画面从右侧滑入' },
  { kind: 'slideUp', name: '上滑入', hint: '下一个画面从上方滑入' },
  { kind: 'slideDown', name: '下滑入', hint: '下一个画面从下方滑入' },
];

export function isSlideTransition(kind: TransitionKind): boolean {
  return (
    kind === 'slideLeft' || kind === 'slideRight' || kind === 'slideUp' || kind === 'slideDown'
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

    if (transition.kind === 'dissolve') {
      // 前一个片段保持不透明并延长显示，后一个片段逐渐盖上来
      if (!active) layers.push({ track, clip: left, alpha: 1, beyondEnd: true });
      else {
        layers.push({ track, clip: left, alpha: 1, beyondEnd: time >= clipEnd(left) });
        layers.push({ track, clip: right, alpha: p });
      }
    } else if (isSlideTransition(transition.kind)) {
      // 前一个片段保持尾帧，后一个画面从画外滑入
      layers.push({ track, clip: left, alpha: 1, beyondEnd: true });
      const shiftX =
        transition.kind === 'slideLeft' ? -(1 - p) : transition.kind === 'slideRight' ? 1 - p : 0;
      const shiftY =
        transition.kind === 'slideUp' ? -(1 - p) : transition.kind === 'slideDown' ? 1 - p : 0;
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

  return { layers, veil };
}

/** 后一个片段能否在这个位置接受转场（只允许视频 / 叠加轨的相邻拼接处） */
export function canAcceptTransition(track: Track, clip: Clip): boolean {
  if (track.type !== 'video' && track.type !== 'overlay') return false;
  if (clip.kind === 'text') return false;
  return previousAdjacentClip(track, clip) !== null;
}
