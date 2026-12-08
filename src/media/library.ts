/**
 * 素材库：导入、探测、缩略图。
 *
 * 探测优先用 ffprobe（时长 / 分辨率 / 是否含音轨），没有 ffprobe 时
 * 退化成浏览器媒体元数据，保证没有装 ffmpeg 也能正常剪辑。
 */

import type { MediaAsset } from '@/types';
import { createId } from '@/constants';
import {
  baseName,
  isNative,
  mediaUrl,
  probeMedia,
} from '@/io/native';
import { resolveToolchain } from '@/io/tools';

const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wmv', 'flv'];
const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'wma'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'];

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  return index >= 0 ? name.slice(index + 1).toLowerCase() : '';
}

export function detectKind(name: string): MediaAsset['kind'] | null {
  const ext = extensionOf(name);
  if (VIDEO_EXT.includes(ext)) return 'video';
  if (AUDIO_EXT.includes(ext)) return 'audio';
  if (IMAGE_EXT.includes(ext)) return 'image';
  return null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片加载失败'));
    image.src = src;
  });
}

function loadMediaMetadata(
  src: string,
  kind: 'video' | 'audio',
): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve) => {
    const element =
      kind === 'video'
        ? document.createElement('video')
        : document.createElement('audio');
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      const video = element as HTMLVideoElement;
      resolve({
        duration: Number.isFinite(element.duration) ? element.duration : 0,
        width: video.videoWidth ?? 0,
        height: video.videoHeight ?? 0,
      });
    };
    element.preload = 'metadata';
    element.onloadedmetadata = finish;
    element.onerror = finish;
    element.src = src;
  });
}

/** 用 canvas 生成缩略图；视频取 10% 处的一帧 */
async function makeThumbnail(
  path: string,
  kind: MediaAsset['kind'],
  width: number,
  height: number,
): Promise<string | null> {
  const maxWidth = 192;
  const maxHeight = 108;

  if (kind === 'image') {
    try {
      const image = await loadImage(mediaUrl(path));
      const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.8);
    } catch {
      return null;
    }
  }

  if (kind !== 'video') return null;

  return new Promise((resolve) => {
    const video = document.createElement('video');
    const canvas = document.createElement('canvas');
    canvas.width = maxWidth;
    canvas.height = maxHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const scale = Math.min(
          canvas.width / (video.videoWidth || width || 1),
          canvas.height / (video.videoHeight || height || 1),
        );
        const drawWidth = (video.videoWidth || width) * scale;
        const drawHeight = (video.videoHeight || height) * scale;
        ctx.drawImage(video, (canvas.width - drawWidth) / 2, (canvas.height - drawHeight) / 2, drawWidth, drawHeight);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      } catch {
        resolve(null);
      }
      video.removeAttribute('src');
    };

    video.muted = true;
    video.preload = 'auto';
    video.src = mediaUrl(path);
    video.onloadedmetadata = () => {
      video.currentTime = Math.min(Math.max(0.1, video.duration * 0.1), Math.max(0.1, video.duration - 0.1));
    };
    video.onseeked = finish;
    video.onerror = () => {
      done = true;
      resolve(null);
    };
    window.setTimeout(() => {
      if (!done) finish();
    }, 4000);
  });
}

interface ProbeResult {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

async function probe(path: string, kind: MediaAsset['kind'], ffprobePath: string): Promise<ProbeResult> {
  if (isNative() && kind !== 'image') {
    const program = ffprobePath || 'ffprobe';
    try {
      const result = await probeMedia(program, path);
      if (result.duration > 0 || result.hasVideo || result.hasAudio) {
        return {
          duration: result.duration,
          width: result.width,
          height: result.height,
          hasAudio: kind === 'audio' ? true : result.hasAudio,
        };
      }
    } catch {
      // ffprobe 不可用时退回浏览器元数据
    }
    const meta = await loadMediaMetadata(mediaUrl(path), kind === 'audio' ? 'audio' : 'video');
    return {
      duration: meta.duration,
      width: meta.width,
      height: meta.height,
      hasAudio: kind === 'audio' ? true : true,
    };
  }

  if (kind === 'image') {
    try {
      const image = await loadImage(mediaUrl(path));
      return { duration: 0, width: image.width, height: image.height, hasAudio: false };
    } catch {
      return { duration: 0, width: 0, height: 0, hasAudio: false };
    }
  }

  const meta = await loadMediaMetadata(mediaUrl(path), kind === 'audio' ? 'audio' : 'video');
  return {
    duration: meta.duration,
    width: meta.width,
    height: meta.height,
    hasAudio: true,
  };
}

/** 导入一批本地素材；返回成功的条目与失败的路径 */
export async function importMediaFiles(
  paths: string[],
  kindOverride?: MediaAsset['kind'],
): Promise<{ assets: MediaAsset[]; failures: string[] }> {
  const assets: MediaAsset[] = [];
  const failures: string[] = [];
  const tool = await resolveToolchain();
  const ffprobePath = tool.ffprobe;

  for (const path of paths) {
    const kind = kindOverride ?? detectKind(path);
    if (!kind) {
      failures.push(`${baseName(path)}：不支持的格式`);
      continue;
    }
    try {
      const info = await probe(path, kind, ffprobePath);
      const thumb = await makeThumbnail(path, kind, info.width, info.height);
      assets.push({
        id: createId('asset'),
        name: baseName(path),
        path,
        kind,
        duration: info.duration,
        width: info.width,
        height: info.height,
        hasAudio: info.hasAudio,
        thumb,
      });
    } catch (error) {
      failures.push(`${baseName(path)}：${(error as Error).message}`);
    }
  }

  return { assets, failures };
}

/** 浏览器里跑 dev 时用 <input type=file> 导入，方便只调界面 */
export async function importBrowserFiles(
  files: File[],
  kindOverride?: MediaAsset['kind'],
): Promise<MediaAsset[]> {
  const assets: MediaAsset[] = [];
  for (const file of files) {
    const kind = kindOverride ?? detectKind(file.name);
    if (!kind) continue;
    const path = URL.createObjectURL(file);
    const info = await probe(path, kind, '');
    assets.push({
      id: createId('asset'),
      name: file.name,
      path,
      kind,
      duration: info.duration,
      width: info.width,
      height: info.height,
      hasAudio: info.hasAudio,
      thumb: await makeThumbnail(path, kind, info.width, info.height),
    });
  }
  return assets;
}
