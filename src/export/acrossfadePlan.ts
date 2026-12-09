/**
 * 音频 acrossfade 串联合流参数规划（纯函数，不依赖原生层）。
 *
 * 与视频 xfade 规划对称：拼接点前后两段音频在重叠区间做交叉淡化。本模块只做
 * 相邻判定与时长钳位，不构造滤镜命令、不触达原生层，便于参数自测。
 */

import type { ClipTransition } from '../types.ts';
import { MIN_XFADE_DURATION } from './xfadePlan.ts';

export interface AcrossfadePlan {
  /** 交叉淡化时长（秒），已钳位到合法区间 */
  duration: number;
}

/**
 * 计算一个拼接点的音频交叉淡化时长。
 *
 * @param leftEnd      前一片段在工程时间轴上的出点
 * @param rightStart   后一片段在工程时间轴上的起点（拼接点）
 * @param transition   挂在后片段上的转场定义
 * @param maxDuration  可选时长上限（受前后音频可用长度约束），缺省不额外限制
 */
export function planAcrossfade(
  leftEnd: number,
  rightStart: number,
  transition: ClipTransition,
  maxDuration?: number,
): AcrossfadePlan | null {
  if (!transition || typeof transition.duration !== 'number' || !Number.isFinite(transition.duration)) {
    return null;
  }
  // 前后片段必须相邻：前片出点不应晚于后片起点太多
  if (rightStart < leftEnd - 1e-3) return null;

  let duration = Math.max(MIN_XFADE_DURATION, transition.duration);
  if (maxDuration !== undefined && Number.isFinite(maxDuration)) {
    duration = Math.min(duration, Math.max(MIN_XFADE_DURATION, maxDuration));
  }

  return { duration: Math.round(duration * 1000) / 1000 };
}
