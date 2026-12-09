/**
 * 双轨 xfade 合流的前置判定（纯函数，不依赖原生层）。
 *
 * 导出链重构分步：第 1 阶段先把「哪些片段能参与两路 xfade 合流」与「相邻可合流
 * 配对」抽成纯函数并自测；第 2 阶段再接滤镜图两路合流；第 3 阶段接音频
 * acrossfade。本模块不构造 ffmpeg 命令、不触达原生层。
 *
 * 第一阶段只纳入结构最规整的铺满静态视频：无关键帧动画、无位移 / 缩放 / 翻转 /
 * 裁剪 / 旋转、无抠像 / 混合模式 / 发光、不变速、不倒放。带这些属性的片段仍走
 * 现有单片段 overlay 近似，兜底不受影响。
 */

import type { Clip } from '../types.ts';
import { hasTransformKeyframes } from '../timeline/keyframes.ts';
import { clipEnd } from '../timeline/ops.ts';
import { planXfade, type XfadePlan } from './xfadePlan.ts';

/** 该片段是否可作为 xfade 双轨合流的一路画面。 */
export function isXfadeEligible(clip: Clip): boolean {
  if (clip.kind !== 'video') return false;
  if (clip.reverse) return false;
  if (clip.missing || !clip.source) return false;
  if (hasTransformKeyframes(clip)) return false;

  const t = clip.transform;
  if (t.scale !== 1 || t.x !== 0 || t.y !== 0) return false;
  const crop = t.crop;
  const cropped =
    !!crop && (crop.left > 0 || crop.right > 0 || crop.top > 0 || crop.bottom > 0);
  if (t.rotation || t.flipH || t.flipV || cropped) return false;

  if (clip.key) return false;
  if (clip.blend && clip.blend !== 'normal') return false;
  if ((clip.filter.glow ?? 0) > 0) return false;
  if (clip.speed && Math.abs(clip.speed - 1) > 0.001) return false;

  return true;
}

export interface XfadePair {
  left: Clip;
  right: Clip;
  plan: XfadePlan;
}

/**
 * 按时间顺序扫描片段，找出双方都合格、相邻且后片段挂了转场的可合流配对。
 * 规划失败（不相邻 / 非法时长等）的配对被跳过，回退现有 overlay 链路。
 */
export function buildXfadePairs(clips: Clip[]): XfadePair[] {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const pairs: XfadePair[] = [];

  for (let i = 1; i < sorted.length; i += 1) {
    const left = sorted[i - 1];
    const right = sorted[i];
    if (!right.transition) continue;
    if (!isXfadeEligible(left) || !isXfadeEligible(right)) continue;
    if (Math.abs(clipEnd(left) - right.start) > 0.05) continue;

    const plan = planXfade(clipEnd(left), right.start, right.transition);
    if (plan) pairs.push({ left, right, plan });
  }

  return pairs;
}
