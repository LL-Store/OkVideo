/**
 * 视频音轨分离：导入含音频的视频后，把声音抽成独立的音频素材。
 *
 * 视频本身会标记为「无音轨」，之后拖到视频轨上不会重复出声；
 * 音频素材放进素材库，由用户决定放到音频轨。
 */

import type { MediaAsset } from '@/types';
import { importMediaFiles } from './library';
import { resolveToolchain } from '@/io/tools';
import {
  ensureDir,
  isNative,
  joinPath,
  runFfmpeg,
  stripExtension,
  tempRoot,
} from '@/io/native';

export interface SplitAudioResult {
  audioAssets: MediaAsset[];
  failures: string[];
}

export interface SplitOneResult {
  audioAsset: MediaAsset | null;
  failure: string | null;
}

/** 把单个视频的音轨抽成独立 m4a 素材（供导入询问与素材右键菜单共用） */
export async function splitAudioFromAsset(video: MediaAsset): Promise<SplitOneResult> {
  if (!isNative()) {
    return { audioAsset: null, failure: '浏览器预览模式不支持分离音频，请使用桌面版' };
  }
  const tool = await resolveToolchain();
  const temp = await tempRoot();
  await ensureDir(temp);
  const output = joinPath(
    temp,
    `audio-${Date.now()}-${stripExtension(video.name).replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.m4a`,
  );

  try {
    const result = await runFfmpeg(tool.ffmpeg, [
      '-y',
      '-i',
      video.path,
      '-vn',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      output,
    ]);
    if (result.code !== 0) {
      return {
        audioAsset: null,
        failure: `${video.name}：${result.log.split('\n').slice(-1)[0] || '抽取音轨失败'}`,
      };
    }
    const { assets, failures } = await importMediaFiles([output]);
    if (!assets.length) {
      return { audioAsset: null, failure: `${video.name}：${failures[0] ?? '音频文件读取失败'}` };
    }
    return {
      audioAsset: {
        ...assets[0],
        name: `${stripExtension(video.name)}.m4a`,
        hasAudio: true,
      },
      failure: null,
    };
  } catch (error) {
    return { audioAsset: null, failure: `${video.name}：${(error as Error).message}` };
  }
}

/** 逐个视频抽取音轨（AAC / m4a），返回可加入素材库的音频条目 */
export async function extractAudioFromVideos(
  videos: MediaAsset[],
  onProgress?: (done: number, total: number, name: string) => void,
): Promise<SplitAudioResult> {
  const audioAssets: MediaAsset[] = [];
  const failures: string[] = [];

  for (let index = 0; index < videos.length; index += 1) {
    const video = videos[index];
    onProgress?.(index, videos.length, video.name);
    const { audioAsset, failure } = await splitAudioFromAsset(video);
    if (audioAsset) audioAssets.push(audioAsset);
    if (failure) failures.push(failure);
  }

  onProgress?.(videos.length, videos.length, '');
  return { audioAssets, failures };
}
