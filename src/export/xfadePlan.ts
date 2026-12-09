/**
 * 转场双轨 xfade 参数规划（纯函数，不依赖原生层）。
 *
 * 导出链重构方向：主轨相邻片段在拼接点用 ffmpeg `xfade` 把前段尾帧与后段头帧合流，
 * 替代当前单片段 fade / 位移近似。本模块只做拼接点的过渡时长钳位与时间轴参数计算，
 * 不构造滤镜命令、不触达原生层，便于参数自测。
 *
 * 时间轴约定：转场挂在后一个片段上，拼接点即后片段起点 `rightStart`；过渡以该点为中点，
 * 区间为 `[offset, offset + duration]`，中点落在 `rightStart`。
 */

import type { ClipTransition } from '../types.ts';
import { xfadeTransitionName } from './xfadeMap.ts';

/** 单段转场允许的最小时长（秒） */
export const MIN_XFADE_DURATION = 0.05;

export interface XfadePlan {
  /** xfade 过渡名（本机滤镜 transition 选项） */
  transitionName: string;
  /** 实际过渡时长（秒），已钳位到合法区间 */
  duration: number;
  /** 转场在合成输出时间轴上的开始时刻（秒） */
  offset: number;
  /** 拼接点时刻（后片段起点，过渡中点） */
  midpoint: number;
}

/**
 * 计算一个拼接点的 xfade 参数。
 *
 * @param leftEnd      前一个片段在工程时间轴上的出点
 * @param rightStart   后一个片段在工程时间轴上的起点（拼接点 / 过渡中点）
 * @param transition   挂在后片段上的转场定义
 * @param maxDuration 可选时长上限（受前后片段可用长度约束），缺省不额外限制
 */
export function planXfade(
  leftEnd: number,
  rightStart: number,
  transition: ClipTransition,
  maxDuration?: number,
): XfadePlan | null {
  if (!transition || typeof transition.duration !== 'number' || !Number.isFinite(transition.duration)) {
    return null;
  }

  // 前后片段必须相邻：前片出点不应晚于后片起点太多
  if (rightStart < leftEnd - 1e-3) return null;

  let duration = Math.max(MIN_XFADE_DURATION, transition.duration);
  if (maxDuration !== undefined && Number.isFinite(maxDuration)) {
    duration = Math.min(duration, Math.max(MIN_XFADE_DURATION, maxDuration));
  }

  const midpoint = rightStart;
  let offset = midpoint - duration / 2;

  // 过渡不早于时间轴起点；被起点裁切时压缩时长并把中点右移保持从 0 开始
  if (offset < 0) {
    offset = 0;
    duration = Math.max(MIN_XFADE_DURATION, midpoint * 2);
  }

  return {
    transitionName: xfadeTransitionName(transition.kind),
    duration: Math.round(duration * 1000) / 1000,
    offset: Math.round(offset * 1000) / 1000,
    midpoint: Math.round(midpoint * 1000) / 1000,
  };
}
