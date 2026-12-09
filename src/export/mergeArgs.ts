/**
 * 多文件合并的参数构造（纯函数，不依赖 Tauri 原生层，便于参数与真机测试）。
 *
 * 每路先统一缩放到基准画幅（等比缩放后居中补黑边）、统一帧率 30fps、
 * yuv420p，音频统一重采样 44.1k 立体声；无音轨片段用限长静音源补齐，
 * 再按顺序 concat。
 */

/** 单段探测结果；probe 失败时给出兜底值 */
export interface MergeMeta {
  width: number;
  height: number;
  duration: number;
  hasAudio: boolean;
}

/** 由输入路径与各段探测结果构造归一化 concat 的 ffmpeg 参数 */
export function buildMergeArgs(
  inputs: string[],
  metas: MergeMeta[],
  outputPath: string,
): string[] {
  const base = metas.find((meta) => meta.width > 0 && meta.height > 0);
  const baseW = base?.width ?? 1280;
  const baseH = base?.height ?? 720;

  const videoParts: string[] = [];
  const audioParts: string[] = [];
  const concatLabels: string[] = [];

  inputs.forEach((_, index) => {
    const meta = metas[index];
    videoParts.push(
      `[${index}:v]scale=${baseW}:${baseH}:force_original_aspect_ratio=decrease:flags=lanczos,` +
        `pad=${baseW}:${baseH}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${index}]`,
    );
    if (meta.hasAudio) {
      audioParts.push(`[${index}:a]aresample=44100,aformat=channel_layouts=stereo[a${index}]`);
    } else {
      // 无音轨段补限长静音，避免 anullsrc 无限源导致 concat 不结束
      const duration = Math.max(0.1, Math.round(meta.duration * 100) / 100);
      audioParts.push(`anullsrc=r=44100:cl=stereo:d=${duration}[a${index}]`);
    }
    concatLabels.push(`[v${index}]`, `[a${index}]`);
  });

  const filterComplex = [
    ...videoParts,
    ...audioParts,
    `${concatLabels.join('')}concat=n=${inputs.length}:v=1:a=1[v][a]`,
  ].join(';');

  const args = ['-y'];
  for (const file of inputs) {
    args.push('-i', file);
  }
  args.push(
    '-filter_complex',
    filterComplex,
    '-map',
    '[v]',
    '-map',
    '[a]',
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    outputPath,
  );
  return args;
}
