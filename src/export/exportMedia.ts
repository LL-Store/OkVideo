/** 导出编排：字幕转 PNG → 生成 ffmpeg 参数 → 执行并回传进度。 */

import { remove } from '@tauri-apps/plugin-fs';
import type { ExportOptions, Project } from '@/types';
import { buildExportArgs } from './buildCommand';
import {
  ensureDir,
  joinPath,
  listenFfmpegProgress,
  runFfmpeg,
  tempRoot,
  writeBinary,
} from '@/io/native';
import { resolveToolchain } from '@/io/tools';
import { drawSubtitle } from '@/media/textLayout';

export interface ExportCallbacks {
  onStage: (text: string) => void;
  onProgress: (seconds: number, duration: number) => void;
}

const TEXT_DIR = 'text';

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

export async function exportProject(
  project: Project,
  options: ExportOptions,
  callbacks: ExportCallbacks,
): Promise<ExportResult> {
  callbacks.onStage('正在准备字幕与画面参数…');
  const textImages = await renderTextImages(project);
  const tool = await resolveToolchain();
  const stabilized = await stabilizeSources(
    project,
    tool.ffmpeg,
    callbacks,
    options.format === 'mp3' || options.format === 'wav',
  );

  const plan = buildExportArgs({
    project,
    format: options.format,
    width: options.width,
    height: options.height,
    fps: options.fps,
    outputPath: options.outputPath,
    quality: options.quality,
    gif: options.gif,
    textImages,
    sourceOverrides: stabilized.overrides,
  });

  const total = plan.duration;
  const unsubscribe = await listenFfmpegProgress((progress) => {
    if (progress.seconds !== null) {
      callbacks.onProgress(Math.min(progress.seconds, total), total);
    }
  });

  callbacks.onStage(
    options.format === 'mp3' || options.format === 'wav' ? '正在导出音频…' : '正在渲染视频…',
  );
  try {
    const result = await runFfmpeg(tool.ffmpeg, plan.args);
    return {
      ok: result.code === 0,
      log: result.log,
      outputPath: options.outputPath,
    };
  } finally {
    unsubscribe();
    await stabilized.cleanup();
  }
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
  const result = await runFfmpeg(tool.ffmpeg, plan.args);
  return { ok: result.code === 0, log: result.log, outputPath };
}

function escapeFilterPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/** 对启用稳定的视频源做两遍 vidstab：第一遍提运动，第二遍生成稳定后的临时视频 */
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
    try {
      await remove(targetDir, { recursive: true });
    } catch {
      // 临时目录清理失败不影响导出结果
    }
  };

  const overrides: Record<string, string> = {};
  let index = 0;
  for (const [source, strength] of strengths) {
    index += 1;
    callbacks.onStage(`正在稳定画面 ${index}/${strengths.size}（第一遍分析运动）…`);
    const trf = joinPath(targetDir, `source_${index}.trf`);
    const detect = await runFfmpeg(ffmpeg, [
      '-y',
      '-i',
      source,
      '-vf',
      `vidstabdetect=shakiness=${Math.round(strength)}:accuracy=15:result='${escapeFilterPath(trf)}'`,
      '-an',
      '-f',
      'null',
      '-',
    ]);
    if (detect.code !== 0) {
      await cleanup();
      throw new Error(`画面稳定分析失败：${detect.log.split('\n').slice(-4).join('\n')}`);
    }

    callbacks.onStage(`正在稳定画面 ${index}/${strengths.size}（第二遍生成文件）…`);
    const output = joinPath(targetDir, `source_${index}.mp4`);
    const transform = await runFfmpeg(ffmpeg, [
      '-y',
      '-i',
      source,
      '-vf',
      `vidstabtransform=input='${escapeFilterPath(trf)}':smoothing=10:zoom=5:optzoom=2:interpol=bilinear`,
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
    if (transform.code !== 0) {
      await cleanup();
      throw new Error(`画面稳定渲染失败：${transform.log.split('\n').slice(-4).join('\n')}`);
    }
    overrides[source] = output;
  }
  return { overrides, cleanup };
}
