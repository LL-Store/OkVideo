/**
 * 音频波形：缓存归一化的峰值数组。
 *
 * 桌面版交给 Rust 用内置 ffmpeg 流式解码（内存恒定，几小时的素材也没问题）；
 * 只有在浏览器预览这种没有原生能力的场景下，才退回 WebAudio 整包解码——
 * 那条路径会把整个文件和一份完整 PCM 缓冲塞进内存，只适合短视频。
 */

import { isNative, mediaUrl } from '@/io/native';
import { waveformPeaks } from '@/io/native';
import { normalizePeaks } from './waveformPeaks';

const cache = new Map<string, Promise<number[] | null>>();
const BUCKETS = 1200;
/** 浏览器兜底路径的体积上限：超过这个值不画波形，避免把页面拖死 */
const BROWSER_DECODE_LIMIT = 128 * 1024 * 1024;

async function decodePeaksInBrowser(path: string): Promise<number[] | null> {
  try {
    const response = await fetch(mediaUrl(path));
    if (!response.ok) return null;
    const data = await response.arrayBuffer();
    if (data.byteLength > BROWSER_DECODE_LIMIT) return null;
    const context = new AudioContext();
    try {
      const buffer = await context.decodeAudioData(data.slice(0));
      const channels = Math.min(2, buffer.numberOfChannels);
      const length = buffer.length;
      const peaks = new Array<number>(BUCKETS).fill(0);
      for (let channel = 0; channel < channels; channel += 1) {
        const samples = buffer.getChannelData(channel);
        for (let bucket = 0; bucket < BUCKETS; bucket += 1) {
          const from = Math.floor((bucket / BUCKETS) * length);
          const to = Math.min(length, Math.floor(((bucket + 1) / BUCKETS) * length));
          let max = 0;
          for (let index = from; index < to; index += 1) {
            const value = Math.abs(samples[index]);
            if (value > max) max = value;
          }
          if (max > peaks[bucket]) peaks[bucket] = max;
        }
      }
      return normalizePeaks(peaks);
    } finally {
      void context.close();
    }
  } catch {
    // 浏览器无法解码视频容器里的音轨，或 asset 协议拒绝 fetch：静默降级为无波形
    return null;
  }
}

/**
 * @param path 素材绝对路径
 * @param duration 素材时长（秒）；原生路径用它把采样落到固定数量的桶里
 */
export function loadWaveform(path: string, duration: number): Promise<number[] | null> {
  if (!path) return Promise.resolve(null);
  const cached = cache.get(path);
  if (cached) return cached;
  const promise = isNative()
    ? waveformPeaks(path, duration, BUCKETS).then((peaks) => peaks ?? decodePeaksInBrowser(path))
    : decodePeaksInBrowser(path);
  cache.set(path, promise);
  return promise;
}