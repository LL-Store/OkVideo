/** 导出编排：字幕转 PNG → 生成 ffmpeg 参数 → 执行并回传进度。 */

import type { ExportOptions, Project } from '@/types';
import { projectDuration } from '@/timeline/ops';
import { buildExportArgs, type ExportPlan } from './buildCommand';
import { planSegments, projectHasAudio, sliceProject } from './segment';
import {
  ensureDir,
  joinPath,
  listenFfmpegProgress,
  removePath,
  runFfmpeg,
  tempRoot,
  writeBinary,
  writeText,
} from '@/io/native';
import { resolveToolchain } from '@/io/tools';
import { readProxyMap } from '@/io/proxyMap';
import { buildProxyResolves } from './proxy';
import { drawSubtitle } from '@/media/textLayout';

export interface ExportCallbacks {
  onStage: (text: string) => void;
  onProgress: (seconds: number, duration: number) => void;
  /** 分段渲染时用来在两段之间响应「取消」 */
  isCancelled?: () => boolean;
}

const TEXT_DIR = 'text';

/**
 * 滤镜图直接写在命令行里的上限。
 * Windows 的 CreateProcess 命令行上限是 32767 字符，超了会直接启动失败，
 * 所以长图一律落文件，用 `-filter_complex_script` 引进去。
 */
const FILTER_INLINE_LIMIT = 12000;
/** 整条命令的总字符预算，留出余量给路径和编码参数 */
const COMMAND_SAFE_LIMIT = 24000;

/** 把字幕片段渲染成整幅透明 PNG，返回 clipId → 绝对路径 */
export async function renderTextImages(project: Project): Promise<Record<string, string>> {
  const subtitleClips = project.tracks
    .filter((track) => track.type === 'subtitle' && track.enabled)
    .flatMap((track) => track.clips.filter((clip) => clip.kind === 'text' && clip.text?.content.trim()));
  if (!subtitleClips.length) return {};

  const baseDir = await tempRoot();
  const target = joinPath(baseDir, TEXT_DIR);
  await ensureDir(target);

  const mapping: Record<string, string> = {};
  for (const clip of subtitleClips) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.round(project.width));
    canvas.height = Math.max(2, Math.round(project.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawSubtitle(ctx, clip, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((value) => resolve(value), 'image/png'),
    );
    if (!blob) continue;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const path = joinPath(target, `${clip.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.png`);
    await writeBinary(path, bytes);
    mapping[clip.id] = path;
  }
  return mapping;
}

export interface ExportResult {
  ok: boolean;
  log: string;
  outputPath: string;
}

/**
 * 把过长的滤镜图改写成脚本文件。
 *
 * 返回的 cleanup 必须在这次 ffmpeg 跑完后调用，否则临时脚本会残留在临时目录。
 */
async function withFilterScript(
  plan: ExportPlan,
  scratchDir: string,
  token: string,
): Promise<{ args: string[]; cleanup: () => Promise<void> }> {
  const index = plan.args.indexOf('-filter_complex');
  if (index < 0) return { args: plan.args, cleanup: async () => {} };

  const graph = plan.args[index + 1] ?? '';
  const commandLength = plan.args.reduce((total, arg) => total + arg.length + 3, 0);
  if (graph.length <= FILTER_INLINE_LIMIT && commandLength <= COMMAND_SAFE_LIMIT) {
    return { args: plan.args, cleanup: async () => {} };
  }

  const scriptPath = joinPath(scratchDir, `filter_${token}.txt`);
  await writeText(scriptPath, graph);
  const args = [...plan.args];
  args.splice(index, 2, '-filter_complex_script', scriptPath);
  return {
    args,
    cleanup: async () => {
      await removePath(scriptPath);
    },
  };
}

export async function exportProject(
  project: Project,
  options: ExportOptions,
  callbacks: ExportCallbacks,
): Promise<ExportResult> {
  callbacks.onStage('正在准备字幕与画面参数…');
  const textImages = await renderTextImages(project);
  const tool = await resolveToolchain();
  const audioOnly = options.format === 'mp3' || options.format === 'wav' || options.format === 'flac';
  const stabilized = await stabilizeSources(project, tool.ffmpeg, callbacks, audioOnly);

  // 代理回链兜底：片段 source 若为代理路径，导出前替换回原片；防抖临时文件覆盖在上层。
  const clipSources = project.tracks.flatMap((track) => track.clips.map((clip) => clip.source));
  const proxyResolves = buildProxyResolves(clipSources, readProxyMap());
  const sourceOverrides = { ...proxyResolves, ...stabilized.overrides };

  try {
    const duration = projectDuration(project);
    const segments =
      options.format === 'mp4' ? planSegments(project) : [{ start: 0, end: duration }];

    if (segments.length > 1) {
      return await renderSegments(project, options, callbacks, {
        ffmpeg: tool.ffmpeg,
        segments,
        duration,
        textImages,
        sourceOverrides,
      });
    }

    return await renderSingle(project, options, callbacks, {
      ffmpeg: tool.ffmpeg,
      duration,
      textImages,
      sourceOverrides,
    });
  } finally {
    await stabilized.cleanup();
  }
}

interface RenderContext {
  ffmpeg: string;
  duration: number;
  textImages: Record<string, string>;
  sourceOverrides: Record<string, string>;
}

/** 单条命令导出：片段数量不多时走这里，行为与以前一致 */
async function renderSingle(
  project: Project,
  options: ExportOptions,
  callbacks: ExportCallbacks,
  context: RenderContext,
): Promise<ExportResult> {
  const plan = buildExportArgs({
    project,
    format: options.format,
    width: options.width,
    height: options.height,
    fps: options.fps,
    outputPath: options.outputPath,
    quality: options.quality,
    gif: options.gif,
    textImages: context.textImages,
    sourceOverrides: context.sourceOverrides,
  });

  const total = plan.duration > 0 ? plan.duration : context.duration;
  const scratch = joinPath(await tempRoot(), 'filters');
  await ensureDir(scratch);
  const script = await withFilterScript(plan, scratch, `${Date.now()}`);

  const unsubscribe = await listenFfmpegProgress((progress) => {
    if (progress.seconds !== null) {
      callbacks.onProgress(Math.min(progress.seconds, total), total);
    }
  });

  callbacks.onStage(options.format === 'mp3' || options.format === 'wav' || options.format === 'flac' ? '正在导出音频…' : '正在渲染视频…');
  try {
    const q = options.quality;
    const twoPass =
      q?.twoPass &&
      (options.format === 'webm' ||
        (['mp4', 'mov', 'mkv'].includes(options.format) &&
          (!q.encoder || q.encoder === 'x264' || q.encoder === 'hevc')));

    if (twoPass) {
      // 第一遍：只做统计，不编码音频、不写成片；第二遍按统计日志出成片
      const logBase = joinPath(scratch, `x264pass_${Date.now()}`);
      const pass1Args = [...plan.args];
      pass1Args.pop(); // 去掉末尾输出路径
      pass1Args.push('-an', '-pass', '1', '-passlogfile', logBase, '-f', 'null', '-');
      callbacks.onStage('二次编码 · 第一遍统计…');
      const first = await runFfmpeg(context.ffmpeg, pass1Args);
      if (first.code !== 0) {
        return { ok: false, log: first.log, outputPath: options.outputPath };
      }
      const pass2Args = [...plan.args, '-pass', '2', '-passlogfile', logBase];
      callbacks.onStage('二次编码 · 第二遍编码…');
      const second = await runFfmpeg(context.ffmpeg, pass2Args);
      if (second.code === 0) await extractCover();
      return {
        ok: second.code === 0,
        log: second.log,
        outputPath: options.outputPath,
      };
    }

    const result = await runFfmpeg(context.ffmpeg, script.args);
    if (result.code === 0) await extractCover();
    return {
      ok: result.code === 0,
      log: result.log,
      outputPath: options.outputPath,
    };
  } finally {
    unsubscribe();
    await script.cleanup();
  }

  /** 主片成功后抽一帧封面 PNG；封面失败不阻断成片 */
  async function extractCover(): Promise<void> {
    const cover = options.cover;
    if (!cover?.enabled) return;
    if (!['mp4', 'mov', 'mkv', 'webm'].includes(options.format)) return;
    callbacks.onStage('正在抽取封面帧…');
    const coverPath = options.outputPath.replace(/\.[^.]+$/, '.png');
    const coverPlan = buildExportArgs({
      project,
      format: 'mp4',
      width: options.width,
      height: options.height,
      fps: options.fps,
      outputPath: coverPath,
      stillAt: cover.at,
      textImages: context.textImages,
      sourceOverrides: context.sourceOverrides,
    });
    const coverScript = await withFilterScript(coverPlan, scratch, `cover_${Date.now()}`);
    try {
      await runFfmpeg(context.ffmpeg, coverScript.args);
    } finally {
      await coverScript.cleanup();
    }
  }
}

interface SegmentContext extends RenderContext {
  segments: Array<{ start: number; end: number }>;
}

/**
 * 分段渲染：每段只带少量输入，最后用 concat 直接拷贝拼接。
 *
 * 段与段之间按时间切，切点优先选在没有片段跨越的位置；
 * 每段都强制补齐静音音轨，保证所有段的流结构一致才能 `-c copy` 拼接。
 */
async function renderSegments(
  project: Project,
  options: ExportOptions,
  callbacks: ExportCallbacks,
  context: SegmentContext,
): Promise<ExportResult> {
  const { segments, duration } = context;
  const scratchRoot = joinPath(await tempRoot(), `seg_${Date.now()}`);
  await ensureDir(scratchRoot);
  const hasAudio = projectHasAudio(project);

  let activeIndex = 0;
  let activeDuration = Math.max(0.001, segments[0].end - segments[0].start);
  const unsubscribe = await listenFfmpegProgress((progress) => {
    if (progress.seconds === null) return;
    const fraction = Math.min(1, progress.seconds / activeDuration);
    const overall = Math.min(1, (activeIndex + fraction) / segments.length);
    callbacks.onProgress(overall * duration, duration);
  });

  const files: string[] = [];
  let log = '';
  let failed = false;

  try {
    for (const [index, segment] of segments.entries()) {
      if (callbacks.isCancelled?.()) {
        return { ok: false, log: '已取消导出', outputPath: options.outputPath };
      }
      activeIndex = index;
      activeDuration = Math.max(0.001, segment.end - segment.start);
      callbacks.onStage(`正在渲染第 ${index + 1}/${segments.length} 段…`);

      const subProject = sliceProject(project, segment);
      const segmentPath = joinPath(scratchRoot, `seg_${String(index).padStart(3, '0')}.mp4`);
      const plan = buildExportArgs({
        project: subProject,
        format: 'mp4',
        width: options.width,
        height: options.height,
        fps: options.fps,
        outputPath: segmentPath,
        quality: options.quality,
        textImages: context.textImages,
        sourceOverrides: context.sourceOverrides,
        durationOverride: segment.end - segment.start,
        silenceAudio: hasAudio,
      });

      const script = await withFilterScript(plan, scratchRoot, `seg_${index}`);
      try {
        const result = await runFfmpeg(context.ffmpeg, script.args);
        if (result.code !== 0) {
          log = result.log;
          failed = true;
          break;
        }
      } finally {
        await script.cleanup();
      }
      files.push(segmentPath);
    }

    if (failed || !files.length) {
      return {
        ok: false,
        log: log || '分段渲染没有产出任何片段',
        outputPath: options.outputPath,
      };
    }

    if (callbacks.isCancelled?.()) {
      return { ok: false, log: '已取消导出', outputPath: options.outputPath };
    }

    callbacks.onStage('正在拼接分段…');
    const listPath = joinPath(scratchRoot, 'segments.txt');
    await writeText(listPath, `${files.map((file) => `file '${escapeConcatPath(file)}'`).join('\n')}\n`);

    const concat = await runFfmpeg(context.ffmpeg, [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listPath,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      options.outputPath,
    ]);

    if (concat.code !== 0) {
      return {
        ok: false,
        log: `分段拼接失败：\n${concat.log.split('\n').slice(-6).join('\n')}`,
        outputPath: options.outputPath,
      };
    }

    await extractSegmentCover();

    callbacks.onProgress(duration, duration);
    return { ok: true, log: '', outputPath: options.outputPath };
  } finally {
    unsubscribe();
    await removePath(scratchRoot);
  }

  /** 分段拼接成功后抽一帧封面 PNG；封面失败不阻断成片 */
  async function extractSegmentCover(): Promise<void> {
    const cover = options.cover;
    if (!cover?.enabled) return;
    if (!['mp4', 'mov', 'mkv', 'webm'].includes(options.format)) return;
    callbacks.onStage('正在抽取封面帧…');
    const coverPath = options.outputPath.replace(/\.[^.]+$/, '.png');
    const coverPlan = buildExportArgs({
      project,
      format: 'mp4',
      width: options.width,
      height: options.height,
      fps: options.fps,
      outputPath: coverPath,
      stillAt: cover.at,
      textImages: context.textImages,
      sourceOverrides: context.sourceOverrides,
    });
    const coverScript = await withFilterScript(coverPlan, scratchRoot, `cover_${Date.now()}`);
    try {
      await runFfmpeg(context.ffmpeg, coverScript.args);
    } finally {
      await coverScript.cleanup();
    }
  }
}

/** concat 列表里的路径：统一正斜杠，单引号要转义 */
function escapeConcatPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/'/g, "'\\''");
}

export async function exportStillFrame(
  project: Project,
  at: number,
  outputPath: string,
): Promise<ExportResult> {
  const textImages = await renderTextImages(project);
  const tool = await resolveToolchain();
  const plan = buildExportArgs({
    project,
    format: 'mp4',
    width: project.width,
    height: project.height,
    fps: project.fps,
    outputPath,
    stillAt: at,
    textImages,
  });
  const scratch = joinPath(await tempRoot(), 'filters');
  await ensureDir(scratch);
  const script = await withFilterScript(plan, scratch, `still_${Date.now()}`);
  try {
    const result = await runFfmpeg(tool.ffmpeg, script.args);
    return { ok: result.code === 0, log: result.log, outputPath };
  } finally {
    await script.cleanup();
  }
}

/** 对启用稳定的视频源做单遍 deshake 防抖，生成稳定后的临时视频覆盖源路径 */
async function stabilizeSources(
  project: Project,
  ffmpeg: string,
  callbacks: ExportCallbacks,
  skip: boolean,
): Promise<{ overrides: Record<string, string>; cleanup: () => Promise<void> }> {
  const empty = { overrides: {}, cleanup: async () => {} };
  if (skip) return empty;
  const strengths = new Map<string, number>();
  for (const track of project.tracks) {
    if (track.type !== 'video' && track.type !== 'overlay') continue;
    for (const clip of track.clips) {
      const strength = clip.transform.stabilize ?? 0;
      if (clip.kind === 'video' && strength > 0 && clip.source && !clip.missing) {
        strengths.set(clip.source, Math.max(strengths.get(clip.source) ?? 0, Math.min(10, strength)));
      }
    }
  }
  if (!strengths.size) return empty;

  const baseDir = await tempRoot();
  const targetDir = joinPath(baseDir, `stabilize_${Date.now()}`);
  await ensureDir(targetDir);
  const cleanup = async () => {
    await removePath(targetDir);
  };

  const overrides: Record<string, string> = {};
  let index = 0;
  for (const [source, strength] of strengths) {
    index += 1;
    callbacks.onStage(`正在稳定画面 ${index}/${strengths.size}（deshake 防抖）…`);
    const output = joinPath(targetDir, `source_${index}.mp4`);
    // 本机 ffmpeg 未编译 vidstab，使用单遍 deshake 局部匹配平移；强度 0–10 映射搜索范围 16/32px（rx/ry 须为 16 的倍数）
    const range = strength <= 5 ? 16 : 32;
    const stabilized = await runFfmpeg(ffmpeg, [
      '-y',
      '-i',
      source,
      '-vf',
      `deshake=rx=${range}:ry=${range}:edge=mirror`,
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      output,
    ]);
    if (stabilized.code !== 0) {
      await cleanup();
      throw new Error(`画面稳定渲染失败：${stabilized.log.split('\n').slice(-4).join('\n')}`);
    }
    overrides[source] = output;
  }
  return { overrides, cleanup };
}