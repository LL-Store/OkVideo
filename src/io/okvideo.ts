/**
 * `.okvideo` 工程文件读写。
 *
 * 它是一个标准 zip 压缩包：
 * - `project.json`：工程描述（轨道、片段、剪辑点、转场、滤镜、字幕与特效参数）；
 * - `media/`：只有勾选「包含素材」时才存在，存放素材二进制。
 *
 * 打开时先只读 `project.json`（不解压素材），确认工程结构后再按需解压，
 * 超大工程也不会在打开瞬间卡住。
 */

import JSZip from 'jszip';
import { remove } from '@tauri-apps/plugin-fs';
import { normalizeKeyframes as normalizeClipKeyframes } from '../timeline/keyframes.ts';
import { normalizeVolumeKeyframes } from '../timeline/volumeKeyframes.ts';
import type {
  BlendMode,
  Clip,
  ClipAudioFilter,
  ClipChromaKey,
  ClipCurves,
  ClipFilter,
  ClipKeyframe,
  ClipText,
  ClipTransform,
  ClipTransition,
  ClipVolumeKeyframe,
  CurvePoint,
  LoadedProject,
  MediaAsset,
  Project,
  SerializeMediaEntry,
  SerializeResult,
  Track,
  TrackType,
} from '@/types';
import { PROJECT_FORMAT, PROJECT_VERSION } from '@/types';
import { TRACK_TYPE_LABEL, defaultAudioFilter, defaultFilter, defaultText, defaultTransform } from '@/constants';
import { clipDuration } from '@/timeline/ops';
import {
  baseName,
  cacheRoot,
  dirName,
  ensureDir,
  isNative,
  joinPath,
  listenSaveProgress,
  openProjectStream,
  pathExists,
  readBinary,
  saveProjectStream,
  writeBinary,
} from './native';

export const PROJECT_FILE_NAME = 'project.json';
export const MEDIA_DIR = 'media';

interface SerializedClip {
  kind: Clip['kind'];
  name: string;
  /** 相对工程目录的路径，或打包模式下的 `media/xxx` 内部路径 */
  path: string;
  /** 原始绝对路径，工程移动后作为兜底 */
  absPath?: string;
  color?: string;
  sourceDuration: number;
  inPoint: number;
  outPoint: number;
  start: number;
  duration: number;
  speed: number;
  reverse?: boolean;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  transform: ClipTransform;
  keyframes?: ClipKeyframe[];
  volumeKeyframes?: ClipVolumeKeyframe[];
  filter: ClipFilter;
  key?: ClipChromaKey;
  audioFilter?: ClipAudioFilter;
  hasAudio: boolean;
  text?: ClipText;
  /** 与前一相邻片段的转场（拼接点在本片段起点） */
  transition?: ClipTransition;
  groupId?: string;
  linkId?: string;
  zIndex?: number;
  blend?: BlendMode;
}

interface SerializedTrack {
  id?: string;
  type: TrackType;
  name: string;
  enabled: boolean;
  muted?: boolean;
  locked: boolean;
  volume?: number;
  pan?: number;
  solo?: boolean;
  ducking?: boolean;
  duckLevel?: number;
  duckAttack?: number;
  duckRelease?: number;
  duckTriggers?: string[];
  clips: SerializedClip[];
}

interface SerializedProject {
  format: string;
  version: number;
  name: string;
  width: number;
  height: number;
  fps: number;
  createdAt: number;
  /** true 表示素材已打进 media/ 目录 */
  packMedia: boolean;
  tracks: SerializedTrack[];
  markers?: Array<{ id: string; time: number; label: string; color: string }>;
}

function clampNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clampCrop(value: unknown): number {
  return Math.max(0, Math.min(0.45, clampNumber(value, 0)));
}

function normalizeTransform(raw: Partial<ClipTransform> | undefined): ClipTransform {
  const crop = raw?.crop;
  const rotation = clampNumber(raw?.rotation, 0);
  return {
    ...defaultTransform(),
    ...(raw ?? {}),
    rotation: rotation === 90 || rotation === 180 || rotation === 270 ? rotation : 0,
    flipH: raw?.flipH === true,
    flipV: raw?.flipV === true,
    stabilize: Math.max(0, Math.min(10, clampNumber(raw?.stabilize, 0))),
    crop: {
      left: clampCrop(crop?.left),
      top: clampCrop(crop?.top),
      right: clampCrop(crop?.right),
      bottom: clampCrop(crop?.bottom),
    },
  };
}

function normalizeFilter(raw: Partial<ClipFilter> | undefined): ClipFilter {
  return {
    ...defaultFilter(),
    ...(raw ?? {}),
    temperature: Math.max(-100, Math.min(100, clampNumber(raw?.temperature, 0))),
    tint: Math.max(-100, Math.min(100, clampNumber(raw?.tint, 0))),
    balanceShadow: Math.max(-100, Math.min(100, clampNumber(raw?.balanceShadow, 0))),
    balanceMid: Math.max(-100, Math.min(100, clampNumber(raw?.balanceMid, 0))),
    balanceHighlight: Math.max(-100, Math.min(100, clampNumber(raw?.balanceHighlight, 0))),
    hue: Math.max(-180, Math.min(180, clampNumber(raw?.hue, 0))),
    hslColor:
      raw?.hslColor === 'r' || raw?.hslColor === 'y' || raw?.hslColor === 'g' ||
      raw?.hslColor === 'c' || raw?.hslColor === 'b' || raw?.hslColor === 'm'
        ? raw.hslColor
        : undefined,
    hslSaturation: Math.max(-100, Math.min(100, clampNumber(raw?.hslSaturation, 0))),
    hslLightness: Math.max(-100, Math.min(100, clampNumber(raw?.hslLightness, 0))),
    hslHue: Math.max(-180, Math.min(180, clampNumber(raw?.hslHue, 0))),
    gamma: Math.max(0.2, Math.min(3, clampNumber(raw?.gamma, 1))),
    blur: Math.max(0, Math.min(20, clampNumber(raw?.blur, 0))),
    glow: Math.max(0, Math.min(100, clampNumber(raw?.glow, 0))),
    sharpen: Math.max(0, Math.min(100, clampNumber(raw?.sharpen, 0))),
    grain: Math.max(0, Math.min(100, clampNumber(raw?.grain, 0))),
    denoise: Math.max(0, Math.min(100, clampNumber(raw?.denoise, 0))),
    denoiseChroma: Math.max(0, Math.min(100, clampNumber(raw?.denoiseChroma, 0))),
    denoiseStrong: raw?.denoiseStrong === true,
    bm3d: raw?.bm3d === true,
    deband: raw?.deband === true,
    deblock: raw?.deblock === true,
    deblockWeak: raw?.deblockWeak === true,
    deinterlace: raw?.deinterlace === true,
    lensDistort: Math.max(-100, Math.min(100, clampNumber(raw?.lensDistort ?? 0, 0))),
    lensK2: Math.max(-100, Math.min(100, clampNumber(raw?.lensK2 ?? 0, 0))),
    chromaDenoise: raw?.chromaDenoise === true,
    gradfun: raw?.gradfun === true,
    temporalDenoise: raw?.temporalDenoise === true,
    glitch: Math.max(0, Math.min(100, clampNumber(raw?.glitch, 0))),
    vignette: Math.max(0, Math.min(100, clampNumber(raw?.vignette, 0))),
    pixelize: Math.max(0, Math.min(100, clampNumber(raw?.pixelize, 0))),
    posterize: Math.max(0, Math.min(100, clampNumber(raw?.posterize, 0))),
    motionBlur: Math.max(0, Math.min(100, clampNumber(raw?.motionBlur, 0))),
    negative: raw?.negative === true,
    blackWhite: raw?.blackWhite === true,
    cas: Math.max(0, Math.min(100, clampNumber(raw?.cas, 0))),
    tmedian: Math.max(0, Math.min(100, clampNumber(raw?.tmedian, 0))),
    edgeBlur: Math.max(0, Math.min(100, clampNumber(raw?.edgeBlur, 0))),
    trail: Math.max(0, Math.min(100, clampNumber(raw?.trail, 0))),
    autoContrast: Math.max(0, Math.min(100, clampNumber(raw?.autoContrast, 0))),
    vibrance: Math.max(0, Math.min(100, clampNumber(raw?.vibrance, 0))),
    autoWhite: raw?.autoWhite === true,
    deFlicker: raw?.deFlicker === true,
    colorTemp: Math.max(-100, Math.min(100, clampNumber(raw?.colorTemp ?? 0, 0))),
    exposure: Math.max(-3, Math.min(3, clampNumber(raw?.exposure ?? 0, 0))),
    ...(typeof raw?.lut === 'string' && raw.lut ? { lut: raw.lut } : { lut: undefined }),
    curves: normalizeCurves(raw?.curves),
  };
}

function normalizeCurveChannel(raw: unknown, fallback: CurvePoint[]): CurvePoint[] {
  if (!Array.isArray(raw)) return fallback;
  const points = raw
    .filter((item) => item && Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.y)))
    .map((item) => ({
      x: Math.max(0, Math.min(1, Number(item.x))),
      y: Math.max(0, Math.min(1, Number(item.y))),
    }))
    .sort((a, b) => a.x - b.x);
  if (points.length < 2) return fallback;
  points[0] = { x: 0, y: points[0].y };
  points[points.length - 1] = { x: 1, y: points[points.length - 1].y };
  return points;
}

function normalizeCurves(raw: Partial<ClipCurves> | undefined): ClipCurves {
  const linear: CurvePoint[] = [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
  return {
    all: normalizeCurveChannel(raw?.all, linear),
    r: normalizeCurveChannel(raw?.r, linear),
    g: normalizeCurveChannel(raw?.g, linear),
    b: normalizeCurveChannel(raw?.b, linear),
  };
}

function normalizeKey(raw: Partial<ClipChromaKey> | undefined): ClipChromaKey | undefined {
  if (!raw) return undefined;
  const color = typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : '#00b140';
  return {
    color,
    similarity: Math.max(0, Math.min(1, clampNumber(raw.similarity, 0.3))),
    blend: Math.max(0, Math.min(1, clampNumber(raw.blend, 0.1))),
    spill: Math.max(0, Math.min(1, clampNumber(raw.spill, 0.2))),
  };
}

/** 素材去重：同一个文件被多次使用只打包一份；重名文件自动加后缀 */
function uniqueMediaName(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  let index = 2;
  let candidate = `${stem}-${index}${ext}`;
  while (used.has(candidate)) {
    index += 1;
    candidate = `${stem}-${index}${ext}`;
  }
  used.add(candidate);
  return candidate;
}

/**
 * 序列化工程。
 * @param projectDir 工程文件所在目录；轻量模式用它算相对路径
 * @param packMedia 是否把素材打包进 zip
 */
export function serializeProject(
  project: Project,
  projectDir: string,
  packMedia: boolean,
): SerializeResult {
  const usedNames = new Set<string>();
  const pathToInner = new Map<string, string>();
  const mediaFiles: string[] = [];
  const mediaEntries: SerializeMediaEntry[] = [];

  const tracks: SerializedTrack[] = project.tracks.map((track) => ({
    id: track.id,
    type: track.type,
    name: track.name,
    enabled: track.enabled,
    muted: track.muted ?? false,
    locked: track.locked,
    volume: track.volume ?? 1,
    pan: track.pan ?? 0,
    solo: track.solo ?? false,
    ducking: track.ducking ?? false,
    duckLevel: track.duckLevel ?? 0.35,
    duckAttack: track.duckAttack ?? 0.15,
    duckRelease: track.duckRelease ?? 0.35,
    duckTriggers: [...(track.duckTriggers ?? [])],
    clips: track.clips.map((clip) => {
      const base: SerializedClip = {
        kind: clip.kind,
        name: clip.name,
        path: clip.source,
        sourceDuration: clip.sourceDuration,
        inPoint: clip.inPoint,
        outPoint: clip.outPoint,
        start: clip.start,
        duration: clipDuration(clip),
        speed: clip.speed,
        ...(clip.reverse ? { reverse: true } : {}),
        volume: clip.volume,
        fadeIn: clip.fadeIn,
        fadeOut: clip.fadeOut,
        transform: { ...clip.transform },
        ...(clip.keyframes?.length
          ? {
              keyframes: clip.keyframes.map((point) => ({
                time: point.time,
                x: point.x,
                y: point.y,
                scale: point.scale,
                opacity: point.opacity,
              })),
            }
          : {}),
        ...(clip.volumeKeyframes?.length
          ? {
              volumeKeyframes: clip.volumeKeyframes.map((point) => ({
                time: point.time,
                volume: point.volume,
              })),
            }
          : {}),
        filter: { ...clip.filter },
        ...(clip.key ? { key: { ...clip.key } } : {}),
        ...(clip.audioFilter ? { audioFilter: { ...clip.audioFilter } } : {}),
        hasAudio: clip.hasAudio,
        ...(clip.color ? { color: clip.color } : {}),
        ...(clip.text ? { text: { ...clip.text } } : {}),
        ...(clip.transition ? { transition: { ...clip.transition } } : {}),
        ...(clip.groupId ? { groupId: clip.groupId } : {}),
        ...(clip.linkId ? { linkId: clip.linkId } : {}),
        ...(typeof clip.zIndex === 'number' ? { zIndex: clip.zIndex } : {}),
        ...(clip.blend && clip.blend !== 'normal' ? { blend: clip.blend } : {}),
      };

      if (clip.kind === 'text' || clip.kind === 'color' || !clip.source) {
        return base;
      }

      if (packMedia) {
        let inner = pathToInner.get(clip.source);
        if (!inner) {
          const fileName = uniqueMediaName(
            clip.source.split(/[\\/]/).pop() ?? 'media',
            usedNames,
          );
          inner = `${MEDIA_DIR}/${fileName}`;
          pathToInner.set(clip.source, inner);
          mediaFiles.push(clip.source);
          mediaEntries.push({ absPath: clip.source, innerPath: inner });
        }
        return { ...base, path: inner, absPath: clip.source };
      }

      const relative = relativize(projectDir, clip.source);
      return { ...base, path: relative ?? clip.source, absPath: clip.source };
    }),
  }));

  const payload: SerializedProject = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: project.name,
    width: project.width,
    height: project.height,
    fps: project.fps,
    createdAt: project.createdAt,
    packMedia,
    tracks,
    markers: (project.markers ?? []).map((marker) => ({
      id: marker.id,
      time: Math.max(0, marker.time),
      label: marker.label,
      color: marker.color,
    })),
  };

  return { json: JSON.stringify(payload, null, 2), mediaFiles, mediaEntries };
}

/** 本模块内的相对路径换算（与 io/native 的 relativePath 保持同样规则） */
function relativize(fromDir: string, target: string): string | null {
  const normalizedFrom = fromDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const normalizedTo = target.replace(/\\/g, '/');
  if (!normalizedFrom) return null;
  const from = normalizedFrom.split('/');
  const to = normalizedTo.split('/');
  const caseInsensitive = /^[a-zA-Z]:$/.test(from[0] ?? '');
  const same = (a = '', b = '') =>
    caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (!same(from[0], to[0])) return null;

  let common = 0;
  while (common < from.length && common < to.length && same(from[common], to[common])) {
    common += 1;
  }
  const up = from.slice(common).map(() => '..');
  return [...up, ...to.slice(common)].join('/') || './';
}

interface ParseOptions {
  /** 工程文件所在目录 */
  projectDir: string;
  /** 打包模式下的素材根目录（解压缓存目录） */
  mediaRoot: string | null;
  /** 素材是否存在的判定 */
  exists: (path: string) => Promise<boolean>;
}

/** 解析 project.json；返回工程与缺失素材数量 */
export async function parseProject(
  text: string,
  options: ParseOptions,
): Promise<{ project: Project; packMedia: boolean; missing: number }> {
  let payload: SerializedProject;
  try {
    payload = JSON.parse(text) as SerializedProject;
  } catch {
    throw new Error('project.json 解析失败：不是有效的 JSON');
  }
  if (!payload || payload.format !== PROJECT_FORMAT) {
    throw new Error('不是有效的 .okvideo 工程文件');
  }
  if (!Array.isArray(payload.tracks) || payload.tracks.length === 0) {
    throw new Error('工程文件里没有轨道');
  }

  const packMedia = payload.packMedia === true;
  let missing = 0;

  const tracks: Track[] = [];
  const usedTrackIds = new Set<string>();
  for (const rawTrack of payload.tracks) {
    const type: TrackType =
      rawTrack.type === 'overlay' || rawTrack.type === 'subtitle' || rawTrack.type === 'audio'
        ? rawTrack.type
        : 'video';
    const clips: Clip[] = [];

    for (const rawClip of rawTrack.clips ?? []) {
      const kind =
        rawClip.kind === 'video' ||
        rawClip.kind === 'image' ||
        rawClip.kind === 'audio' ||
        rawClip.kind === 'text' ||
        rawClip.kind === 'color' ||
        rawClip.kind === 'adjust'
          ? rawClip.kind
          : 'video';

      let source = '';
      let resolved = true;
      if (kind !== 'text' && kind !== 'color' && kind !== 'adjust') {
        const stored = typeof rawClip.path === 'string' ? rawClip.path : '';
        const absFallback = typeof rawClip.absPath === 'string' ? rawClip.absPath : '';
        const candidates: string[] = [];
        if (packMedia && stored) {
          candidates.push(options.mediaRoot ? joinPath(options.mediaRoot, stored) : stored);
        } else if (stored) {
          candidates.push(
            /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(stored) ? stored : joinPath(options.projectDir, stored),
          );
        }
        if (absFallback) candidates.push(absFallback);

        resolved = false;
        for (const candidate of candidates) {
          if (!source) source = candidate;
          if (await options.exists(candidate)) {
            source = candidate;
            resolved = true;
            break;
          }
        }
        if (!resolved) missing += 1;
      }

      const duration = Math.max(
        0.1,
        clampNumber(rawClip.duration, Math.max(0.1, clampNumber(rawClip.outPoint, 0) - clampNumber(rawClip.inPoint, 0))),
      );

      clips.push({
        id: `clip_${Math.random().toString(36).slice(2, 10)}`,
        kind,
        name: typeof rawClip.name === 'string' && rawClip.name ? rawClip.name : '片段',
        source,
        ...(typeof rawClip.color === 'string' ? { color: rawClip.color } : {}),
        sourceDuration: clampNumber(rawClip.sourceDuration, 0),
        inPoint: clampNumber(rawClip.inPoint, 0),
        outPoint: clampNumber(rawClip.outPoint, duration),
        start: Math.max(0, clampNumber(rawClip.start, 0)),
        duration,
        speed: clampNumber(rawClip.speed, 1) || 1,
        reverse: rawClip.reverse === true,
        volume: Math.max(0, Math.min(2, clampNumber(rawClip.volume, 1))),
        fadeIn: Math.max(0, clampNumber(rawClip.fadeIn, 0)),
        fadeOut: Math.max(0, clampNumber(rawClip.fadeOut, 0)),
        transform: normalizeTransform(rawClip.transform),
        keyframes: normalizeClipKeyframes(rawClip.keyframes, duration),
        ...(rawClip.volumeKeyframes?.length
          ? { volumeKeyframes: normalizeVolumeKeyframes(rawClip.volumeKeyframes, duration) }
          : {}),
        filter: normalizeFilter(rawClip.filter),
        ...(normalizeKey(rawClip.key) ? { key: normalizeKey(rawClip.key) } : {}),
        ...(rawClip.audioFilter
          ? {
              audioFilter: {
                ...defaultAudioFilter(),
                ...rawClip.audioFilter,
                denoise: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.denoise, 0))),
                denoiseNf: Math.max(-80, Math.min(-20, clampNumber(rawClip.audioFilter.denoiseNf ?? -25, -25))),
                echo: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.echo, 0))),
                echoDelay: Math.max(20, Math.min(300, clampNumber(rawClip.audioFilter.echoDelay ?? 40, 40))),
                echoDecay: Math.max(0.05, Math.min(0.6, clampNumber(rawClip.audioFilter.echoDecay ?? 0.3, 0.3))),
                echoInGain: Math.max(0, Math.min(1, clampNumber(rawClip.audioFilter.echoInGain ?? 0.8, 0.8))),
                echoOutGain: Math.max(0, Math.min(1, clampNumber(rawClip.audioFilter.echoOutGain ?? 0.9, 0.9))),
                compressor: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.compressor, 0))),
                compThreshold: Math.max(-60, Math.min(0, clampNumber(rawClip.audioFilter.compThreshold ?? -20, -20))),
                compAttack: Math.max(1, Math.min(200, clampNumber(rawClip.audioFilter.compAttack ?? 20, 20))),
                compRelease: Math.max(10, Math.min(1000, clampNumber(rawClip.audioFilter.compRelease ?? 250, 250))),
                compKnee: Math.max(1, Math.min(8, clampNumber(rawClip.audioFilter.compKnee ?? 2, 2))),
                eqLow: Math.max(-12, Math.min(12, clampNumber(rawClip.audioFilter.eqLow, 0))),
                eqMid: Math.max(-12, Math.min(12, clampNumber(rawClip.audioFilter.eqMid, 0))),
                eqHigh: Math.max(-12, Math.min(12, clampNumber(rawClip.audioFilter.eqHigh, 0))),
                eqLowFreq: Math.max(20, Math.min(500, clampNumber(rawClip.audioFilter.eqLowFreq ?? 250, 250))),
                eqMidFreq: Math.max(200, Math.min(5000, clampNumber(rawClip.audioFilter.eqMidFreq ?? 1000, 1000))),
                eqHighFreq: Math.max(1000, Math.min(16000, clampNumber(rawClip.audioFilter.eqHighFreq ?? 4000, 4000))),
                eqQ: Math.max(0.1, Math.min(5, clampNumber(rawClip.audioFilter.eqQ ?? 1, 1))),
                normalize: rawClip.audioFilter.normalize === true,
                speechnorm: rawClip.audioFilter.speechnorm === true,
                speechExpansion: Math.max(1, Math.min(4, clampNumber(rawClip.audioFilter.speechExpansion ?? 2, 2))),
                speechCompression: Math.max(1, Math.min(4, clampNumber(rawClip.audioFilter.speechCompression ?? 2, 2))),
                pitch: Math.max(-12, Math.min(12, clampNumber(rawClip.audioFilter.pitch ?? 0, 0))),
                highpass: Math.max(0, Math.min(400, clampNumber(rawClip.audioFilter.highpass ?? 0, 0))),
                lowpass: Math.max(0, Math.min(16000, clampNumber(rawClip.audioFilter.lowpass ?? 0, 0))),
                bandpass: Math.max(0, Math.min(16000, clampNumber(rawClip.audioFilter.bandpass ?? 0, 0))),
                bandreject: Math.max(0, Math.min(16000, clampNumber(rawClip.audioFilter.bandreject ?? 0, 0))),
                bandQ: Math.max(0.1, Math.min(20, clampNumber(rawClip.audioFilter.bandQ ?? 1, 1))),
                tremolo: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.tremolo ?? 0, 0))),
                tremoloRate: Math.max(0.1, Math.min(20, clampNumber(rawClip.audioFilter.tremoloRate ?? 5, 5))),
                tremoloDepth: Math.max(0, Math.min(1, clampNumber(rawClip.audioFilter.tremoloDepth ?? 0.5, 0.5))),
                limiter: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.limiter ?? 0, 0))),
                limiterAttack: Math.max(1, Math.min(200, clampNumber(rawClip.audioFilter.limiterAttack ?? 5, 5))),
                limiterRelease: Math.max(10, Math.min(1000, clampNumber(rawClip.audioFilter.limiterRelease ?? 50, 50))),
                gate: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.gate ?? 0, 0))),
                gateThreshold: Math.max(-60, Math.min(-10, clampNumber(rawClip.audioFilter.gateThreshold ?? -30, -30))),
                gateRatio: Math.max(1, Math.min(10, clampNumber(rawClip.audioFilter.gateRatio ?? 2, 2))),
                gateAttack: Math.max(1, Math.min(200, clampNumber(rawClip.audioFilter.gateAttack ?? 20, 20))),
                gateRelease: Math.max(20, Math.min(1000, clampNumber(rawClip.audioFilter.gateRelease ?? 250, 250))),
                anlmdn: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.anlmdn ?? 0, 0))),
                anlmdnResearch: Math.max(0.002, Math.min(0.02, clampNumber(rawClip.audioFilter.anlmdnResearch ?? 0.006, 0.006))),
                declip: rawClip.audioFilter.declip === true,
                declipW: Math.max(10, Math.min(100, clampNumber(rawClip.audioFilter.declipW ?? 55, 55))),
                declipO: Math.max(50, Math.min(95, clampNumber(rawClip.audioFilter.declipO ?? 75, 75))),
                declipT: Math.max(1, Math.min(100, clampNumber(rawClip.audioFilter.declipT ?? 10, 10))),
                declipM: rawClip.audioFilter.declipM === 1 ? 1 : 0,
                declipN: Math.max(100, Math.min(9999, clampNumber(rawClip.audioFilter.declipN ?? 1000, 1000))),
                declick: rawClip.audioFilter.declick === true,
                declickW: Math.max(10, Math.min(100, clampNumber(rawClip.audioFilter.declickW ?? 55, 55))),
                declickO: Math.max(50, Math.min(95, clampNumber(rawClip.audioFilter.declickO ?? 75, 75))),
                declickT: Math.max(1, Math.min(100, clampNumber(rawClip.audioFilter.declickT ?? 2, 2))),
                declickB: Math.max(0, Math.min(10, clampNumber(rawClip.audioFilter.declickB ?? 2, 2))),
                declickM: rawClip.audioFilter.declickM === 1 ? 1 : 0,
                stereoWiden: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.stereoWiden ?? 0, 0))),
                flanger: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.flanger ?? 0, 0))),
                flangerSpeed: Math.max(0.1, Math.min(10, clampNumber(rawClip.audioFilter.flangerSpeed ?? 0.5, 0.5))),
                flangerRegen: Math.max(-95, Math.min(95, clampNumber(rawClip.audioFilter.flangerRegen ?? 0, 0))),
                flangerDelay: Math.max(0, Math.min(30, clampNumber(rawClip.audioFilter.flangerDelay ?? 0, 0))),
                flangerShape: rawClip.audioFilter.flangerShape === 1 ? 1 : 0,
                flangerPhase: Math.max(0, Math.min(360, clampNumber(rawClip.audioFilter.flangerPhase ?? 25, 25))),
                flangerInterp: rawClip.audioFilter.flangerInterp === 1 ? 1 : 0,
                bass: Math.max(-12, Math.min(12, clampNumber(rawClip.audioFilter.bass ?? 0, 0))),
                bassFreq: Math.max(20, Math.min(500, clampNumber(rawClip.audioFilter.bassFreq ?? 100, 100))),
                treble: Math.max(-12, Math.min(12, clampNumber(rawClip.audioFilter.treble ?? 0, 0))),
                trebleFreq: Math.max(1000, Math.min(16000, clampNumber(rawClip.audioFilter.trebleFreq ?? 3000, 3000))),
                wavet: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.wavet ?? 0, 0))),
                wavetLevels: Math.max(1, Math.min(12, clampNumber(rawClip.audioFilter.wavetLevels ?? 10, 10))),
                vibrato: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.vibrato ?? 0, 0))),
                vibratoRate: Math.max(0.1, Math.min(20, clampNumber(rawClip.audioFilter.vibratoRate ?? 5, 5))),
                vibratoDepth: Math.max(0, Math.min(1, clampNumber(rawClip.audioFilter.vibratoDepth ?? 0.5, 0.5))),
                chorus: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.chorus ?? 0, 0))),
                chorusDelay: Math.max(20, Math.min(100, clampNumber(rawClip.audioFilter.chorusDelay ?? 40, 40))),
                chorusSpeed: Math.max(0.1, Math.min(2, clampNumber(rawClip.audioFilter.chorusSpeed ?? 0.4, 0.4))),
                chorusInGain: Math.max(0, Math.min(1, clampNumber(rawClip.audioFilter.chorusInGain ?? 0.4, 0.4))),
                chorusOutGain: Math.max(0, Math.min(1, clampNumber(rawClip.audioFilter.chorusOutGain ?? 0.4, 0.4))),
                phaser: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.phaser ?? 0, 0))),
                phaserSpeed: Math.max(0.1, Math.min(2, clampNumber(rawClip.audioFilter.phaserSpeed ?? 0.5, 0.5))),
                phaserDelay: Math.max(0, Math.min(5, clampNumber(rawClip.audioFilter.phaserDelay ?? 3, 3))),
                phaserDecay: Math.max(0, Math.min(0.99, clampNumber(rawClip.audioFilter.phaserDecay ?? 0.4, 0.4))),
                phaserType: rawClip.audioFilter.phaserType === 1 ? 1 : 0,
                crystalizer: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.crystalizer ?? 0, 0))),
                deesser: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.deesser ?? 0, 0))),
                deesserFreq: Math.max(0.01, Math.min(0.95, clampNumber(rawClip.audioFilter.deesserFreq ?? 0.5, 0.5))),
                deesserMax: Math.max(0, Math.min(1, clampNumber(rawClip.audioFilter.deesserMax ?? 0.5, 0.5))),
                exciter: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.exciter ?? 0, 0))),
                exciterFreq: Math.max(2000, Math.min(12000, clampNumber(rawClip.audioFilter.exciterFreq ?? 7500, 7500))),
                exciterDrive: Math.max(0.1, Math.min(10, clampNumber(rawClip.audioFilter.exciterDrive ?? 8.5, 8.5))),
                subBoost: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.subBoost ?? 0, 0))),
                subBoostCutoff: Math.max(20, Math.min(200, clampNumber(rawClip.audioFilter.subBoostCutoff ?? 100, 100))),
              },
            }
          : {}),
        hasAudio: rawClip.hasAudio === true,
        ...(kind === 'text' ? { text: { ...defaultText(), ...(rawClip.text ?? {}) } } : {}),
        ...(rawClip.transition &&
        (rawClip.transition.kind === 'dissolve' ||
          rawClip.transition.kind === 'black' ||
          rawClip.transition.kind === 'white' ||
          rawClip.transition.kind === 'slideLeft' ||
          rawClip.transition.kind === 'slideRight' ||
          rawClip.transition.kind === 'slideUp' ||
          rawClip.transition.kind === 'slideDown' ||
          rawClip.transition.kind === 'wipeLeft' ||
          rawClip.transition.kind === 'wipeRight' ||
          rawClip.transition.kind === 'wipeUp' ||
          rawClip.transition.kind === 'wipeDown' ||
          rawClip.transition.kind === 'circleCrop' ||
          rawClip.transition.kind === 'circleOpen' ||
          rawClip.transition.kind === 'circleClose' ||
          rawClip.transition.kind === 'zoomIn' ||
          rawClip.transition.kind === 'pixelize' ||
          rawClip.transition.kind === 'blurTransition' ||
          rawClip.transition.kind === 'diagTL' ||
          rawClip.transition.kind === 'diagBR' ||
          rawClip.transition.kind === 'smoothLeft' ||
          rawClip.transition.kind === 'smoothRight' ||
          rawClip.transition.kind === 'smoothUp' ||
          rawClip.transition.kind === 'smoothDown' ||
          rawClip.transition.kind === 'rectCrop' ||
          rawClip.transition.kind === 'distance' ||
          rawClip.transition.kind === 'radial' ||
          rawClip.transition.kind === 'vertOpen' ||
          rawClip.transition.kind === 'vertClose' ||
          rawClip.transition.kind === 'horzOpen' ||
          rawClip.transition.kind === 'horzClose' ||
          rawClip.transition.kind === 'wipeTL' ||
          rawClip.transition.kind === 'wipeTR' ||
          rawClip.transition.kind === 'wipeBL' ||
          rawClip.transition.kind === 'wipeBR' ||
          rawClip.transition.kind === 'diagTR' ||
          rawClip.transition.kind === 'diagBL' ||
          rawClip.transition.kind === 'hlSlice' ||
          rawClip.transition.kind === 'hrSlice' ||
          rawClip.transition.kind === 'vuSlice' ||
          rawClip.transition.kind === 'vdSlice' ||
          rawClip.transition.kind === 'squeezeH' ||
          rawClip.transition.kind === 'squeezeV' ||
          rawClip.transition.kind === 'coverLeft' ||
          rawClip.transition.kind === 'coverRight' ||
          rawClip.transition.kind === 'coverUp' ||
          rawClip.transition.kind === 'coverDown' ||
          rawClip.transition.kind === 'revealLeft' ||
          rawClip.transition.kind === 'revealRight' ||
          rawClip.transition.kind === 'revealUp' ||
          rawClip.transition.kind === 'revealDown' ||
          rawClip.transition.kind === 'hlWind' ||
          rawClip.transition.kind === 'hrWind' ||
          rawClip.transition.kind === 'vuWind' ||
          rawClip.transition.kind === 'vdWind' ||
          rawClip.transition.kind === 'fadeGrays' ||
          rawClip.transition.kind === 'fadeFast' ||
          rawClip.transition.kind === 'fadeSlow')
          ? {
              transition: {
                kind: rawClip.transition.kind,
                duration: Math.max(0.2, Math.min(2, clampNumber(rawClip.transition.duration, 0.6))),
              },
            }
          : {}),
        ...(typeof rawClip.groupId === 'string' && rawClip.groupId
          ? { groupId: rawClip.groupId }
          : {}),
        ...(typeof rawClip.linkId === 'string' && rawClip.linkId
          ? { linkId: rawClip.linkId }
          : {}),
        ...(typeof rawClip.zIndex === 'number' && Number.isFinite(rawClip.zIndex)
          ? { zIndex: rawClip.zIndex }
          : {}),
        ...(rawClip.blend && rawClip.blend !== 'normal' ? { blend: rawClip.blend } : {}),
        ...(resolved ? {} : { missing: true }),
      });
    }

    let trackId =
      typeof rawTrack.id === 'string' && rawTrack.id ? rawTrack.id : `track_${Math.random().toString(36).slice(2, 10)}`;
    while (usedTrackIds.has(trackId)) {
      trackId = `track_${Math.random().toString(36).slice(2, 10)}`;
    }
    usedTrackIds.add(trackId);

    tracks.push({
      id: trackId,
      type,
      name: typeof rawTrack.name === 'string' && rawTrack.name ? rawTrack.name : TRACK_TYPE_LABEL[type],
      enabled: rawTrack.enabled !== false,
      muted: rawTrack.muted === true,
      locked: rawTrack.locked === true,
      volume: Math.max(0, Math.min(2, clampNumber(rawTrack.volume, 1))),
      pan: Math.max(-1, Math.min(1, clampNumber(rawTrack.pan, 0))),
      solo: rawTrack.solo === true,
      ducking: rawTrack.ducking === true,
      duckLevel: Math.max(0.05, Math.min(1, clampNumber(rawTrack.duckLevel, 0.35))),
      duckAttack: Math.max(0.02, Math.min(3, clampNumber(rawTrack.duckAttack, 0.15))),
      duckRelease: Math.max(0.02, Math.min(3, clampNumber(rawTrack.duckRelease, 0.35))),
      duckTriggers: Array.isArray(rawTrack.duckTriggers)
        ? rawTrack.duckTriggers.filter((id): id is string => typeof id === 'string')
        : [],
      clips,
    });
  }

  const markers = Array.isArray(payload.markers)
    ? payload.markers
        .filter((item) => item && Number.isFinite(Number(item.time)))
        .map((item, index) => ({
          id: typeof item.id === 'string' && item.id ? item.id : `marker_${index}`,
          time: Math.max(0, clampNumber(item.time, 0)),
          label: typeof item.label === 'string' && item.label ? item.label : `标记 ${index + 1}`,
          color: typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : '#E2791E',
        }))
    : [];

  const project: Project = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: typeof payload.name === 'string' && payload.name ? payload.name : '未命名工程',
    width: Math.max(1, clampNumber(payload.width, 1920)),
    height: Math.max(1, clampNumber(payload.height, 1080)),
    fps: Math.max(1, clampNumber(payload.fps, 30)),
    tracks,
    markers,
    createdAt: clampNumber(payload.createdAt, Date.now()),
    modified: false,
  };

  return { project, packMedia, missing };
}

function hashPath(path: string): string {
  let hash = 5381;
  const normalized = path.toLowerCase();
  for (let index = 0; index < normalized.length; index += 1) {
    hash = ((hash << 5) + hash + normalized.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

/**
 * 打开 `.okvideo`：只解析 project.json，需要素材时再解压到缓存。
 *
 * 原生环境交给 Rust 逐文件流式解压（内存恒定）；浏览器预览没有原生能力，
 * 退回 JSZip，但仍然一个一个写，不并发解压整包。
 */
export async function openProject(archivePath: string): Promise<LoadedProject> {
  const projectDir = dirName(archivePath);

  if (isNative()) {
    const result = await openProjectStream(archivePath);
    const mediaRoot = result.mediaRoot;
    const { project, missing } = await parseProject(result.json, {
      projectDir,
      mediaRoot,
      exists: pathExists,
    });
    return { project, filePath: archivePath, packMedia: mediaRoot !== null, missing };
  }

  const bytes = await readBinary(archivePath);
  const zip = await JSZip.loadAsync(bytes);
  const entry = zip.file(PROJECT_FILE_NAME);
  if (!entry) throw new Error('压缩包里没有 project.json，不是有效的 .okvideo 文件');
  const text = await entry.async('string');
  const peek = JSON.parse(text) as { packMedia?: boolean };
  const packMedia = peek.packMedia === true;

  let mediaRoot: string | null = null;
  if (packMedia) {
    const root = await cacheRoot();
    const target = joinPath(root, `p_${hashPath(archivePath)}`);
    mediaRoot = target;
    try {
      await remove(target, { recursive: true });
    } catch {
      // 首次打开时目录不存在
    }
    const mediaEntries = zip.folder(MEDIA_DIR);
    if (mediaEntries) {
      const files: JSZip.JSZipObject[] = [];
      mediaEntries.forEach((_relative, file) => {
        if (!file.dir) files.push(file);
      });
      await ensureDir(joinPath(target, MEDIA_DIR));
      // 串行解压：并发会把整包素材同时放进 JS 堆
      for (const file of files) {
        const data = await file.async('uint8array');
        const name = file.name.replace(`${MEDIA_DIR}/`, '');
        await writeBinary(joinPath(joinPath(target, MEDIA_DIR), name), data);
      }
    }
  }

  const { project, missing } = await parseProject(text, {
    projectDir,
    mediaRoot,
    exists: pathExists,
  });

  return { project, filePath: archivePath, packMedia, missing };
}

/** 浏览器兜底：整包体积超过这个值时直接拒绝，避免把页面拖死 */
const BROWSER_PACK_LIMIT = 512 * 1024 * 1024;

/**
 * 保存 `.okvideo`；packMedia=true 时把素材一并写进 media/。
 *
 * 原生环境走 Rust 流式写入：素材用 Stored（不压缩）逐文件复制，
 * 内存只占一个 1 MB 缓冲区，3 GB 素材也不会把渲染进程撑爆。
 */
export async function saveProject(
  archivePath: string,
  project: Project,
  packMedia: boolean,
  onProgress?: (message: string) => void,
  onFraction?: (fraction: number) => void,
): Promise<void> {
  const projectDir = dirName(archivePath);
  const { json, mediaEntries } = serializeProject(project, projectDir, packMedia);

  if (isNative()) {
    const total = mediaEntries.length;
    let lastMessage = '';
    const unsubscribe = await listenSaveProgress((progress) => {
      const fraction =
        progress.totalBytes > 0 ? Math.min(1, progress.doneBytes / progress.totalBytes) : 1;
      onFraction?.(fraction);
      const message = `正在打包素材 ${Math.min(progress.doneFiles + 1, total)}/${total} · ${progress.name}`;
      // 同一文件内的高频进度只在百分比变化时才刷新文案，避免提示条闪烁
      if (message !== lastMessage) {
        lastMessage = message;
        onProgress?.(message);
      }
    });
    try {
      onProgress?.(total ? `正在打包 ${total} 个素材…` : '正在写入工程文件…');
      await saveProjectStream(archivePath, json, mediaEntries);
      onFraction?.(1);
    } finally {
      unsubscribe();
    }
    return;
  }

  // 浏览器预览兜底：没有原生能力时用 JSZip，但素材一律 Stored，
  // 并且逐个体积检查——浏览器里本来就写不了几个 G。
  const zip = new JSZip();
  zip.file(PROJECT_FILE_NAME, json);
  if (packMedia && mediaEntries.length) {
    let totalBytes = 0;
    for (const entry of mediaEntries) {
      const data = await readBinary(entry.absPath);
      totalBytes += data.byteLength;
      if (totalBytes > BROWSER_PACK_LIMIT) {
        throw new Error('浏览器预览模式无法打包超过 512 MB 的素材，请使用桌面版');
      }
      onProgress?.(`正在打包素材：${baseName(entry.absPath)}`);
      zip.file(entry.innerPath, data, { compression: 'STORE' });
    }
  }
  onProgress?.('正在写入工程文件…');
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  await writeBinary(archivePath, bytes);
}

/** 素材库条目：纯色背景是内置资源，不走磁盘 */
export function createColorAsset(color: string, name: string): MediaAsset {
  return {
    id: `asset_color_${color.replace('#', '')}`,
    name,
    path: '',
    kind: 'color',
    color,
    duration: 0,
    width: 0,
    height: 0,
    hasAudio: false,
    thumb: null,
  };
}
