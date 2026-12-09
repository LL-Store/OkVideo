/**
 * 代理剪辑纯函数层：代理文件路径派生、低清转码参数、原片回链映射。
 *
 * 不依赖 Tauri / 原生层，便于参数自测；代理的实际生成（ffmpeg 调用）与工程回链
 * 由上层编排对接。代理用于预览期减轻解码负担，最终导出按映射回链原片。
 */

import type { MediaKind } from '../types';

export interface ProxyPreset {
  id: string;
  label: string;
  /** 代理画面长边目标像素 */
  longEdge: number;
  crf: number;
  audioBitrate: number;
}

export const PROXY_PRESETS: ProxyPreset[] = [
  { id: 'sd', label: '标清代理 · 640p', longEdge: 640, crf: 28, audioBitrate: 64 },
  { id: 'low', label: '低清代理 · 480p', longEdge: 480, crf: 30, audioBitrate: 56 },
];

export interface ProxyProbe {
  hasVideo: boolean;
  hasAudio: boolean;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function stripExtension(name: string): string {
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(0, index) : name;
}

/** FNV-1a 32bit，取前 6 位 hex，用于同目录重名素材的代理文件去重 */
function shortHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

/** 由原素材路径派生代理文件名（固定 mp4） */
export function proxyFileName(source: string): string {
  const stem = stripExtension(baseName(source)) || 'clip';
  return `${stem}_p${shortHash(source)}_proxy.mp4`;
}

/** 代理文件在指定代理目录下的完整路径 */
export function proxyPathFor(source: string, proxyDir: string): string {
  const separator = proxyDir.includes('\\') ? '\\' : '/';
  const dir = proxyDir.endsWith(separator) ? proxyDir : `${proxyDir}${separator}`;
  return dir + proxyFileName(source);
}

/**
 * 构造代理转码的 ffmpeg 参数；纯音频 / 无视频流返回 null（无需生成视频代理）。
 * 低清 H.264：长边限定档位，veryfast 预设，偏高 crf，音频降码率。
 */
export function buildProxyArgs(
  input: string,
  output: string,
  probe: ProxyProbe,
  preset: ProxyPreset,
): string[] | null {
  if (!probe.hasVideo) return null;

  const scale = `scale='if(gt(iw,ih),${preset.longEdge},-2):if(gt(iw,ih),-2,${preset.longEdge})'`;
  const args: string[] = [
    '-y',
    '-i',
    input,
    '-vf',
    scale,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    String(preset.crf),
    '-pix_fmt',
    'yuv420p',
  ];

  if (probe.hasAudio) {
    args.push('-c:a', 'aac', '-b:a', `${preset.audioBitrate}k`);
  } else {
    args.push('-an');
  }

  args.push('-movflags', '+faststart', output);
  return args;
}

/** 代理路径 → 原片绝对路径 的回链映射表 */
export type ProxyMap = Record<string, string>;

export function buildProxyMap(entries: Array<{ proxy: string; source: string }>): ProxyMap {
  const map: ProxyMap = {};
  for (const entry of entries) {
    map[entry.proxy] = entry.source;
  }
  return map;
}

/** 导出回链：片段 source 命中代理映射则替换为原片，否则原样返回 */
export function resolveProxySource(source: string, map: ProxyMap): string {
  return map[source] ?? source;
}

/** 预览挂代理：按原片路径反查对应代理文件；未命中返回 null。 */
export function findProxyForSource(source: string, map: ProxyMap): string | null {
  if (!source) return null;
  for (const [proxy, original] of Object.entries(map)) {
    if (original === source) return proxy;
  }
  return null;
}

/**
 * 导出回链兜底：收集一批输入路径，凡命中代理映射的替换为原片；
 * 返回 `代理路径 → 原片路径` 覆盖表，未命中的路径不出现在表中。
 */
export function buildProxyResolves(sources: string[], map: ProxyMap): Record<string, string> {
  const overrides: Record<string, string> = {};
  for (const source of sources) {
    if (!source) continue;
    const original = resolveProxySource(source, map);
    if (original !== source) overrides[source] = original;
  }
  return overrides;
}

/** 单条代理生成任务规划结果 */
export interface ProxyJob {
  /** 原素材路径 */
  source: string;
  /** 代理文件目标路径 */
  proxyPath: string;
  /** ffmpeg 参数；跳过素材为 null */
  args: string[] | null;
  /** 是否跳过生成 */
  skipped: boolean;
  /** 跳过原因（未跳过为空串） */
  reason: string;
}

/**
 * 为一批素材规划代理生成任务：视频素材产出转码参数，音频 / 图片 / 纯色跳过。
 * 纯规划不执行 ffmpeg；实际落盘与工程回链由上层编排对接。
 */
export function planProxyJobs(
  assets: Array<{ path: string; kind: MediaKind; hasAudio: boolean }>,
  proxyDir: string,
  preset: ProxyPreset,
): ProxyJob[] {
  return assets.map((asset) => {
    const proxyPath = proxyPathFor(asset.path, proxyDir);
    if (asset.kind !== 'video') {
      return { source: asset.path, proxyPath, args: null, skipped: true, reason: '非视频素材' };
    }
    const args = buildProxyArgs(
      asset.path,
      proxyPath,
      { hasVideo: true, hasAudio: asset.hasAudio },
      preset,
    );
    if (!args) {
      return { source: asset.path, proxyPath, args: null, skipped: true, reason: '无视频流' };
    }
    return { source: asset.path, proxyPath, args, skipped: false, reason: '' };
  });
}
