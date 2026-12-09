/** 片段 / 轨道 / 素材的默认值与工厂函数。 */

import type {
  Clip,
  ClipAudioFilter,
  ClipChromaKey,
  ClipCurves,
  ClipFilter,
  ClipKind,
  ClipText,
  ClipTransform,
  Project,
  Track,
  TrackType,
} from '@/types';

export const MIN_CLIP_DURATION = 0.1;
export const DEFAULT_IMAGE_DURATION = 5;
export const DEFAULT_TEXT_DURATION = 4;
export const DEFAULT_COLOR_DURATION = 5;
/** 插入式静帧默认时长（秒） */
export const STILL_INSERT_DURATION = 1;
export const MIN_STILL_DURATION = 0.1;
export const MAX_STILL_DURATION = 10;

/** 钳位插入静帧时长：非法值回退默认 1s，区间 [0.1, 10]s */
export function clampStillDuration(duration: number): number {
  const finite = Number.isFinite(duration) ? duration : STILL_INSERT_DURATION;
  return Math.max(MIN_STILL_DURATION, Math.min(MAX_STILL_DURATION, finite));
}

export const TRACK_TYPE_LABEL: Record<TrackType, string> = {
  video: '视频轨',
  overlay: '叠加轨',
  subtitle: '字幕轨',
  audio: '音频轨',
};

/** 新建工程时各轨道的顺序：视频在最底，字幕与音频在最上 */
export const TRACK_ORDER: TrackType[] = ['video', 'overlay', 'subtitle', 'audio'];

export const THEME_LABEL: Record<'dark' | 'light' | 'system', string> = {
  dark: '暗色',
  light: '亮色',
  system: '跟随系统',
};

export function createId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${random}`;
}

export function defaultTransform(): ClipTransform {
  return {
    x: 0,
    y: 0,
    scale: 1,
    opacity: 1,
    rotation: 0,
    flipH: false,
    flipV: false,
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    stabilize: 0,
  };
}

export function defaultCurves(): ClipCurves {
  return {
    all: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    r: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    g: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    b: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
  };
}

export function defaultFilter(): ClipFilter {
  return {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    tint: 0,
    gamma: 1,
    curves: defaultCurves(),
  };
}

export function defaultChromaKey(): ClipChromaKey {
  return { color: '#00b140', similarity: 0.3, blend: 0.1, spill: 0.2 };
}

export function defaultAudioFilter(): ClipAudioFilter {
  return { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, highpass: 0, lowpass: 0, bandpass: 0, bandreject: 0, bandQ: 1, tremolo: 0, tremoloRate: 5, limiter: 0, limiterAttack: 5, limiterRelease: 50, gate: 0, gateThreshold: -30, gateRatio: 2, gateAttack: 20, gateRelease: 250, anlmdn: 0, declip: false, declick: false, stereoWiden: 0, flanger: 0, flangerSpeed: 0.5, bass: 0, treble: 0, wavet: 0, vibrato: 0, vibratoRate: 5, chorus: 0, phaser: 0, phaserSpeed: 0.5 };
}

export function defaultText(content = '双击编辑字幕'): ClipText {
  return {
    content,
    fontFamily: 'Microsoft YaHei',
    fontSize: 56,
    color: '#ffffff',
    bold: false,
    outline: true,
    align: 'center',
    animation: 'none',
    outlineColor: '#000000',
    outlineWidth: 0,
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    letterSpacing: 0,
    lineHeight: 1.35,
    bgColor: '',
    bgOpacity: 1,
    bgPaddingX: 12,
    bgPaddingY: 6,
    bgRadius: 6,
    gradientFrom: '',
    gradientTo: '',
    gradientAngle: 180,
  };
}

export function createTrack(type: TrackType, name?: string): Track {
  return {
    id: createId('track'),
    type,
    name: name ?? TRACK_TYPE_LABEL[type],
    enabled: true,
    muted: false,
    locked: false,
    volume: 1,
    pan: 0,
    solo: false,
    ducking: false,
    duckLevel: 0.35,
    duckAttack: 0.15,
    duckRelease: 0.35,
    duckTriggers: [],
    clips: [],
  };
}

export function createProject(
  name: string,
  width: number,
  height: number,
  fps: number,
): Project {
  return {
    format: 'OKVIDEO',
    version: 1,
    name,
    width,
    height,
    fps,
    tracks: TRACK_ORDER.map((type) => createTrack(type)),
    markers: [],
    createdAt: Date.now(),
    modified: false,
  };
}

export interface ClipInit {
  kind: ClipKind;
  name: string;
  source?: string;
  color?: string;
  sourceDuration?: number;
  duration: number;
  start: number;
  hasAudio?: boolean;
  text?: ClipText;
}

export function createClip(init: ClipInit): Clip {
  const duration = Math.max(MIN_CLIP_DURATION, init.duration);
  return {
    id: createId('clip'),
    kind: init.kind,
    name: init.name,
    source: init.source ?? '',
    ...(init.color ? { color: init.color } : {}),
    sourceDuration: init.sourceDuration ?? 0,
    inPoint: 0,
    outPoint: init.sourceDuration && init.sourceDuration > 0 ? init.sourceDuration : duration,
    start: Math.max(0, init.start),
    duration,
    speed: 1,
    reverse: false,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    transform: defaultTransform(),
    filter: defaultFilter(),
    audioFilter: defaultAudioFilter(),
    hasAudio: init.hasAudio === true,
    ...(init.text ? { text: init.text } : {}),
  };
}
