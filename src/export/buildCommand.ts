/**
 * 导出命令构建：把时间线翻译成一条 ffmpeg filter_complex。
 *
 * 构图思路：先铺一张黑底画布，再把每个画面片段按时间窗口 overlay 上去；
 * 音频统一 trim → 音量/淡入淡出 → adelay 到片段起点 → amix 混音。
 * 这样保证画中画、多轨音频、空档静音都能正确对齐。
 */

import type { Clip, ClipTransition, ExportQuality, Project, Track } from '../types.ts';
import { clipDuration, clipEnd, projectDuration } from '../timeline/ops.ts';
import { hasTransformKeyframes, keyframeExpression } from '../timeline/keyframes.ts';
import { isSlideTransition } from '../timeline/transitions.ts';
import { volumeKeyframeExpression } from '../timeline/volumeKeyframes.ts';

export interface TransitionOptions {
  /** 入口转场（本片段起点处的拼接点） */
  incoming?: ClipTransition;
  /** 出口转场（下一相邻片段起点处的拼接点） */
  outgoing?: ClipTransition;
  /** 出口转场需要多显示出点之后的时长（叠化 / 滑动用） */
  extraTail: number;
}

function transitionColor(kind: ClipTransition['kind']): string {
  return kind === 'white' ? 'white' : 'black';
}

export interface ExportBuildInput {
  project: Project;
  format: 'mp4' | 'mp3' | 'wav' | 'gif';
  width: number;
  height: number;
  fps: number;
  outputPath: string;
  /** 仅导出当前帧：时间线上的秒数；设置后输出单张 PNG */
  stillAt?: number;
  /** MP4 编码质量 */
  quality?: ExportQuality;
  /** 预处理后的画面源替换：原路径 → 稳定后的临时文件 */
  sourceOverrides?: Record<string, string>;
  /** 字幕片段 → 透明 PNG 的绝对路径（前端按工程分辨率渲染） */
  textImages?: Record<string, string>;
  /** 仅 GIF：导出区间与循环次数 */
  gif?: { start: number; end: number; loop: number };
}

export interface ExportPlan {
  args: string[];
  duration: number;
  /** 没有音轨时，mp4 导出会自动去掉音频映射 */
  hasAudio: boolean;
}

const TRACK_RANK: Record<Track['type'], number> = {
  video: 0,
  overlay: 1,
  subtitle: 2,
  audio: 3,
};

function round(value: number, digits = 3): string {
  return Number.isFinite(value) ? value.toFixed(digits).replace(/\.?0+$/, '') || '0' : '0';
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/** ffmpeg filter 参数里的路径：分隔符统一，冒号与单引号转义 */
function escapeFilterPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function clampSpeed(value: number): number {
  return Number.isFinite(value) ? Math.max(0.25, Math.min(4, value)) : 1;
}

/** atempo 单次只支持 0.5–2，超出范围时串联多次 */
function atempoChain(speed: number): string[] {
  if (Math.abs(speed - 1) < 0.001) return [];
  const parts: string[] = [];
  let remaining = speed;
  while (remaining > 2.0001) {
    parts.push('atempo=2');
    remaining /= 2;
  }
  while (remaining < 0.4999) {
    parts.push('atempo=0.5');
    remaining /= 0.5;
  }
  parts.push(`atempo=${round(remaining)}`);
  return parts;
}

interface InputEntry {
  args: string[];
  index: number;
}

class InputCollector {
  readonly inputs: InputEntry[] = [];
  private next = 0;

  add(args: string[]): number {
    const index = this.next;
    this.next += 1;
    this.inputs.push({ args, index });
    return index;
  }

  get count(): number {
    return this.next;
  }
}

/** 片段画面滤镜链（不含 overlay），输出标签 */
function videoChain(
  clip: Clip,
  inputIndex: number,
  width: number,
  height: number,
  fps: number,
  label: string,
  overlay: boolean,
  transition?: TransitionOptions,
): string {
  const extraTail = Math.max(0, transition?.extraTail ?? 0);
  const speed = clip.kind === 'video' ? clampSpeed(clip.speed) : 1;
  const reverse = clip.kind === 'video' && clip.reverse === true;
  const animated = hasTransformKeyframes(clip);
  // 视频素材超出出点的部分可能不够，用最后一帧补足（冻结帧），保证叠化有画面可淡出。
  // 转场时长以时间线秒计，变速后要乘回 speed 才能取到对应长度的源素材。
  // 倒放不出点后的尾巴（倒过来会跑到开头），转场尾巴全部用末尾冻结帧补。
  const handle = reverse
    ? 0
    : clip.kind === 'video'
      ? Math.max(0, clip.sourceDuration - clip.outPoint)
      : extraTail * speed;
  const sourceTail = Math.min(extraTail * speed, handle);
  const tailTimeline = sourceTail / speed;
  const freeze = Math.max(0, extraTail - tailTimeline);
  const parts: string[] = [
    `trim=start=${round(clip.inPoint)}:end=${round(clip.outPoint + sourceTail)}`,
    'setpts=PTS-STARTPTS',
  ];
  if (Math.abs(speed - 1) > 0.001) {
    parts.push(`setpts=PTS/${round(speed)}`);
  }
  parts.push(`fps=${fps}`);
  if (reverse) parts.push('reverse');

  if (clip.kind !== 'color') {
    const crop = clip.transform.crop;
    if (crop) {
      const keepX = Math.max(0.05, 1 - crop.left - crop.right);
      const keepY = Math.max(0.05, 1 - crop.top - crop.bottom);
      if (keepX < 0.999 || keepY < 0.999) {
        parts.push(
          `crop=w=iw*${round(keepX, 4)}:h=ih*${round(keepY, 4)}:x=iw*${round(crop.left, 4)}:y=ih*${round(
            crop.top,
            4,
          )}`,
        );
      }
    }
    if (clip.transform.flipH) parts.push('hflip');
    if (clip.transform.flipV) parts.push('vflip');
    const rotation = clip.transform.rotation ?? 0;
    if (rotation === 90) parts.push('transpose=1');
    else if (rotation === 270) parts.push('transpose=2');
    else if (rotation === 180) parts.push('hflip', 'vflip');
  }

  const chroma = clip.key;
  if (chroma) {
    const hex = chroma.color.replace('#', '');
    parts.push(
      `chromakey=color=0x${hex}:similarity=${round(chroma.similarity)}:blend=${round(chroma.blend)}`,
    );
    if (chroma.spill > 0) {
      const blue = parseInt(hex.slice(4, 6), 16) > parseInt(hex.slice(2, 4), 16);
      parts.push(`despill=type=${blue ? 'blue' : 'green'}:mix=${round(chroma.spill)}`);
    }
  }

  const boxWidth = even(overlay ? width * Math.max(0.05, clip.transform.scale) : width);
  const boxHeight = even(overlay ? height * Math.max(0.05, clip.transform.scale) : height);

  if (animated) {
    // 逐帧缩放：先把片段按最小关键帧缩放铺到透明画布上，再用 zoompan 放大。
    // zoompan 的 z 以最小缩放为 1，因此整段动画只在 1 以上变化，不会缩到画布外。
    const scales = (clip.keyframes ?? []).map((point) => Math.max(0.05, point.scale));
    const baseScale = Math.min(...scales, 1);
    const baseWidth = even(width * baseScale);
    const baseHeight = even(height * baseScale);
    parts.push(`scale=${baseWidth}:${baseHeight}:force_original_aspect_ratio=decrease`);
    parts.push(`pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`);
    parts.push('format=rgba');
    const scaleExpr = `(${keyframeExpression(clip.keyframes, 'scale', `on/${fps}`)})/${round(baseScale)}`;
    parts.push(
      `zoompan=z='${scaleExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${width}x${height}:fps=${fps}`,
    );
  } else {
    parts.push(`scale=${boxWidth}:${boxHeight}:force_original_aspect_ratio=decrease`);
    if (overlay) {
      // 画中画：缩放到画布内的透明底，再按 transform 定位
      parts.push(`format=rgba`);
      parts.push(`pad=${boxWidth}:${boxHeight}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`);
    } else {
      parts.push(`pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`);
    }
  }
  parts.push('setsar=1');

  const { brightness, contrast, saturation } = clip.filter;
  const gamma = clip.filter.gamma ?? 1;
  if (brightness !== 0 || contrast !== 0 || saturation !== 0 || Math.abs(gamma - 1) > 0.001) {
    parts.push(
      `eq=brightness=${round(brightness)}:contrast=${round(1 + contrast)}:saturation=${round(
        1 + saturation,
      )}:gamma=${round(gamma)}`,
    );
  }

  const curveKeys = ['all', 'r', 'g', 'b'] as const;
  const curveExpressions: string[] = [];
  for (const key of curveKeys) {
    const points = clip.filter.curves?.[key];
    if (!points || points.length < 2) continue;
    const identity = points.every((point) => Math.abs(point.y - point.x) < 0.002);
    if (identity) continue;
    curveExpressions.push(
      `${key}=${points
        .map((point) => `${round(Math.max(0, Math.min(1, point.x)))}/${round(Math.max(0, Math.min(1, point.y)))}`)
        .join(' ')}`,
    );
  }
  if (curveExpressions.length) {
    parts.push(`curves=${curveExpressions.join(':')}`);
  }

  const temperature = clip.filter.temperature ?? 0;
  const tint = clip.filter.tint ?? 0;
  if (temperature !== 0 || tint !== 0) {
    const warm = temperature / 100;
    const green = tint / 100;
    parts.push(
      `colorbalance=rs=${round(warm * 0.3)}:bs=${round(-warm * 0.3)}:rm=${round(
        warm * 0.2 + green * 0.1,
      )}:bm=${round(-warm * 0.2 + green * 0.1)}:gm=${round(-green * 0.3)}`,
    );
  }

  if (clip.filter.lut) {
    parts.push(`lut3d=file='${escapeFilterPath(clip.filter.lut)}'`);
  }

  if (animated) {
    const opacities = (clip.keyframes ?? []).map((point) => Math.max(0, Math.min(1, point.opacity)));
    const minOpacity = Math.min(...opacities, 1);
    const maxOpacity = Math.max(...opacities, 1);
    if (minOpacity < 0.999) {
      if (maxOpacity - minOpacity < 0.001) {
        parts.push('format=rgba');
        parts.push(`colorchannelmixer=aa=${round(minOpacity)}`);
      } else {
        parts.push('format=rgba');
        const opacityExpr = keyframeExpression(clip.keyframes, 'opacity', 'T');
        parts.push(
          `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='p(X,Y)*(${opacityExpr})'`,
        );
      }
    }
  } else if (clip.transform.opacity < 1) {
    if (!overlay) parts.push('format=rgba');
    parts.push(`colorchannelmixer=aa=${round(Math.max(0, clip.transform.opacity))}`);
  }

  // 移到时间线上的起点
  parts.push(`setpts=PTS+${round(clip.start)}/TB`);

  if (freeze > 0) {
    parts.push(`tpad=stop_mode=clone:stop_duration=${round(freeze)}`);
  }

  if (clip.fadeIn > 0) {
    const fade = Math.min(clip.fadeIn, clipDuration(clip));
    parts.push(`fade=t=in:st=${round(clip.start)}:d=${round(fade)}`);
  }
  if (clip.fadeOut > 0) {
    const fade = Math.min(clip.fadeOut, clipDuration(clip));
    parts.push(`fade=t=out:st=${round(clipEnd(clip) - fade)}:d=${round(fade)}`);
  }

  const incoming = transition?.incoming;
  if (incoming) {
    const d = Math.min(incoming.duration, clipDuration(clip));
    if (incoming.kind === 'dissolve') {
      if (!overlay) parts.push('format=rgba');
      parts.push(`fade=t=in:st=${round(clip.start)}:d=${round(d)}:alpha=1`);
    } else if (!isSlideTransition(incoming.kind)) {
      // 黑场 / 白场：从纯色淡入，画面在纯色底上渐渐露出
      parts.push(`fade=t=in:st=${round(clip.start)}:d=${round(d)}:color=${transitionColor(incoming.kind)}`);
    }
  }

  const outgoing = transition?.outgoing;
  if (outgoing) {
    const d = Math.min(outgoing.duration, clipDuration(clip));
    if (outgoing.kind !== 'dissolve' && !isSlideTransition(outgoing.kind)) {
      parts.push(
        `fade=t=out:st=${round(Math.max(clip.start, clipEnd(clip) - d))}:d=${round(d)}:color=${transitionColor(
          outgoing.kind,
        )}`,
      );
    }
    // 叠化不再让当前片段整体淡出：下一片段在自己的入点处逐渐变不透明盖上来，
    // 当前片段只需延长显示到转场结束（extraTail 已负责补帧）。
  }

  return `[${inputIndex}:v]${parts.join(',')}[${label}]`;
}

interface AudioTransitionOptions {
  /** 与画面一致的出口转场：仅叠化/滑动时延长音频并淡出 */
  outgoing?: ClipTransition;
  /** 入口转场：有前一段音频余量时淡入，避免拼接点音量突变 */
  incoming?: ClipTransition;
  /** 前一段实际可用的音频尾长，决定本段淡入时长 */
  incomingTail: number;
  /** 实际可用的源素材尾长（秒，时间线时间域） */
  tail: number;
}

/** 片段音频滤镜链，输出标签 */
function audioChain(
  clip: Clip,
  track: Track,
  inputIndex: number,
  label: string,
  ducking: { intervals: Array<[number, number]>; level: number; attack: number; release: number } | null,
  transition?: AudioTransitionOptions,
): string {
  const speed = clampSpeed(clip.speed);
  const tail = Math.max(0, transition?.tail ?? 0);
  const parts = [
    `atrim=start=${round(clip.inPoint)}:end=${round(clip.outPoint + tail * speed)}`,
    'asetpts=PTS-STARTPTS',
  ];
  // 变速：先裁源素材，再改播放速度，最后在时间线时间域上做音量与淡入淡出
  if (clip.reverse === true) parts.push('areverse');
  parts.push(...atempoChain(speed));

  const filter = clip.audioFilter;
  if (filter) {
    if (filter.denoise > 0) {
      const nr = round(2 + Math.min(100, filter.denoise) * 0.28, 1);
      parts.push(`afftdn=nr=${nr}:nf=-25`);
    }
    if (filter.eqLow !== 0) parts.push(`equalizer=f=250:t=q:w=1:g=${round(filter.eqLow)}`);
    if (filter.eqMid !== 0) parts.push(`equalizer=f=1000:t=q:w=1:g=${round(filter.eqMid)}`);
    if (filter.eqHigh !== 0) parts.push(`equalizer=f=4000:t=q:w=1:g=${round(filter.eqHigh)}`);
    if (filter.echo > 0) {
      const amount = Math.min(100, filter.echo) / 100;
      const delay = Math.round(40 + amount * 160);
      const decay = round(0.15 + amount * 0.35, 2);
      parts.push(`aecho=0.8:0.9:${delay}:${decay}`);
    }
    if (filter.compressor > 0) {
      const ratio = round(1 + Math.min(100, filter.compressor) / 100 * 5, 2);
      parts.push(`acompressor=threshold=-20dB:ratio=${ratio}:attack=20:release=250:knee=2`);
    }
    if (filter.normalize) {
      parts.push('loudnorm=I=-16:TP=-1.5:LRA=11');
    }
  }

  // 轨道增益与左右声道平衡（1 = 原始音量，0 = 静音）
  const volumeExpr = volumeKeyframeExpression(clip.volumeKeyframes, 't');
  const baseVolume = round(Math.max(0, clip.volume));
  if (volumeExpr !== null) {
    parts.push(`volume=volume='${baseVolume}*(${volumeExpr})':eval=frame`);
  } else {
    parts.push(`volume=${baseVolume}`);
  }
  const trackVolume = track.volume ?? 1;
  if (Math.abs(trackVolume - 1) > 0.001) {
    parts.push(`volume=${round(Math.max(0, trackVolume))}`);
  }
  const pan = Math.max(-1, Math.min(1, track.pan ?? 0));
  if (Math.abs(pan) > 0.001) {
    const left = round(pan < 0 ? 1 + pan : 1);
    const right = round(pan > 0 ? 1 - pan : 1);
    parts.push(`pan=stereo|FL=${left}*FL|FR=${right}*FR`);
  }

  // 自动闪避：在检测到的“人声/原声”时间窗内把本轨压低；表达式按帧求值
  if (ducking && ducking.intervals.length) {
    const level = Math.max(0.05, Math.min(1, ducking.level));
    const release = Math.max(0.02, ducking.release);
    const keep = 1 - level;
    let expression = '1';
    for (const [start, end] of ducking.intervals) {
      const span = Math.max(0.02, end - start);
      const attack = Math.min(Math.max(0.02, ducking.attack), span);
      // 每个时间窗生成一条“线性压入 → 保持 → 线性恢复”的包络；
      // 多窗重叠时取最小值，避免后一个窗口把前一个的压低量顶回去。
      const envelope =
        `if(lt(t,${round(start)}),1,` +
        `if(lt(t,${round(start + attack)}),` +
        `${round(1)}-${round(keep)}*(t-${round(start)})/${round(attack)},` +
        `if(lte(t,${round(end)}),${round(level)},` +
        `if(lt(t,${round(end + release)}),` +
        `${round(level)}+${round(keep)}*(t-${round(end)})/${round(release)},1))))`;
      expression = `min(${expression},${envelope})`;
    }
    parts.push(`volume=volume='${expression}':eval=frame`);
  }

  const duration = clipDuration(clip);
  if (clip.fadeIn > 0) {
    parts.push(`afade=t=in:st=0:d=${round(Math.min(clip.fadeIn, duration))}`);
  }
  if (clip.fadeOut > 0) {
    parts.push(`afade=t=out:st=${round(Math.max(0, duration - clip.fadeOut))}:d=${round(Math.min(clip.fadeOut, duration))}`);
  }
  // 拼接点音频交叉淡化：仅在前一段有可用素材余量时执行，避免出现短暂静音
  if (transition?.incoming && transition.incomingTail > 0 && clip.fadeIn <= 0) {
    parts.push(
      `afade=t=in:st=0:d=${round(Math.min(transition.incomingTail, duration + tail))}`,
    );
  }
  if (transition?.outgoing && tail > 0 && clip.fadeOut <= 0) {
    parts.push(`afade=t=out:st=${round(duration)}:d=${round(Math.min(tail, 1.2))}`);
  }
  const delay = Math.max(0, Math.round(clip.start * 1000));
  if (delay > 0) {
    parts.push(`adelay=${delay}|${delay}`);
  }
  return `[${inputIndex}:a]${parts.join(',')}[${label}]`;
}

/** 合并重叠的时间窗，用于音频闪避 */
function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  if (!intervals.length) return [];
  const sorted = intervals.filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1] + 0.05) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** 缺少素材的片段列表，导出前必须拦住 */
export function missingClips(project: Project): Clip[] {
  return project.tracks.flatMap((track) =>
    track.clips.filter(
      (clip) => clip.kind !== 'text' && clip.kind !== 'color' && (clip.missing || !clip.source),
    ),
  );
}

export function buildExportArgs(input: ExportBuildInput): ExportPlan {
  const { project, format, width, height, fps, outputPath, textImages = {} } = input;
  const duration = projectDuration(project);
  let outputDuration = duration;
  if (duration <= 0.1) {
    throw new Error('时间线还是空的，先拖入素材再导出');
  }

  const missing = missingClips(project);
  if (missing.length) {
    throw new Error(`有 ${missing.length} 个片段缺少素材，无法导出：${missing[0].name}`);
  }

  const collector = new InputCollector();
  const segments: string[] = [];
  const audioLabels: string[] = [];
  const needVideo = format === 'mp4' || format === 'gif';

  if (needVideo) {
    // 黑底画布：保证空档与画中画都有底
    collector.add([
      '-f',
      'lavfi',
      '-i',
      `color=c=black:s=${even(width)}x${even(height)}:r=${fps}:d=${round(duration)}`,
    ]);
    segments.push(`[0:v]format=rgba[base0]`);
  }
  // 只保存标签名，拼 overlay 时统一加中括号
  let current = needVideo ? 'base0' : '';

  const videoTracks = project.tracks
    .filter((track) => track.enabled && track.type !== 'audio')
    .sort((a, b) => TRACK_RANK[a.type] - TRACK_RANK[b.type]);

  if (needVideo) {
    let counter = 0;
    for (const track of videoTracks) {
      const clips = [...track.clips].sort((a, b) => a.start - b.start);
      for (const clip of clips) {
        if (track.type !== 'subtitle' && (clip.kind === 'audio')) continue;
        counter += 1;

        const clipIndex = clips.indexOf(clip);
        const prev = clipIndex > 0 ? clips[clipIndex - 1] : null;
        const next = clipIndex >= 0 && clipIndex < clips.length - 1 ? clips[clipIndex + 1] : null;
        const incoming =
          prev && Math.abs(clipEnd(prev) - clip.start) < 0.05 && clip.kind !== 'text'
            ? clip.transition
            : undefined;
        const outgoing =
          next && Math.abs(next.start - clipEnd(clip)) < 0.05 && clip.kind !== 'text'
            ? next.transition
            : undefined;
        // 叠化需要继续显示片段尾部：优先用素材尾巴，不够时导出侧补冻结帧
        const extraTail =
          outgoing && (outgoing.kind === 'dissolve' || isSlideTransition(outgoing.kind))
            ? isSlideTransition(outgoing.kind)
              ? outgoing.duration
              : Math.min(outgoing.duration, clip.kind === 'video' ? 1.2 : outgoing.duration)
            : 0;
        const transition: TransitionOptions = { incoming, outgoing, extraTail };
        const visualEnd = clipEnd(clip) + extraTail;

        let inputIndex: number;
        if (clip.kind === 'text') {
          const png = textImages[clip.id];
          if (!png) continue;
          inputIndex = collector.add([
            '-loop',
            '1',
            '-framerate',
            `${fps}`,
            '-t',
            round(clipDuration(clip)),
            '-i',
            png,
          ]);
          const textDuration = clipDuration(clip);
          const parts = [
            'format=rgba',
            `fps=${fps}`,
            `scale=${even(width)}:${even(height)}:force_original_aspect_ratio=decrease`,
            `pad=${even(width)}:${even(height)}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
            `setpts=PTS-STARTPTS+${round(clip.start)}/TB`,
          ];
          if (clip.fadeIn > 0) {
            parts.push(`fade=t=in:st=${round(clip.start)}:d=${round(Math.min(clip.fadeIn, textDuration))}`);
          }
          if (clip.text?.animation === 'fade') {
            parts.push(`fade=t=in:st=${round(clip.start)}:d=0.35`);
          }
          if (clip.fadeOut > 0) {
            parts.push(
              `fade=t=out:st=${round(clipEnd(clip) - Math.min(clip.fadeOut, textDuration))}:d=${round(
                Math.min(clip.fadeOut, textDuration),
              )}`,
            );
          }
          segments.push(`[${inputIndex}:v]${parts.join(',')}[c${counter}]`);
        } else if (clip.kind === 'color') {
          inputIndex = collector.add([
            '-f',
            'lavfi',
            '-i',
            `color=c=0x${(clip.color ?? '#000000').replace('#', '')}:s=${even(width)}x${even(height)}:r=${fps}:d=${round(
              clipDuration(clip) + extraTail,
            )}`,
          ]);
          segments.push(
            videoChain(
              { ...clip, inPoint: 0, outPoint: clipDuration(clip) },
              inputIndex,
              width,
              height,
              fps,
              `c${counter}`,
              track.type === 'overlay',
              transition,
            ),
          );
        } else if (clip.kind === 'image') {
          inputIndex = collector.add([
            '-loop',
            '1',
            '-framerate',
            `${fps}`,
            '-t',
            round(clipDuration(clip) + extraTail + 0.05),
            '-i',
            clip.source,
          ]);
          segments.push(
            videoChain(
              { ...clip, inPoint: 0, outPoint: clipDuration(clip) },
              inputIndex,
              width,
              height,
              fps,
              `c${counter}`,
              track.type === 'overlay',
              transition,
            ),
          );
        } else {
          const videoSource = input.sourceOverrides?.[clip.source] ?? clip.source;
          inputIndex = collector.add(['-i', videoSource]);
          segments.push(
            videoChain(clip, inputIndex, width, height, fps, `c${counter}`, track.type === 'overlay', transition),
          );
        }

        const boxWidth = even(track.type === 'overlay' ? width * Math.max(0.05, clip.transform.scale) : width);
        const boxHeight = even(track.type === 'overlay' ? height * Math.max(0.05, clip.transform.scale) : height);
        const x = track.type === 'overlay' ? Math.round((width - boxWidth) / 2 + clip.transform.x) : 0;
        const y = track.type === 'overlay' ? Math.round((height - boxHeight) / 2 + clip.transform.y) : 0;
        const label = `o${counter}`;
        // 字幕 PNG 已经是整幅画布，直接铺满
        const animatedClip = clip.kind !== 'text' && hasTransformKeyframes(clip);
        let overlayX: number | string = clip.kind === 'text' ? 0 : x;
        let overlayY: number | string = clip.kind === 'text' ? 0 : y;
        if (animatedClip) {
          // 关键帧画面尺寸逐帧变化，用 main_w/overlay_w 自动居中，再叠加位置表达式
          const xExpr = keyframeExpression(clip.keyframes, 'x', 't');
          const yExpr = keyframeExpression(clip.keyframes, 'y', 't');
          overlayX = `'(main_w-overlay_w)/2+${xExpr}'`;
          overlayY = `'(main_h-overlay_h)/2+${yExpr}'`;
        }
        if (clip.kind === 'text' && clip.text?.animation === 'slideLeft') {
          const p = `min(1,max(0,(t-${round(clip.start)})/0.35))`;
          overlayX = `'(0-(1-${p})*${round(width * 0.08)})'`;
        }
        if (clip.kind === 'text' && clip.text?.animation === 'slideUp') {
          const p = `min(1,max(0,(t-${round(clip.start)})/0.35))`;
          overlayY = `'(0+(1-${p})*${round(height * 0.04)})'`;
        }
        if (incoming && isSlideTransition(incoming.kind) && clip.kind !== 'text') {
          const d = Math.max(0.05, Math.min(incoming.duration, clipDuration(clip)));
          const p = `min(1,max(0,(t-${round(clip.start)})/${round(d)}))`;
          const xSign = incoming.kind === 'slideLeft' ? -1 : incoming.kind === 'slideRight' ? 1 : 0;
          const ySign = incoming.kind === 'slideUp' ? -1 : incoming.kind === 'slideDown' ? 1 : 0;
          const withOffset = (value: number | string, offset: string) => {
            const base =
              typeof value === 'number' ? `${value}` : value.replace(/^'/, '').replace(/'$/, '');
            return `'${base}+${offset}'`;
          };
          if (xSign !== 0) {
            overlayX = withOffset(overlayX, `${xSign}*(1-${p})*overlay_w`);
          }
          if (ySign !== 0) {
            overlayY = withOffset(overlayY, `${ySign}*(1-${p})*overlay_h`);
          }
        }
        const overlayEnd = clip.kind === 'text' ? clipEnd(clip) : visualEnd;
        segments.push(
          `[${current}][c${counter}]overlay=x=${overlayX}:y=${overlayY}:enable='between(t,${round(
            clip.start,
          )},${round(overlayEnd)})'[${label}]`,
        );
        current = label;
      }
    }
  }

  // 音频：视频/音频轨里带音轨的片段
  let audioCounter = 0;
  const soloActive = project.tracks.some((track) => track.enabled && track.solo);
  // 其他画面轨上的原声时间窗：供音频轨自动闪避使用
  const voiceIntervalsByTrack = new Map<string, Array<[number, number]>>();
  for (const track of project.tracks) {
    if (!track.enabled || track.muted || track.type !== 'video' && track.type !== 'overlay') continue;
    const intervals = mergeIntervals(
      track.clips
        .filter((clip) => clip.hasAudio && clip.kind !== 'image')
        .map((clip) => [clip.start, clipEnd(clip)] as [number, number]),
    );
    voiceIntervalsByTrack.set(track.id, intervals);
  }
  const allVoiceIntervals = mergeIntervals(
    [...voiceIntervalsByTrack.values()].flat(),
  );

  if (format !== 'gif' && input.stillAt === undefined) {
    for (const track of project.tracks) {
      if (!track.enabled || track.muted) continue;
      if (track.type === 'subtitle') continue;
      if (soloActive && !track.solo) continue;
      const clips = [...track.clips].sort((a, b) => a.start - b.start);
      for (const clip of clips) {
        if (clip.kind === 'text' || clip.kind === 'color' || clip.kind === 'image') continue;
        if (!clip.hasAudio) continue;
        if (clip.kind === 'audio' && track.type !== 'audio') continue;
        if (clip.kind === 'video' && track.type === 'audio') continue;

        audioCounter += 1;
        const inputIndex = collector.add(['-i', clip.source]);
        const clipIndex = clips.indexOf(clip);
        const prev = clipIndex > 0 ? clips[clipIndex - 1] : null;
        const next = clipIndex >= 0 && clipIndex < clips.length - 1 ? clips[clipIndex + 1] : null;
        const incoming =
          prev && Math.abs(clipEnd(prev) - clip.start) < 0.05 && clip.transition &&
          (clip.transition.kind === 'dissolve' || isSlideTransition(clip.transition.kind))
            ? clip.transition
            : undefined;
        const outgoing =
          next && Math.abs(next.start - clipEnd(clip)) < 0.05 && next.transition &&
          (next.transition.kind === 'dissolve' || isSlideTransition(next.transition.kind))
            ? next.transition
            : undefined;
        const desiredTail = outgoing
          ? isSlideTransition(outgoing.kind)
            ? outgoing.duration
            : Math.min(outgoing.duration, 1.2)
          : 0;
        const speed = clampSpeed(clip.speed);
        const handle = clip.reverse === true ? 0 : Math.max(0, clip.sourceDuration - clip.outPoint);
        const tail = Math.min(desiredTail, handle / speed);
        // 前一段若能在转场期间延展音频，本段才做同步淡入；否则保持硬切，避免出现静音缝
        let incomingTail = 0;
        if (prev && incoming) {
          const prevSpeed = clampSpeed(prev.speed);
          const prevHandle =
            prev.reverse === true ? 0 : Math.max(0, prev.sourceDuration - prev.outPoint);
          const prevDesired = isSlideTransition(incoming.kind)
            ? incoming.duration
            : Math.min(incoming.duration, 1.2);
          incomingTail = Math.min(prevDesired, prevHandle / prevSpeed);
        }
        const ducking =
          track.type === 'audio' && track.ducking
            ? {
                intervals: (track.duckTriggers ?? []).length
                  ? mergeIntervals(
                      (track.duckTriggers ?? []).flatMap(
                        (id) => voiceIntervalsByTrack.get(id) ?? [],
                      ),
                    )
                  : allVoiceIntervals,
                level: track.duckLevel ?? 0.35,
                attack: track.duckAttack ?? 0.15,
                release: track.duckRelease ?? 0.35,
              }
            : null;
        segments.push(
          audioChain(clip, track, inputIndex, `a${audioCounter}`, ducking, {
            incoming,
            incomingTail,
            outgoing,
            tail,
          }),
        );
        audioLabels.push(`[a${audioCounter}]`);
      }
    }
  }

  const hasAudio = audioLabels.length > 0;

  if (format === 'mp3' || format === 'wav') {
    if (!hasAudio) throw new Error('时间线上没有可导出的音频片段');
  }

  let mixed = '';
  if (hasAudio) {
    const mix = audioCounter === 1
      ? `${audioLabels[0]}anull`
      : `${audioLabels.join('')}amix=inputs=${audioCounter}:duration=longest:normalize=0`;
    // 多轨叠加会超过 0 dB，加一级限幅避免导出音频削波
    segments.push(`${mix},apad,atrim=start=0:end=${round(duration)},alimiter=limit=0.98[aout]`);
    mixed = '[aout]';
  }

  let gifLoop = 0;
  if (format === 'gif') {
    const requestedStart = Math.max(0, Math.min(duration, Number(input.gif?.start ?? 0)));
    const requestedEnd = Math.max(
      requestedStart + 0.1,
      Math.min(duration, Number(input.gif?.end ?? duration)),
    );
    const gifStart = Math.min(requestedStart, Math.max(0, duration - 0.1));
    const gifEnd = Math.min(duration, requestedEnd);
    outputDuration = Math.max(0.1, gifEnd - gifStart);
    gifLoop = Math.max(0, Math.min(100, Math.round(Number(input.gif?.loop ?? 0))));

    if (gifStart > 0.01 || gifEnd < duration - 0.01) {
      // 只截取用户指定的时间窗，音画时间归零，后面的调色板按区间统计
      segments.push(
        `[${current}]trim=start=${round(gifStart)}:end=${round(gifEnd)},setpts=PTS-STARTPTS[gif_range]`,
      );
      current = 'gif_range';
    }

    // 先生成全局调色板，再用调色板量化，避免逐帧独立调色造成的闪烁
    segments.push(`[${current}]split[gif_src][gif_pal_src]`);
    segments.push('[gif_pal_src]palettegen=stats_mode=diff[gif_pal]');
    segments.push('[gif_src][gif_pal]paletteuse=dither=bayer:bayer_scale=5[gifout]');
  }

  let stillLabel = '';
  if (input.stillAt !== undefined) {
    if (!needVideo) throw new Error('当前帧导出需要时间线上有画面');
    const at = Math.max(0, Math.min(Number(input.stillAt) || 0, Math.max(0, duration - 0.001)));
    segments.push(
      `[${current}]trim=start=${round(at)}:end=${round(at + 1 / fps)},setpts=PTS-STARTPTS[still]`,
    );
    stillLabel = 'still';
  }

  const args: string[] = ['-y'];
  for (const input of collector.inputs) {
    args.push(...input.args);
  }
  args.push('-filter_complex', segments.join(';'));

  if (stillLabel) {
    args.push('-map', `[${stillLabel}]`, '-frames:v', '1', '-an', '-f', 'image2');
  } else if (format === 'mp4') {
    args.push('-map', `[${current}]`);
    if (hasAudio) args.push('-map', mixed);
    args.push('-t', round(duration), '-r', `${fps}`);
    const quality = input.quality;
    const crf = Math.max(12, Math.min(35, quality?.crf ?? 20));
    const preset = quality?.preset ?? 'veryfast';
    const audioBitrate = Math.max(64, Math.min(320, quality?.audioBitrate ?? 192));
    const encoder = quality?.encoder ?? 'x264';
    if (encoder === 'nvenc') {
      const nvencPreset = { ultrafast: 'p1', veryfast: 'p2', fast: 'p3', medium: 'p4', slow: 'p5', veryslow: 'p7' }[preset];
      args.push(
        '-c:v', 'h264_nvenc', '-preset', nvencPreset, '-tune', 'hq', '-rc', 'vbr',
        '-cq', `${Math.round(crf)}`, '-b:v', '0', '-pix_fmt', 'yuv420p',
      );
    } else if (encoder === 'qsv') {
      args.push('-c:v', 'h264_qsv', '-preset', preset, '-global_quality', `${Math.round(crf)}`, '-pix_fmt', 'nv12');
    } else if (encoder === 'amf') {
      args.push(
        '-c:v', 'h264_amf', '-quality', 'balanced', '-rc', 'cqp',
        '-qp_i', `${Math.round(crf)}`, '-qp_p', `${Math.round(crf)}`, '-pix_fmt', 'yuv420p',
      );
    } else {
      args.push('-c:v', 'libx264', '-preset', preset, '-crf', `${Math.round(crf)}`, '-pix_fmt', 'yuv420p');
    }
    if (hasAudio) args.push('-c:a', 'aac', '-b:a', `${Math.round(audioBitrate)}k`);
    args.push('-movflags', '+faststart');
  } else if (format === 'gif') {
    args.push('-map', '[gifout]', '-t', round(outputDuration), '-r', `${fps}`, '-loop', String(gifLoop), '-an');
  } else if (format === 'wav') {
    args.push('-map', mixed);
    args.push('-t', round(duration));
    args.push('-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2');
  } else {
    args.push('-map', mixed);
    args.push('-t', round(duration));
    args.push('-c:a', 'libmp3lame', '-q:a', '2', '-ar', '44100');
  }
  args.push(outputPath);

  return { args, duration: outputDuration, hasAudio };
}
