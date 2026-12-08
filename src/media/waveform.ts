/** 音频波形：用 WebAudio 解码素材，缓存归一化的峰值数组。 */

import { mediaUrl } from '@/io/native';

const cache = new Map<string, Promise<number[] | null>>();
const BUCKETS = 1200;

async function decodePeaks(path: string): Promise<number[] | null> {
  try {
    const response = await fetch(mediaUrl(path));
    if (!response.ok) return null;
    const data = await response.arrayBuffer();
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
      const overall = peaks.reduce((max, value) => Math.max(max, value), 0) || 1;
      return peaks.map((value) => value / overall);
    } finally {
      void context.close();
    }
  } catch {
    // 浏览器无法解码视频容器里的音轨，或 asset 协议拒绝 fetch：静默降级为无波形
    return null;
  }
}

export function loadWaveform(path: string): Promise<number[] | null> {
  if (!path) return Promise.resolve(null);
  const cached = cache.get(path);
  if (cached) return cached;
  const promise = decodePeaks(path);
  cache.set(path, promise);
  return promise;
}
