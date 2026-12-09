/**
 * xfade 两路合流滤镜构造（纯函数，不依赖原生层）。
 *
 * 配合 `xfadeEligibility` 配对与 `xfadePlan` 参数规划使用：把左右两段已经各自
 * 规整到统一分辨率 / 帧率的视频流标签，拼成一条 ffmpeg `xfade` 合流滤镜。
 * 本模块只负责字符串拼装，不收集输入、不改时间轴，便于参数自测。
 */

import type { XfadePlan } from './xfadePlan.ts';

function round(value: number, digits = 3): string {
  return Number.isFinite(value) ? value.toFixed(digits).replace(/\.?0+$/, '') || '0' : '0';
}

/**
 * 构造一条 xfade 合流滤镜。
 *
 * @param leftLabel  前段流标签（不含中括号）
 * @param rightLabel 后段流标签（不含中括号）
 * @param plan       拼接点过渡规划（过渡名 / 时长 / offset）
 * @param outLabel   合流输出标签（不含中括号）
 */
export function buildXfadeFilter(
  leftLabel: string,
  rightLabel: string,
  plan: XfadePlan,
  outLabel: string,
): string {
  return (
    `[${leftLabel}][${rightLabel}]xfade=transition=${plan.transitionName}` +
    `:duration=${round(plan.duration)}:offset=${round(plan.offset)}[${outLabel}]`
  );
}
