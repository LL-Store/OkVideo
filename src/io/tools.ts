/**
 * 工具链解析：始终使用安装包内置的 ffmpeg / ffprobe，不暴露自定义路径。
 *
 * 浏览器预览没有原生能力，为了导入素材时能退回浏览器元数据，这里给一个
 * `system` 占位；真正的桌面版缺少内置资源会直接报错，让用户重装而不是去配路径。
 */

import { bundledTools, isNative } from './native';
import type { BundledTools } from './native';

export type ToolSource = 'bundled' | 'system';

export interface Toolchain {
  ffmpeg: string;
  ffprobe: string;
  source: ToolSource;
}

let bundledPromise: Promise<BundledTools | null> | null = null;

/** 内置工具链查询结果在应用生命周期内不会变，缓存一次即可 */
export function bundledToolchain(): Promise<BundledTools | null> {
  if (!bundledPromise) bundledPromise = bundledTools();
  return bundledPromise;
}

export async function resolveToolchain(): Promise<Toolchain> {
  const bundled = await bundledToolchain();
  if (bundled) {
    return {
      ffmpeg: bundled.ffmpeg,
      ffprobe: bundled.ffprobe,
      source: 'bundled',
    };
  }

  if (isNative()) {
    throw new Error('安装包内置的 ffmpeg 组件缺失，请重新安装 OkVideo');
  }

  return { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', source: 'system' };
}
