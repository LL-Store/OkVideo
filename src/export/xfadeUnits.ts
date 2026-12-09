/**
 * 轨道片段的合流单元分组（纯函数，不依赖原生层）。
 *
 * 供导出编排层按时间序分发：可 xfade 合流的相邻配对归为一个 `xfade` 单元，
 * 其余片段各成一个 `single` 单元。编排层下一步只需按单元类型选择两路合流
 * 还是单片段 overlay，不必在主循环里临时判定配对关系。
 */

import type { Clip } from '../types.ts';
import { buildXfadePairs, type XfadePair } from './xfadeEligibility.ts';

export type TimelineUnit =
  | { type: 'single'; clip: Clip }
  | { type: 'xfade'; pair: XfadePair };

/**
 * 把片段序列按时间序切分为合流单元；同一配对的左右片段只出现一次。
 * 输入片段应已按起点排序；未参与配对的片段保持原顺序成为 single。
 */
export function buildTimelineUnits(clips: Clip[]): TimelineUnit[] {
  const pairs = buildXfadePairs(clips);
  const pairedIds = new Set<string>();
  for (const pair of pairs) {
    pairedIds.add(pair.left.id);
    pairedIds.add(pair.right.id);
  }

  const units: TimelineUnit[] = [];
  let cursor = 0;
  const sorted = [...clips].sort((a, b) => a.start - b.start);

  for (const pair of pairs) {
    // 配对左侧之前、尚未归入单元的片段，按顺序补成 single
    while (cursor < sorted.length && sorted[cursor].start < pair.left.start) {
      units.push({ type: 'single', clip: sorted[cursor] });
      cursor += 1;
    }
    units.push({ type: 'xfade', pair });
    // 跳过已归入该配对的左右两段
    while (
      cursor < sorted.length &&
      (sorted[cursor].id === pair.left.id || sorted[cursor].id === pair.right.id)
    ) {
      cursor += 1;
    }
  }

  while (cursor < sorted.length) {
    units.push({ type: 'single', clip: sorted[cursor] });
    cursor += 1;
  }

  return units;
}
