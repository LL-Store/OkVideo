/**
 * Tauri 原生能力适配层：对话框、路径读写、素材访问 URL、ffmpeg 调用。
 *
 * 只在 `__TAURI_INTERNALS__` 存在时走原生分支；浏览器里跑 `npm run dev`
 * 时退化为浏览器能力，方便只调界面。
 */

import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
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
  const [path] = await pick({
    kind: 'open',
    title: '选择字幕文件',
    filters: [{ name: 'SRT 字幕', extensions: ['srt'] }],
  });
  return path ?? null;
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

/* ------------------------------------------------------------------ *
 * 工程文件流式读写
 *
 * 素材几个 G 时，整包进 JS 堆会直接把 WebView 渲染进程 OOM 掉
 * （表现是保存/打开时界面卡死）。这两个命令把二进制搬运放到 Rust 侧，
 * 前端只传 project.json 和素材路径清单。
 * ------------------------------------------------------------------ */

export interface SaveMediaEntry {
  /** 素材绝对路径 */
  absPath: string;
  /** zip 内部路径，形如 media/xxx.mp4 */
  innerPath: string;
}

export interface SaveProgressPayload {
  doneBytes: number;
  totalBytes: number;
  doneFiles: number;
  totalFiles: number;
  name: string;
}

/** 订阅「正在打包素材」的原生进度；返回取消订阅函数 */
export async function listenSaveProgress(
  handler: (progress: SaveProgressPayload) => void,
): Promise<() => void> {
  if (!isNative()) return () => {};
  return listen<SaveProgressPayload>('okvideo://save-progress', (event) => {
    if (event.payload) handler(event.payload);
  });
}

/** 流式保存工程：返回落盘后的字节数 */
export async function saveProjectStream(
  output: string,
  projectJson: string,
  media: SaveMediaEntry[],
): Promise<number> {
  // 整体作为一个参数传，字段名与 Rust 侧的 SaveRequest 一一对应
  return invoke<number>('save_project_stream', {
    request: { output, projectJson, media },
  });
}

export interface OpenArchiveResult {
  json: string;
  mediaRoot: string | null;
  mediaCount: number;
}

/** 流式打开工程：素材逐个解压到缓存目录，返回 project.json 原文 */
export async function openProjectStream(archive: string): Promise<OpenArchiveResult> {
  return invoke<OpenArchiveResult>('open_project_stream', { archive });
}

/** 删除文件或目录（导出临时文件、分段临时目录）；不存在时不报错 */
export async function removePath(path: string): Promise<void> {
  if (!isNative()) return;
  await invoke('remove_path', { path });
}

/** 导出临时文件目录（绝对路径，由后端创建） */
export async function tempRoot(): Promise<string> {
  return invoke<string>('temp_root');
}

/** 清空素材缓存 */
export async function clearMediaCache(): Promise<void> {
  await invoke('clear_cache');
}

export interface PickFilter {
  name: string;
  extensions: string[];
}

interface PickRequest {
  /** save 保存文件 / open 打开文件 / dir 选择文件夹 */
  kind: 'save' | 'open' | 'dir';
  title?: string;
  fileName?: string;
  directory?: string;
  filters?: PickFilter[];
  multiple?: boolean;
}

/**
 * 系统文件对话框。
 *
 * 走 `pick_path`：对话框在后端拉起的子进程里显示，shell 扩展（缩略图、属性处理程序、
 * 便携设备等）崩溃时只会终止那个子进程，编辑器本身不受影响，这里收到错误后提示用户
 * 手动填写路径即可。用户取消时返回空数组。
 */
async function pick(request: PickRequest): Promise<string[]> {
  if (!isNative()) return [];
  try {
    return await invoke<string[]>('pick_path', { request });
  } catch (error) {
    const detail = typeof error === 'string' ? error : String(error);
    const { useAppStore } = await import('@/store');
    useAppStore.getState().setNotice(`${detail}，可以直接在输入框里填写路径`);
    return [];
  }
}

export async function pickOpenProjectPath(): Promise<string | null> {
  const [path] = await pick({
    kind: 'open',
    title: '打开工程',
    filters: [{ name: 'OkVideo 工程', extensions: ['okvideo'] }],
  });
  return path ?? null;
}

export async function pickSavePath(
  suggestedName: string,
  filters: PickFilter[],
  title = '选择保存位置',
): Promise<string | null> {
  const [path] = await pick({ kind: 'save', title, fileName: suggestedName, filters });
  return path ?? null;
}

export async function pickDirectoryPath(title = '选择文件夹'): Promise<string | null> {
  const [path] = await pick({ kind: 'dir', title });
  return path ?? null;
}

export async function pickMediaPaths(): Promise<string[]> {
  return pick({
    kind: 'open',
    title: '导入素材',
    multiple: true,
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
}

/** 选择多个视频文件（用于合并多文件业务场景） */
export async function pickVideoPaths(): Promise<string[]> {
  return pick({
    kind: 'open',
    title: '选择要合并的视频',
    multiple: true,
    filters: [
      {
        name: '视频文件',
        extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wmv', 'flv', 'ts'],
      },
    ],
  });
}

/** 选择单个媒体文件（用于重新链接缺失素材） */
export async function pickMediaPath(): Promise<string | null> {
  const [path] = await pick({
    kind: 'open',
    title: '选择素材',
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
  return path ?? null;
}

/** 导出的默认落地路径（系统「视频」目录下的同名文件） */
export async function defaultExportPath(fileName: string): Promise<string | null> {
  if (!isNative()) return null;
  try {
    return await invoke<string | null>('default_export_path', { fileName });
  } catch {
    return null;
  }
}

/** 选择 3D LUT 文件（.cube） */
export async function pickLutPath(): Promise<string | null> {
  const [path] = await pick({
    kind: 'open',
    title: '选择 3D LUT',
    filters: [{ name: '3D LUT', extensions: ['cube', '3dl'] }],
  });
  return path ?? null;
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

/**
 * 波形峰值：交给 Rust 用内置 ffmpeg 流式算，内存恒定。
 * 浏览器预览没有原生能力时返回 null（前端会退回 WebAudio，仅适合短视频）。
 */
export async function waveformPeaks(
  path: string,
  duration: number,
  buckets = 1200,
): Promise<number[] | null> {
  if (!isNative()) return null;
  try {
    const peaks = await invoke<number[]>('waveform_peaks', { path, duration, buckets });
    return Array.isArray(peaks) && peaks.length ? peaks : null;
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

/** 打开系统隐私与安全性设置中对应权限面板（仅桌面版 macOS 生效） */
export type PrivacyKind = 'camera' | 'microphone' | 'screen';

export async function openPrivacySettings(kind: PrivacyKind): Promise<void> {
  if (!isNative()) return;
  await invoke('open_privacy_settings', { kind });
}
