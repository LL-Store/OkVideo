/**
 * 转场 → ffmpeg xfade 过渡名映射（纯函数，不依赖原生层）。
 *
 * 当前导出链仍按单片段 fade / 位置偏移模拟转场；本映射为后续把拼接点重构为
 * 双轨 xfade 合成做参数准备，确保同一种转场在预览、导出与 xfade 之间名称一致。
 */

import type { TransitionKind } from '../types';

/** 现有转场到 xfade 过渡名的对应（名称取自本机 xfade 滤镜 transition 选项） */
export const XFADE_BY_KIND: Record<TransitionKind, string> = {
  dissolve: 'fade',
  black: 'fadeblack',
  white: 'fadewhite',
  slideLeft: 'slideleft',
  slideRight: 'slideright',
  slideUp: 'slideup',
  slideDown: 'slidedown',
  wipeLeft: 'wipeleft',
  wipeRight: 'wiperight',
  wipeUp: 'wipeup',
  wipeDown: 'wipedown',
  circleCrop: 'circlecrop',
  circleOpen: 'circleopen',
  circleClose: 'circleclose',
  zoomIn: 'zoomin',
  pixelize: 'pixelize',
  blurTransition: 'hblur',
  diagTL: 'diagtl',
  diagBR: 'diagbr',
  smoothLeft: 'smoothleft',
  smoothRight: 'smoothright',
  smoothUp: 'smoothup',
  smoothDown: 'smoothdown',
  rectCrop: 'rectcrop',
  distance: 'distance',
  radial: 'radial',
  vertOpen: 'vertopen',
  vertClose: 'vertclose',
  horzOpen: 'horzopen',
  horzClose: 'horzclose',
  wipeTL: 'wipetl',
  wipeTR: 'wipetr',
  wipeBL: 'wipebl',
  wipeBR: 'wipebr',
  diagTR: 'diagtr',
  diagBL: 'diagbl',
  hlSlice: 'hlslice',
  hrSlice: 'hrslice',
  vuSlice: 'vuslice',
  vdSlice: 'vdslice',
  squeezeH: 'squeezeh',
  squeezeV: 'squeezev',
  coverLeft: 'coverleft',
  coverRight: 'coverright',
  coverUp: 'coverup',
  coverDown: 'coverdown',
  revealLeft: 'revealleft',
  revealRight: 'revealright',
  revealUp: 'revealup',
  revealDown: 'revealdown',
  hlWind: 'hlwind',
  hrWind: 'hrwind',
  vuWind: 'vuwind',
  vdWind: 'vdwind',
  fadeGrays: 'fadegrays',
  fadeFast: 'fadefast',
  fadeSlow: 'fadeslow',
};

/** 取某转场对应的 xfade 过渡名；未知类型回退 fade */
export function xfadeTransitionName(kind: TransitionKind): string {
  return XFADE_BY_KIND[kind] ?? 'fade';
}

/**
 * 本机 ffmpeg 已探测可用、但尚未纳入转场选项表的过渡候选（仅记录探测结论，
 * 未接入类型与导出链）。已上线的过渡见上方 `XFADE_BY_KIND`；本机常用过渡已全部接入。
 */
export const XFADE_EXTRA_CANDIDATES: { id: string; name: string }[] = [];
