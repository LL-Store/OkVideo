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
  SerializeResult,
  Track,
  TrackType,
} from '@/types';
import { PROJECT_FORMAT, PROJECT_VERSION } from '@/types';
import { TRACK_TYPE_LABEL, defaultAudioFilter, defaultFilter, defaultText, defaultTransform } from '@/constants';
import { clipDuration } from '@/timeline/ops';
import { cacheRoot, ensureDir, joinPath, pathExists, readBinary, writeBinary } from './native';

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
    gamma: Math.max(0.2, Math.min(3, clampNumber(raw?.gamma, 1))),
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

  return { json: JSON.stringify(payload, null, 2), mediaFiles };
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
        rawClip.kind === 'color'
          ? rawClip.kind
          : 'video';

      let source = '';
      let resolved = true;
      if (kind !== 'text' && kind !== 'color') {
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
                echo: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.echo, 0))),
                compressor: Math.max(0, Math.min(100, clampNumber(rawClip.audioFilter.compressor, 0))),
                eqLow: Math.max(-12, Math.min(12, clampNumber(rawClip.audioFilter.eqLow, 0))),
                eqMid: Math.max(-12, Math.min(12, clampNumber(rawClip.audioFilter.eqMid, 0))),
                eqHigh: Math.max(-12, Math.min(12, clampNumber(rawClip.audioFilter.eqHigh, 0))),
                normalize: rawClip.audioFilter.normalize === true,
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
          rawClip.transition.kind === 'slideDown')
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

/** 打开 `.okvideo`：只解析 project.json，需要素材时再解压到缓存 */
export async function openProject(archivePath: string): Promise<LoadedProject> {
  const bytes = await readBinary(archivePath);
  const zip = await JSZip.loadAsync(bytes);

  const entry = zip.file(PROJECT_FILE_NAME);
  if (!entry) throw new Error('压缩包里没有 project.json，不是有效的 .okvideo 文件');
  const text = await entry.async('string');
  const projectDir = archivePath.slice(0, Math.max(archivePath.lastIndexOf('/'), archivePath.lastIndexOf('\\')));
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
      // writeFile 不会自动建目录，先把 media/ 建好
      await ensureDir(joinPath(target, MEDIA_DIR));
      await Promise.all(
        files.map(async (file) => {
          const data = await file.async('uint8array');
          const name = file.name.replace(`${MEDIA_DIR}/`, '');
          // 与 project.json 里的内部路径保持一致：缓存目录下同样保留 media/ 前缀
          await writeBinary(joinPath(joinPath(target, MEDIA_DIR), name), data);
        }),
      );
    }
  }

  const { project, missing } = await parseProject(text, {
    projectDir,
    mediaRoot,
    exists: pathExists,
  });

  return { project, filePath: archivePath, packMedia, missing };
}

/** 保存 `.okvideo`；packMedia=true 时把素材一并写进 media/ */
export async function saveProject(
  archivePath: string,
  project: Project,
  packMedia: boolean,
  onProgress?: (message: string) => void,
): Promise<void> {
  const projectDir = archivePath.slice(0, Math.max(archivePath.lastIndexOf('/'), archivePath.lastIndexOf('\\')));
  const { json, mediaFiles } = serializeProject(project, projectDir, packMedia);

  const zip = new JSZip();
  zip.file(PROJECT_FILE_NAME, json);

  if (packMedia && mediaFiles.length) {
    for (const file of mediaFiles) {
      const fileName = file.split(/[\\/]/).pop() ?? 'media';
      onProgress?.(`正在打包素材：${fileName}`);
      try {
        const data = await readBinary(file);
        // 内部路径必须和 project.json 里写的一致（重名已加后缀）
        const inner = findInnerPath(json, file) ?? `${MEDIA_DIR}/${fileName}`;
        zip.file(inner, data);
      } catch {
        // 素材读不到就跳过，工程仍可保存（打开时按缺失处理）
      }
    }
  }

  onProgress?.('正在写入工程文件…');
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  await writeBinary(archivePath, bytes);
}

/** 从已序列化的 json 里查回某个素材的内部路径 */
function findInnerPath(json: string, absolutePath: string): string | null {
  try {
    const payload = JSON.parse(json) as SerializedProject;
    for (const track of payload.tracks) {
      for (const clip of track.clips) {
        if (clip.absPath === absolutePath) return clip.path;
        if (clip.path === absolutePath) return clip.path;
      }
    }
  } catch {
    return null;
  }
  return null;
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
