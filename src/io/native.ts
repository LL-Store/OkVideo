/**
 * Tauri 原生能力适配层：对话框、路径读写、素材访问 URL、ffmpeg 调用。
 *
 * 只在 `__TAURI_INTERNALS__` 存在时走原生分支；浏览器里跑 `npm run dev`
 * 时退化为浏览器能力，方便只调界面。
 */

import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open, save } from '@tauri-apps/plugin-dialog';
import { exists, mkdir, readFile, writeFile } from '@tauri-apps/plugin-fs';

export function isNative(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function dirName(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return index >= 0 ? path.slice(0, index) : '';
}

export function joinPath(dir: string, name: string): string {
  if (!dir) return name;
  const separator = dir.includes('\\') ? '\\' : '/';
  return dir.endsWith(separator) ? `${dir}${name}` : `${dir}${separator}${name}`;
}

export function stripExtension(name: string): string {
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(0, index) : name;
}

export function isAbsolutePath(path: string): boolean {
  return /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(path);
}

/** 把绝对路径转成相对 baseDir 的路径；跨盘符或越界时返回 null */
export function relativePath(fromDir: string, target: string): string | null {
  const normalize = (value: string) =>
    value.replace(/\\/g, '/').replace(/\/+$/, '').split('/').filter((part, index) => {
      if (!part) return false;
      return !(index === 0 && /^[a-zA-Z]:$/.test(part) === false && false);
    });

  const from = normalize(fromDir);
  const to = normalize(target);
  if (from.length === 0 || to.length === 0) return null;

  const caseInsensitive = /^[a-zA-Z]:$/.test(from[0]) || from[0].startsWith('\\\\');
  const same = (a: string, b: string) =>
    caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;

  if (!same(from[0], to[0])) return null;

  let common = 0;
  while (common < from.length && common < to.length && same(from[common], to[common])) {
    common += 1;
  }

  const up = from.slice(common).map(() => '..');
  const down = to.slice(common);
  const pieces = [...up, ...down];
  return pieces.length ? pieces.join('/') : './';
}

/** 素材访问 URL：原生用 asset 协议，浏览器里直接用原地址 */
export function mediaUrl(path: string): string {
  if (!path) return '';
  if (/^(blob:|data:|https?:|asset:)/.test(path)) return path;
  if (isNative()) return convertFileSrc(path);
  return path;
}

export async function readBinary(path: string): Promise<Uint8Array> {
  return readFile(path);
}

export async function writeBinary(path: string, data: Uint8Array): Promise<void> {
  await writeFile(path, data);
}

export async function readText(path: string): Promise<string> {
  const bytes = await readFile(path);
  return new TextDecoder('utf-8').decode(bytes);
}

export async function writeText(path: string, text: string): Promise<void> {
  await writeFile(path, new TextEncoder().encode(text));
}

/** 选择字幕文件（SRT） */
export async function pickSubtitlePath(): Promise<string | null> {
  const result = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'SRT 字幕', extensions: ['srt'] }],
  });
  return typeof result === 'string' ? result : null;
}

export async function pathExists(path: string): Promise<boolean> {
  try {
    return await exists(path);
  } catch {
    return false;
  }
}

/** 确保目录存在（用于缓存 / 导出临时目录） */
export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

/** 打包工程的素材缓存根目录（绝对路径，由后端创建） */
export async function cacheRoot(): Promise<string> {
  return invoke<string>('cache_root');
}

/** 导出临时文件目录（绝对路径，由后端创建） */
export async function tempRoot(): Promise<string> {
  return invoke<string>('temp_root');
}

/** 清空素材缓存 */
export async function clearMediaCache(): Promise<void> {
  await invoke('clear_cache');
}

export async function pickOpenProjectPath(): Promise<string | null> {
  const result = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'OkVideo 工程', extensions: ['okvideo'] }],
  });
  return typeof result === 'string' ? result : null;
}

export async function pickSavePath(
  suggestedName: string,
  filters: { name: string; extensions: string[] }[],
): Promise<string | null> {
  const result = await save({ defaultPath: suggestedName, filters });
  return typeof result === 'string' ? result : null;
}

export async function pickDirectoryPath(): Promise<string | null> {
  try {
    const result = await open({ directory: true, multiple: false });
    return typeof result === 'string' ? result : null;
  } catch {
    return null;
  }
}

export async function pickMediaPaths(): Promise<string[]> {
  const result = await open({
    multiple: true,
    directory: false,
    filters: [
      {
        name: '媒体文件',
        extensions: [
          'mp4',
          'mov',
          'm4v',
          'mkv',
          'webm',
          'avi',
          'mp3',
          'wav',
          'm4a',
          'aac',
          'flac',
          'ogg',
          'png',
          'jpg',
          'jpeg',
          'webp',
          'bmp',
          'gif',
        ],
      },
    ],
  });
  if (Array.isArray(result)) return result;
  return typeof result === 'string' ? [result] : [];
}

/** 选择单个媒体文件（用于重新链接缺失素材） */
export async function pickMediaPath(): Promise<string | null> {
  const result = await open({
    multiple: false,
    directory: false,
    filters: [
      {
        name: '媒体文件',
        extensions: [
          'mp4',
          'mov',
          'm4v',
          'mkv',
          'webm',
          'avi',
          'mp3',
          'wav',
          'm4a',
          'aac',
          'flac',
          'ogg',
          'png',
          'jpg',
          'jpeg',
          'webp',
          'bmp',
          'gif',
        ],
      },
    ],
  });
  return typeof result === 'string' ? result : null;
}

/** 选择 3D LUT 文件（.cube） */
export async function pickLutPath(): Promise<string | null> {
  try {
    const result = await open({
      multiple: false,
      directory: false,
      filters: [{ name: '3D LUT', extensions: ['cube', '3dl'] }],
    });
    return typeof result === 'string' ? result : null;
  } catch {
    return null;
  }
}

/** 订阅原生拖放：返回取消订阅函数 */
export async function onNativeDrop(handler: (paths: string[]) => void): Promise<() => void> {
  if (!isNative()) return () => {};
  return getCurrentWebview().onDragDropEvent((event) => {
    if (event.payload.type !== 'drop') return;
    const paths = event.payload.paths;
    if (paths.length) handler(paths);
  });
}

/** 订阅「双击 .okvideo」事件（第二个实例把路径转发过来时触发） */
export async function onNativeOpenProject(handler: (path: string) => void): Promise<() => void> {
  if (!isNative()) return () => {};
  return listen<string>('okvideo://open-project', (event) => {
    if (event.payload) handler(event.payload);
  });
}

/** 启动参数里的工程路径（双击打开的第一个实例） */
export async function takeStartupFile(): Promise<string | null> {
  if (!isNative()) return null;
  try {
    const path = await invoke<string | null>('take_startup_file');
    return path ?? null;
  } catch {
    return null;
  }
}

export interface FfmpegProgress {
  seconds: number | null;
  line: string;
}

export async function listenFfmpegProgress(
  handler: (progress: FfmpegProgress) => void,
): Promise<() => void> {
  if (!isNative()) return () => {};
  return listen<FfmpegProgress>('okvideo://ffmpeg-progress', (event) => {
    if (event.payload) handler(event.payload);
  });
}

export async function ffmpegVersion(program: string): Promise<string> {
  return invoke<string>('ffmpeg_version', { program });
}

export interface BundledTools {
  ffmpeg: string;
  ffprobe: string;
}

/** 安装包内置的 ffmpeg / ffprobe；浏览器预览或未内置时返回 null */
export async function bundledTools(): Promise<BundledTools | null> {
  if (!isNative()) return null;
  try {
    return await invoke<BundledTools | null>('bundled_tools');
  } catch {
    return null;
  }
}

export interface MediaProbe {
  duration: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

export async function probeMedia(program: string, path: string): Promise<MediaProbe> {
  return invoke<MediaProbe>('probe_media', { program, path });
}

export interface RunFfmpegResult {
  code: number;
  log: string;
}

export async function runFfmpeg(program: string, args: string[]): Promise<RunFfmpegResult> {
  return invoke<RunFfmpegResult>('run_ffmpeg', { program, args });
}

export async function cancelFfmpeg(): Promise<boolean> {
  try {
    return await invoke<boolean>('cancel_ffmpeg');
  } catch {
    return false;
  }
}

/** 由 ffmpeg 路径推导 ffprobe 路径 */
export function deriveFfprobePath(ffmpegPath: string): string {
  const name = baseName(ffmpegPath);
  if (!name) return 'ffprobe';
  const probeName = name.toLowerCase().startsWith('ffmpeg')
    ? name.replace(/ffmpeg/i, 'ffprobe')
    : 'ffprobe';
  const dir = dirName(ffmpegPath);
  return dir ? joinPath(dir, probeName) : probeName;
}

/** 在系统默认浏览器打开 OkVideo 项目主页；浏览器预览模式走新标签页。 */
export async function openProjectPage(): Promise<void> {
  const url = 'https://github.com/LL-Store/OkVideo';
  if (!isNative()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  await invoke('open_project_url', { url });
}
