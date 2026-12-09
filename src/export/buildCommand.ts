/**
 * 导出命令构建：把时间线翻译成一条 ffmpeg filter_complex。
 *
 * 构图思路：先铺一张黑底画布，再把每个画面片段按时间窗口 overlay 上去；
 * 音频统一 trim → 音量/淡入淡出 → adelay 到片段起点 → amix 混音。
 * 这样保证画中画、多轨音频、空档静音都能正确对齐。
 */

import type { Clip, ClipTransition, ExportFormat, ExportQuality, Project, Track, WatermarkOptions } from '../types.ts';
import { clipDuration, clipEnd, projectDuration, zOrder } from '../timeline/ops.ts';
import { hasTransformKeyframes, keyframeExpression } from '../timeline/keyframes.ts';
import { isSlideTransition } from '../timeline/transitions.ts';
import { collectAdjustmentClips, mergeAdjustmentFilters } from '../timeline/adjustment.ts';
import { volumeKeyframeExpression } from '../timeline/volumeKeyframes.ts';
import { gateDbToLinear, clampGateRatio, clampGateAttack, clampGateRelease } from '../timeline/audioGate.ts';
import { clampBandQ } from '../timeline/bandFilter.ts';
import { clampLimiterAttack, clampLimiterRelease } from '../timeline/limiter.ts';
import { clampDeesserFreq, clampDeesserMax } from '../timeline/deesser.ts';
import { clampSubBoostCutoff } from '../timeline/subBoost.ts';
import { clampExciterFreq, clampExciterDrive } from '../timeline/exciter.ts';
import { clampVibratoRate, clampVibratoDepth } from '../timeline/vibrato.ts';
import { clampTremoloRate, clampTremoloDepth } from '../timeline/tremolo.ts';
import { clampFlangerSpeed, clampFlangerRegen, clampFlangerDelay, clampFlangerShape, clampFlangerPhase, clampFlangerInterp } from '../timeline/flanger.ts';
import { clampPhaserSpeed, clampPhaserDelay, clampPhaserDecay, clampPhaserType } from '../timeline/phaser.ts';
import { clampChorusDelay, clampChorusSpeed, clampChorusInGain, clampChorusOutGain } from '../timeline/chorus.ts';
import { lensK, clampLensDistort } from '../timeline/lensCorrection.ts';
import { clampCompThreshold, clampCompAttack, clampCompRelease, clampCompKnee } from '../timeline/compressor.ts';
import { clampEchoDelay, clampEchoDecay, clampEchoInGain, clampEchoOutGain } from '../timeline/echo.ts';
import { clampEqLowFreq, clampEqMidFreq, clampEqHighFreq, clampEqQ } from '../timeline/eq.ts';
import { clampShelfBassFreq, clampShelfTrebleFreq } from '../timeline/shelf.ts';
import { clampSpeechExpansion, clampSpeechCompression } from '../timeline/speechNorm.ts';
import { clampAnlmdnResearch } from '../timeline/anlmdn.ts';
import { clampAudioDenoiseNf } from '../timeline/audioDenoise.ts';
import { clampWaveletLevels } from '../timeline/wavelet.ts';
import { clampClickWindow, clampClickOverlap, clampClickThreshold, clampClickBurst, clampClickMethod, clampClickHistSize, CLICK_T_CLICK_DEFAULT, CLICK_T_CLIP_DEFAULT } from '../timeline/click.ts';
import { denoiseK, clampDenoiseChroma } from '../timeline/denoise.ts';
import { buildXfadePairs, type XfadePair } from './xfadeEligibility.ts';
import { buildXfadeFilter } from './xfadeFilter.ts';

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
  format: ExportFormat;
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
  /**
   * 覆盖输出总时长：分段渲染时每段必须精确等于窗口长度，
   * 否则拼接后音画会逐段漂移。
   */
  durationOverride?: number;
  /** 分段渲染时补一条静音音轨，保证每段的流结构一致（concat 直接拷贝的前提） */
  silenceAudio?: boolean;
  /** 全程叠加的角落水印；仅视频容器导出应用 */
  watermark?: WatermarkOptions;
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

/** 复用通用视频编码的容器；MKV/WebM 不写 faststart 元数据标记 */
const VIDEO_CONTAINERS = new Set(['mp4', 'mov', 'mkv', 'webm']);
const isVideoContainer = (format: string): boolean => VIDEO_CONTAINERS.has(format);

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

/**
 * 片段要用到的源素材窗口：seek 为输入侧 `-ss` 的位置，length 为需要读取的源时长。
 *
 * 以前每个片段都是一路 `-i` 且不带 `-ss`，ffmpeg 只能从头解码整份素材；
 * 素材几个 G 时，光是"解码到入点"就能把 CPU 占死。加输入侧定位后只读需要的一段。
 */
export function sourceWindow(clip: Clip, extraTail: number): { seek: number; length: number } {
  const speed = clip.kind === 'video' ? clampSpeed(clip.speed) : 1;
  const reverse = clip.kind === 'video' && clip.reverse === true;
  const handle = reverse
    ? 0
    : clip.kind === 'video'
      ? Math.max(0, clip.sourceDuration - clip.outPoint)
      : extraTail * speed;
  const sourceTail = Math.min(extraTail * speed, handle);
  const seek = Math.max(0, clip.inPoint);
  const length = Math.max(0.05, clip.outPoint + sourceTail - seek);
  return { seek, length };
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
  /** 输入侧已经用 -ss 跳过的源秒数，trim 的坐标要相应左移 */
  seek = 0,
  /** 本地流模式：xfade 两路合流前的中间流，不推全局时间偏移、不套用单片段转场近似 */
  local = false,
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
  const trimStart = Math.max(0, clip.inPoint - seek);
  const trimEnd = Math.max(trimStart + 0.001, clip.outPoint + sourceTail - seek);
  const parts: string[] = [
    `trim=start=${round(trimStart)}:end=${round(trimEnd)}`,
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

  // 去隔行：先把隔行扫描素材转为逐行，再做降噪与调色
  if (clip.filter.deinterlace) {
    parts.push('yadif=mode=send_frame');
  }
  // 镜头畸变校正：-100…100 映射 k1/k2 -0.5…0.5，bilinear 插值
  const lensDistort = clampLensDistort(clip.filter.lensDistort);
  const lensK2 = clampLensDistort(clip.filter.lensK2);
  if (lensDistort !== 0 || lensK2 !== 0) {
    const k1 = lensK(lensDistort);
    const k2 = lensK(lensK2);
    parts.push(`lenscorrection=cx=0.5:cy=0.5:k1=${k1}:k2=${k2}:i=1`);
  }
  // 降噪：hqdn3d 空域 + 时域，亮度 / 色彩两组强度；先降噪再调色
  const denoise = Math.max(0, Math.min(100, clip.filter.denoise ?? 0));
  if (denoise > 0) {
    const kL = denoiseK(denoise);
    const chroma = clampDenoiseChroma(clip.filter.denoiseChroma, denoise);
    const kC = denoiseK(chroma);
    parts.push(
      `hqdn3d=${round(4 * kL, 3)}:${round(3 * kC, 3)}:${round(6 * kL, 3)}:${round(4 * kC, 3)}`,
    );
  }
  if (clip.filter.denoiseStrong) {
    parts.push('nlmeans=s=7:p=1:r=3');
  }
  if (clip.filter.bm3d) {
    parts.push('bm3d=sigma=1:estim=basic');
  }
  if (clip.filter.deband) {
    parts.push('deband');
  }
  if (clip.filter.deblock) {
    const deblockFilter = clip.filter.deblockWeak ? 'weak' : 'strong';
    parts.push(`deblock=filter=${deblockFilter}`);
  }
  if (clip.filter.chromaDenoise) {
    parts.push('chromanr');
  }
  if (clip.filter.gradfun) {
    parts.push('gradfun=3.2:20');
  }
  if (clip.filter.temporalDenoise) {
    parts.push('atadenoise');
  }
  // 时域中值降噪：tmedian 跨帧取中值，强度 0–100 映射 radius 1→5
  const tmedian = Math.max(0, Math.min(100, clip.filter.tmedian ?? 0));
  if (tmedian > 0) {
    const radius = 1 + Math.round((tmedian / 100) * 4);
    parts.push(`tmedian=radius=${radius}`);
  }
  // 去闪烁：deflicker 帧窗算术均值平滑曝光 / 灯光频闪
  if (clip.filter.deFlicker) {
    parts.push('deflicker=size=5:mode=am');
  }

  const { brightness, contrast, saturation } = clip.filter;
  const gamma = clip.filter.gamma ?? 1;
  // 自动白平衡：grayworld 灰度世界假设校正整体偏色，先于手动调色
  if (clip.filter.autoWhite) {
    parts.push('grayworld');
  }
  // 手动色温：-100…100 映射 3000K…10000K（6500K 中性），负暖正冷
  const colorTemp = Math.max(-100, Math.min(100, clip.filter.colorTemp ?? 0));
  if (colorTemp !== 0) {
    const kelvin = Math.round(6500 + (colorTemp / 100) * 3500);
    parts.push(`colortemperature=temperature=${kelvin}:mix=1:pl=0`);
  }
  // 自动对比度：histeq 直方图均衡，强度 0–100 映射 strength/intensity 0→1
  const autoContrast = Math.max(0, Math.min(100, clip.filter.autoContrast ?? 0));
  if (autoContrast > 0) {
    const hq = round(autoContrast / 100, 3);
    parts.push(`histeq=strength=${hq}:intensity=${hq}:antibanding=1`);
  }
  // 曝光补偿：-3…3 EV，先于亮度/对比度 EQ 调整整体增益
  const exposure = Math.max(-3, Math.min(3, clip.filter.exposure ?? 0));
  if (exposure !== 0) {
    parts.push(`exposure=exposure=${round(exposure, 3)}:black=0`);
  }
  if (brightness !== 0 || contrast !== 0 || saturation !== 0 || Math.abs(gamma - 1) > 0.001) {
    parts.push(
      `eq=brightness=${round(brightness)}:contrast=${round(1 + contrast)}:saturation=${round(
        1 + saturation,
      )}:gamma=${round(gamma)}`,
    );
  }
  // 自然饱和度：vibrance 智能提升低饱和像素，强度 0–100 映射 intensity 0→1.5
  const vibrance = Math.max(0, Math.min(100, clip.filter.vibrance ?? 0));
  if (vibrance > 0) {
    parts.push(`vibrance=intensity=${round((vibrance / 100) * 1.5, 3)}`);
  }

  const hue = clip.filter.hue ?? 0;
  if (hue !== 0) {
    parts.push(`hue=h=${round(Math.max(-180, Math.min(180, hue)), 3)}`);
  }

  const hslColor = clip.filter.hslColor;
  const hslSat = clip.filter.hslSaturation ?? 0;
  const hslLight = clip.filter.hslLightness ?? 0;
  const hslHue = Math.max(-180, Math.min(180, clip.filter.hslHue ?? 0));
  if (hslColor && (hslSat !== 0 || hslLight !== 0 || hslHue !== 0)) {
    const hslParts = [`colors=${hslColor}`];
    if (hslSat !== 0) hslParts.push(`saturation=${round(hslSat / 100, 3)}`);
    if (hslLight !== 0) hslParts.push(`intensity=${round(hslLight / 100, 3)}`);
    if (hslHue !== 0) hslParts.push(`hue=${round(hslHue, 3)}`);
    parts.push(`huesaturation=${hslParts.join(':')}`);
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
  const warm = temperature / 100;
  const green = tint / 100;
  const balanceShadow = (clip.filter.balanceShadow ?? 0) / 100;
  const balanceMid = (clip.filter.balanceMid ?? 0) / 100;
  const balanceHighlight = (clip.filter.balanceHighlight ?? 0) / 100;
  const cbPlanes: Record<string, number> = {
    rs: warm * 0.3 + balanceShadow * 0.3,
    bs: -warm * 0.3 - balanceShadow * 0.3,
    rm: warm * 0.2 + green * 0.1 + balanceMid * 0.3,
    bm: -warm * 0.2 + green * 0.1 - balanceMid * 0.3,
    gm: -green * 0.3,
    rh: balanceHighlight * 0.3,
    bh: -balanceHighlight * 0.3,
  };
  const cbParts = Object.entries(cbPlanes)
    .filter(([, value]) => Math.abs(value) > 0.002)
    .map(([key, value]) => `${key}=${round(value, 3)}`);
  if (cbParts.length) {
    parts.push(`colorbalance=${cbParts.join(':')}`);
  }

  if (clip.filter.lut) {
    parts.push(`lut3d=file='${escapeFilterPath(clip.filter.lut)}'`);
  }

  // 画面模糊：预览 CSS blur(r px)，导出用高斯 gblur，sigma 取半径的一半做近似
  const blur = Math.max(0, Math.min(20, clip.filter.blur ?? 0));
  if (blur > 0) {
    parts.push(`gblur=sigma=${round(blur / 2, 3)}`);
  }
  // 保边模糊：smartblur 平滑色块保留边缘，强度 0–100 映射 radius 0.5→3、strength 0.2→1
  const edgeBlur = Math.max(0, Math.min(100, clip.filter.edgeBlur ?? 0));
  if (edgeBlur > 0) {
    const sbRadius = round(0.5 + (edgeBlur / 100) * 2.5, 2);
    const sbStrength = round(0.2 + (edgeBlur / 100) * 0.8, 3);
    parts.push(`smartblur=lr=${sbRadius}:ls=${sbStrength}`);
  }
  // 余晖拖影：lagfun 帧间衰减残留，强度 0–100 映射 decay 0→0.95
  const trail = Math.max(0, Math.min(100, clip.filter.trail ?? 0));
  if (trail > 0) {
    parts.push(`lagfun=decay=${round((trail / 100) * 0.95, 3)}`);
  }
  // 方向运动模糊：沿 45° 方向径向拖影，强度 0–100 映射 radius 0→40
  const motionBlur = Math.max(0, Math.min(100, clip.filter.motionBlur ?? 0));
  if (motionBlur > 0) {
    const radius = round((motionBlur / 100) * 40, 2);
    parts.push(`dblur=angle=45:radius=${radius}`);
  }
  if (clip.filter.negative) {
    parts.push('negate');
  }
  if (clip.filter.blackWhite) {
    parts.push('monochrome');
  }

  // 锐化：unsharp 亮度 / 色度同量，强度 0–100 映射 amount 0–1.5
  const sharpen = Math.max(0, Math.min(100, clip.filter.sharpen ?? 0));
  if (sharpen > 0) {
    const amount = round((sharpen / 100) * 1.5, 3);
    parts.push(`unsharp=5:5:${amount}:5:5:${amount}`);
  }
  // 自适应锐化：cas 对比自适应，强度 0–100 映射 strength 0→1
  const cas = Math.max(0, Math.min(100, clip.filter.cas ?? 0));
  if (cas > 0) {
    parts.push(`cas=strength=${round(cas / 100, 3)}`);
  }

  // 胶片颗粒：noise 时域均匀噪点，强度 0–100 映射 alls 0–100
  const grain = Math.max(0, Math.min(100, clip.filter.grain ?? 0));
  if (grain > 0) {
    parts.push(`noise=alls=${Math.round(grain)}:allf=t`);
  }

  // 故障：rgbashift 红蓝通道水平 / 垂直错位，强度 0–100 映射最大位移 20px
  const glitch = Math.max(0, Math.min(100, clip.filter.glitch ?? 0));
  if (glitch > 0) {
    const px = Math.round((glitch / 100) * 20);
    parts.push(`rgbashift=rh=${px}:rv=${Math.round(px / 2)}:bh=${-px}:bv=${Math.round(-px / 2)}`);
  }
  // 暗角：vignette 四周压暗，强度 0–100 映射椭圆角半径角（angle 越小暗角越重）
  const vignette = Math.max(0, Math.min(100, clip.filter.vignette ?? 0));
  if (vignette > 0) {
    const k = vignette / 100;
    const angle = round(0.85 - 0.6 * k, 3);
    parts.push(`vignette=angle=${angle}`);
  }
  // 像素化：块像素马赛克，强度 0–100 映射块边长 2→48px
  const pixelize = Math.max(0, Math.min(100, clip.filter.pixelize ?? 0));
  if (pixelize > 0) {
    const block = Math.round(2 + (pixelize / 100) * 46);
    parts.push(`pixelize=w=${block}:h=${block}`);
  }
  // 色调分离：颜色量化到少量色板，强度 0–100 映射色板数 256→8
  const posterize = Math.max(0, Math.min(100, clip.filter.posterize ?? 0));
  if (posterize > 0) {
    const colors = Math.max(8, Math.round(256 - (posterize / 100) * 248));
    parts.push(`elbg=l=${colors}:n=1`);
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

  // 移到时间线上的起点（本地合流流不推偏移，由合流后统一对齐）
  if (!local) {
    parts.push(`setpts=PTS+${round(clip.start)}/TB`);
  }

  if (freeze > 0) {
    parts.push(`tpad=stop_mode=clone:stop_duration=${round(freeze)}`);
  }

  if (!local && clip.fadeIn > 0) {
    const fade = Math.min(clip.fadeIn, clipDuration(clip));
    parts.push(`fade=t=in:st=${round(clip.start)}:d=${round(fade)}`);
  }
  if (!local && clip.fadeOut > 0) {
    const fade = Math.min(clip.fadeOut, clipDuration(clip));
    parts.push(`fade=t=out:st=${round(clipEnd(clip) - fade)}:d=${round(fade)}`);
  }

  const incoming = transition?.incoming;
  if (incoming && !local) {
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
  if (outgoing && !local) {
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
  /** 输入侧已经用 -ss 跳过的源秒数 */
  seek = 0,
  /** 本地流模式：acrossfade 串联前的中间流，不 adelay 到全局起点、不套拼接点 afade 近似 */
  local = false,
): string {
  const speed = clampSpeed(clip.speed);
  const tail = Math.max(0, transition?.tail ?? 0);
  const trimStart = Math.max(0, clip.inPoint - seek);
  const trimEnd = Math.max(trimStart + 0.001, clip.outPoint + tail * speed - seek);
  const parts = [
    `atrim=start=${round(trimStart)}:end=${round(trimEnd)}`,
    'asetpts=PTS-STARTPTS',
  ];
  // 变速：先裁源素材，再改播放速度，最后在时间线时间域上做音量与淡入淡出
  if (clip.reverse === true) parts.push('areverse');
  parts.push(...atempoChain(speed));

  const filter = clip.audioFilter;
  if (filter) {
    // 升降调（变调不变速）：抬采样率改音高，再用 atempo 按比值拉回时长；支持小数半音（音分微调）
    const pitch = Math.max(-12, Math.min(12, Number(filter.pitch) || 0));
    if (Math.abs(pitch) > 1e-6) {
      const ratio = 2 ** (pitch / 12);
      parts.push(
        `asetrate=${round(44100 * ratio, 1)}`,
        'aresample=44100',
        `atempo=${round(1 / ratio, 4)}`,
      );
    }
    if (filter.denoise > 0) {
      const nr = round(2 + Math.min(100, filter.denoise) * 0.28, 1);
      parts.push(`afftdn=nr=${nr}:nf=${clampAudioDenoiseNf(filter.denoiseNf)}`);
    }
    const anlmdn = Math.max(0, Math.min(100, Number(filter.anlmdn) || 0));
    if (anlmdn > 0) {
      const s = round(0.1 + (anlmdn / 100) * 2.9, 3);
      parts.push(`anlmdn=s=${s}:r=${clampAnlmdnResearch(filter.anlmdnResearch)}`);
    }
    const wavet = Math.max(0, Math.min(100, Number(filter.wavet) || 0));
    if (wavet > 0) {
      const sigma = round(0.05 + (wavet / 100) * 0.3, 3);
      parts.push(`afwtdn=sigma=${sigma}:levels=${clampWaveletLevels(filter.wavetLevels)}:percent=${wavet}`);
    }
    if (filter.declip) {
      parts.push(`adeclip=w=${clampClickWindow(filter.declipW)}:o=${clampClickOverlap(filter.declipO)}:t=${clampClickThreshold(filter.declipT, CLICK_T_CLIP_DEFAULT)}:m=${clampClickMethod(filter.declipM)}:n=${clampClickHistSize(filter.declipN)}`);
    }
    if (filter.declick) {
      parts.push(`adeclick=w=${clampClickWindow(filter.declickW)}:o=${clampClickOverlap(filter.declickO)}:t=${clampClickThreshold(filter.declickT, CLICK_T_CLICK_DEFAULT)}:b=${clampClickBurst(filter.declickB)}:m=${clampClickMethod(filter.declickM)}`);
    }
    // 低切 / 高切：先切除频段再降噪与 EQ
    const highpass = Math.max(0, Math.min(400, Number(filter.highpass) || 0));
    if (highpass > 0) parts.push(`highpass=f=${Math.round(highpass)}`);
    const lowpass = Math.max(0, Math.min(16000, Number(filter.lowpass) || 0));
    if (lowpass > 0) parts.push(`lowpass=f=${Math.round(lowpass)}`);
    // 带通：只保留中心频率附近频段，Q 值可调
    const bandpass = Math.max(0, Math.min(16000, Number(filter.bandpass) || 0));
    if (bandpass > 0) parts.push(`bandpass=f=${Math.round(bandpass)}:width_type=q:w=${clampBandQ(filter.bandQ)}`);
    // 带阻（陷波）：切除中心频率附近频段，Q 值可调
    const bandreject = Math.max(0, Math.min(16000, Number(filter.bandreject) || 0));
    if (bandreject > 0) parts.push(`bandreject=f=${Math.round(bandreject)}:width_type=q:w=${clampBandQ(filter.bandQ)}`);
    if (filter.eqLow !== 0) parts.push(`equalizer=f=${clampEqLowFreq(filter.eqLowFreq)}:t=q:w=${clampEqQ(filter.eqQ)}:g=${round(filter.eqLow)}`);
    if (filter.eqMid !== 0) parts.push(`equalizer=f=${clampEqMidFreq(filter.eqMidFreq)}:t=q:w=${clampEqQ(filter.eqQ)}:g=${round(filter.eqMid)}`);
    if (filter.eqHigh !== 0) parts.push(`equalizer=f=${clampEqHighFreq(filter.eqHighFreq)}:t=q:w=${clampEqQ(filter.eqQ)}:g=${round(filter.eqHigh)}`);
    const bass = Math.max(-12, Math.min(12, Number(filter.bass) || 0));
    if (Math.abs(bass) > 1e-6) parts.push(`bass=g=${round(bass, 1)}:f=${clampShelfBassFreq(filter.bassFreq)}:width_type=h`);
    const treble = Math.max(-12, Math.min(12, Number(filter.treble) || 0));
    if (Math.abs(treble) > 1e-6) parts.push(`treble=g=${round(treble, 1)}:f=${clampShelfTrebleFreq(filter.trebleFreq)}:width_type=h`);
    if (filter.echo > 0) {
      const delay = clampEchoDelay(filter.echoDelay);
      const decay = clampEchoDecay(filter.echoDecay);
      parts.push(`aecho=${clampEchoInGain(filter.echoInGain)}:${clampEchoOutGain(filter.echoOutGain)}:${delay}:${decay}`);
    }
    if (filter.compressor > 0) {
      const ratio = round(1 + Math.min(100, filter.compressor) / 100 * 5, 2);
      const threshold = clampCompThreshold(filter.compThreshold);
      const attack = clampCompAttack(filter.compAttack);
      const release = clampCompRelease(filter.compRelease);
      const knee = clampCompKnee(filter.compKnee);
      parts.push(`acompressor=threshold=${threshold}dB:ratio=${ratio}:attack=${attack}:release=${release}:knee=${knee}`);
    }
    const limiter = Math.max(0, Math.min(100, Number(filter.limiter) || 0));
    if (limiter > 0) {
      const limit = round(1 - (limiter / 100) * 0.18, 3);
      const attack = clampLimiterAttack(filter.limiterAttack);
      const release = clampLimiterRelease(filter.limiterRelease);
      parts.push(`alimiter=limit=${limit}:attack=${attack}:release=${release}`);
    }
    const gate = Math.max(0, Math.min(100, Number(filter.gate) || 0));
    if (gate > 0) {
      const threshold = round(gateDbToLinear(filter.gateThreshold ?? -30), 3);
      const ratio = clampGateRatio(filter.gateRatio);
      const attack = clampGateAttack(filter.gateAttack);
      const release = clampGateRelease(filter.gateRelease);
      parts.push(`agate=threshold=${threshold}:ratio=${ratio}:attack=${attack}:release=${release}`);
    }
    const tremolo = Math.max(0, Math.min(100, Number(filter.tremolo) || 0));
    if (tremolo > 0) {
      parts.push(`tremolo=f=${clampTremoloRate(filter.tremoloRate)}:d=${clampTremoloDepth(filter.tremoloDepth)}`);
    }
    const flanger = Math.max(0, Math.min(100, Number(filter.flanger) || 0));
    if (flanger > 0) {
      const depth = round((flanger / 100) * 5, 2);
      const speed = clampFlangerSpeed(filter.flangerSpeed);
      parts.push(`flanger=delay=${clampFlangerDelay(filter.flangerDelay)}:depth=${depth}:regen=${clampFlangerRegen(filter.flangerRegen)}:width=${flanger}:speed=${speed}:shape=${clampFlangerShape(filter.flangerShape)}:phase=${clampFlangerPhase(filter.flangerPhase)}:interp=${clampFlangerInterp(filter.flangerInterp)}`);
    }
    const vibrato = Math.max(0, Math.min(100, Number(filter.vibrato) || 0));
    if (vibrato > 0) {
      parts.push(`vibrato=f=${clampVibratoRate(filter.vibratoRate)}:d=${clampVibratoDepth(filter.vibratoDepth)}`);
    }
    const chorus = Math.max(0, Math.min(100, Number(filter.chorus) || 0));
    if (chorus > 0) {
      const depth = round((chorus / 100) * 4, 2);
      const decay = round(0.2 + (chorus / 100) * 0.3, 2);
      const delay = clampChorusDelay(filter.chorusDelay);
      const speed = clampChorusSpeed(filter.chorusSpeed);
      parts.push(`chorus=in_gain=${clampChorusInGain(filter.chorusInGain)}:out_gain=${clampChorusOutGain(filter.chorusOutGain)}:delays=${delay}|${Math.round(delay * 1.5)}:decays=${decay}|${decay}:speeds=${speed}|${speed}:depths=${depth}|${depth}`);
    }
    const phaser = Math.max(0, Math.min(100, Number(filter.phaser) || 0));
    if (phaser > 0) {
      parts.push(`aphaser=delay=${clampPhaserDelay(filter.phaserDelay)}:decay=${clampPhaserDecay(filter.phaserDecay)}:speed=${clampPhaserSpeed(filter.phaserSpeed)}:type=${clampPhaserType(filter.phaserType)}`);
    }
    // 清晰度增强：crystalizer 谐波细节锐化，强度 0–100 映射 intensity 0→5
    const crystalizer = Math.max(0, Math.min(100, Number(filter.crystalizer) || 0));
    if (crystalizer > 0) {
      parts.push(`crystalizer=i=${round((crystalizer / 100) * 5, 3)}`);
    }
    // 去齿音：deesser 压制人声高频嘶齿，强度 0–100 映射 i 0→0.8
    const deesser = Math.max(0, Math.min(100, Number(filter.deesser) || 0));
    if (deesser > 0) {
      parts.push(`deesser=i=${round((deesser / 100) * 0.8, 3)}:m=${clampDeesserMax(filter.deesserMax)}:f=${clampDeesserFreq(filter.deesserFreq)}`);
    }
    // 高频激励：aexciter 叠加高频谐波空气感，强度 0–100 映射 amount 0→8
    const exciter = Math.max(0, Math.min(100, Number(filter.exciter) || 0));
    if (exciter > 0) {
      parts.push(`aexciter=amount=${round((exciter / 100) * 8, 3)}:drive=${clampExciterDrive(filter.exciterDrive)}:freq=${clampExciterFreq(filter.exciterFreq)}`);
    }
    // 低音增强：asubboost 提升低频量感，强度 0–100 映射 boost 1→8
    const subBoost = Math.max(0, Math.min(100, Number(filter.subBoost) || 0));
    if (subBoost > 0) {
      parts.push(`asubboost=boost=${round(1 + (subBoost / 100) * 7, 3)}:cutoff=${clampSubBoostCutoff(filter.subBoostCutoff)}`);
    }
    const stereoWiden = Math.max(0, Math.min(100, Number(filter.stereoWiden) || 0));
    if (stereoWiden > 0) {
      const m = round(1 + (stereoWiden / 100) * 3, 2);
      parts.push(`extrastereo=m=${m}:c=1`);
    }
    if (filter.speechnorm) {
      const expansion = clampSpeechExpansion(filter.speechExpansion);
      const compression = clampSpeechCompression(filter.speechCompression);
      parts.push(`speechnorm=peak=0.95:expansion=${expansion}:compression=${compression}`);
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
  if (!local && transition?.incoming && transition.incomingTail > 0 && clip.fadeIn <= 0) {
    parts.push(
      `afade=t=in:st=0:d=${round(Math.min(transition.incomingTail, duration + tail))}`,
    );
  }
  if (!local && transition?.outgoing && tail > 0 && clip.fadeOut <= 0) {
    parts.push(`afade=t=out:st=${round(duration)}:d=${round(Math.min(tail, 1.2))}`);
  }
  const delay = Math.max(0, Math.round(clip.start * 1000));
  if (!local && delay > 0) {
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
      (clip) =>
        clip.kind !== 'text' &&
        clip.kind !== 'color' &&
        clip.kind !== 'adjust' &&
        (clip.missing || !clip.source),
    ),
  );
}

export function buildExportArgs(input: ExportBuildInput): ExportPlan {
  const { project, format, width, height, fps, outputPath, textImages = {} } = input;
  const duration = Math.max(0, input.durationOverride ?? projectDuration(project));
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
  const needVideo = isVideoContainer(format) || format === 'gif';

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

  // 主轨（非叠加轨）上可 xfade 合流的相邻配对：左右两路先各自出本地流，再合流推回时间轴
  const pairByRight = new Map<string, XfadePair>();
  const pairByLeft = new Map<string, XfadePair>();
  const leftStream = new Map<string, string>();
  const audioLeftStream = new Map<string, string>();
  for (const track of videoTracks) {
    if (track.type === 'overlay') continue;
    const eligible = track.clips.filter((clip) => clip.kind === 'video');
    for (const pair of buildXfadePairs(eligible)) {
      pairByRight.set(pair.right.id, pair);
      pairByLeft.set(pair.left.id, pair);
    }
  }

  if (needVideo) {
    let counter = 0;
    for (const track of videoTracks) {
      const clips = [...track.clips].sort((a, b) => zOrder(a) - zOrder(b) || a.start - b.start);
      for (const clip of clips) {
        if (track.type !== 'subtitle' && (clip.kind === 'audio' || clip.kind === 'adjust')) continue;
        counter += 1;

        // 调整图层：把时段重叠的调整层调色合并到本片段滤镜（路线 A，调整层自身不参与合成）
        const mergedClip: Clip = {
          ...clip,
          filter: mergeAdjustmentFilters(clip.filter, collectAdjustmentClips(project, clip)),
        };

        // —— xfade 合流：前段先出本地流缓存；后段与前段本地流合流后再推回时间轴 ——
        const leftPair = pairByLeft.get(clip.id);
        const rightPair = pairByRight.get(clip.id);
        if ((leftPair || rightPair) && clip.kind === 'video') {
          const videoSource = input.sourceOverrides?.[clip.source] ?? clip.source;
          // 前段本地流需延续到 xfade 结束点（本地时间），不足部分用末尾冻结帧补足
          let extraTail = 0;
          if (leftPair) {
            const localEnd = leftPair.plan.offset - leftPair.left.start + leftPair.plan.duration;
            extraTail = Math.max(0, Math.round((localEnd - clipDuration(leftPair.left)) * 1000) / 1000);
          }
          const window = sourceWindow(mergedClip, extraTail);
          const inputArgs: string[] = [];
          if (window.seek > 0.001) inputArgs.push('-ss', round(window.seek));
          inputArgs.push('-t', round(window.length + 0.2), '-i', videoSource);
          const inputIndex = collector.add(inputArgs);
          const localLabel = `c${counter}`;
          const localTransition = {
            incoming: undefined,
            outgoing: leftPair ? leftPair.right.transition : undefined,
            extraTail,
          };
          segments.push(
            videoChain(
              mergedClip,
              inputIndex,
              width,
              height,
              fps,
              localLabel,
              false,
              localTransition,
              window.seek,
              true,
            ),
          );

          if (leftPair) {
            leftStream.set(clip.id, localLabel);
            continue;
          }

          const leftLabel = rightPair ? leftStream.get(rightPair.left.id) : undefined;
          if (rightPair && leftLabel) {
            const localOffset = Math.max(0, Math.round((rightPair.plan.offset - rightPair.left.start) * 1000) / 1000);
            const localPlan = { ...rightPair.plan, offset: localOffset };
            const xLabel = `x${counter}`;
            segments.push(buildXfadeFilter(leftLabel, localLabel, localPlan, xLabel));
            const xsLabel = `xs${counter}`;
            segments.push(`[${xLabel}]setpts=PTS+${round(rightPair.left.start)}/TB[${xsLabel}]`);
            const pairEnd = clipEnd(rightPair.right);
            const label = `o${counter}`;
            segments.push(
              `[${current}][${xsLabel}]overlay=x=0:y=0:enable='between(t,${round(rightPair.left.start)},${round(
                pairEnd,
              )})'[${label}]`,
            );
            current = label;
            continue;
          }
          // 兜底：前段本地流缺失时落到普通 overlay 路径
        }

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
              { ...mergedClip, inPoint: 0, outPoint: clipDuration(clip) },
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
              { ...mergedClip, inPoint: 0, outPoint: clipDuration(clip) },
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
          // 输入侧定位：只解码用得到的那一段，不再从头啃整份素材
          const window = sourceWindow(clip, extraTail);
          const inputArgs: string[] = [];
          if (window.seek > 0.001) inputArgs.push('-ss', round(window.seek));
          inputArgs.push('-t', round(window.length + 0.2), '-i', videoSource);
          inputIndex = collector.add(inputArgs);
          segments.push(
            videoChain(
              mergedClip,
              inputIndex,
              width,
              height,
              fps,
              `c${counter}`,
              track.type === 'overlay',
              transition,
              window.seek,
            ),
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
        if (clip.kind === 'text' && clip.text?.animation === 'slideRight') {
          const p = `min(1,max(0,(t-${round(clip.start)})/0.35))`;
          overlayX = `'(0+(1-${p})*${round(width * 0.08)})'`;
        }
        if (clip.kind === 'text' && clip.text?.animation === 'slideUp') {
          const p = `min(1,max(0,(t-${round(clip.start)})/0.35))`;
          overlayY = `'(0+(1-${p})*${round(height * 0.04)})'`;
        }
        if (clip.kind === 'text' && clip.text?.animation === 'slideDown') {
          const p = `min(1,max(0,(t-${round(clip.start)})/0.35))`;
          overlayY = `'(0-(1-${p})*${round(height * 0.04)})'`;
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
        const blendMode = clip.blend && clip.blend !== 'normal' ? clip.blend : null;
        // 混合模式只作用于铺满整幅的图层（主轨并列片段或铺满的叠加轨）；
        // 带位置 / 缩放 / 关键帧 / 文字的片段回退普通叠加
        const canBlend =
          blendMode !== null &&
          !animatedClip &&
          clip.kind !== 'text' &&
          clip.transform.scale === 1 &&
          clip.transform.x === 0 &&
          clip.transform.y === 0;
        // 发光外光晕：叠加轨非文字片段分叉出一路模糊提亮的光晕底层，再叠原片；
        // 条件不满足时回退普通单路叠加
        const glow = Math.max(0, Math.min(100, clip.filter.glow ?? 0));
        const glowable =
          glow > 0 &&
          track.type === 'overlay' &&
          clip.kind !== 'text' &&
          !animatedClip;
        if (glowable) {
          const glowLabel = `g${counter}`;
          const glowSigma = round((glow / 100) * 10, 3);
          const glowBright = round((glow / 100) * 0.5, 3);
          segments.push(`[c${counter}]split[c${counter}][${glowLabel}]`);
          segments.push(
            `[${glowLabel}]gblur=sigma=${glowSigma},eq=brightness=${glowBright},format=rgba[${glowLabel}]`,
          );
          const glowOverlay = `overlay=x=${overlayX}:y=${overlayY}:enable='between(t,${round(clip.start)},${round(overlayEnd)})'`;
          segments.push(`[${current}][${glowLabel}]${glowOverlay}[o${counter}g]`);
          segments.push(`[o${counter}g][c${counter}]${glowOverlay}[${label}]`);
        } else if (canBlend) {
          segments.push(
            `[${current}][c${counter}]blend=all_mode=${blendMode}:enable='between(t,${round(
              clip.start,
            )},${round(overlayEnd)})'[${label}]`,
          );
        } else {
          segments.push(
            `[${current}][c${counter}]overlay=x=${overlayX}:y=${overlayY}:enable='between(t,${round(
              clip.start,
            )},${round(overlayEnd)})'[${label}]`,
          );
        }
        current = label;
      }
    }
  }

  // 角落水印：叠在所有画面片段之上，仅视频容器、非 GIF / 静帧导出
  if (needVideo && input.watermark && format !== 'gif' && input.stillAt === undefined) {
    const wm = input.watermark;
    const wmIndex = collector.add([
      '-loop',
      '1',
      '-framerate',
      `${fps}`,
      '-t',
      round(duration),
      '-i',
      wm.path,
    ]);
    const wmWidth = Math.max(8, Math.round(even(width) * Math.max(0.05, Math.min(0.5, wm.scale))));
    const opacity = Math.max(0.1, Math.min(1, wm.opacity));
    const margin = Math.max(8, Math.round(even(width) * 0.02));
    const [vAlign, hAlign] = wm.position.split('-') as [string, string];
    const x = hAlign === 'left' ? `${margin}` : `W-w-${margin}`;
    const y = vAlign === 'top' ? `${margin}` : `H-h-${margin}`;
    segments.push(
      `[${wmIndex}:v]scale=${wmWidth}:-1,format=rgba,colorchannelmixer=aa=${round(opacity)}[wm]`,
    );
    segments.push(`[${current}][wm]overlay=x=${x}:y=${y}[wmout]`);
    current = 'wmout';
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
        // 输入侧定位：音频同样只读入点到出点（含转场尾巴）这一段
        const audioSeek = Math.max(0, clip.inPoint);
        const audioLength = Math.max(0.05, clip.outPoint + tail * speed - audioSeek);
        const audioArgs: string[] = [];
        if (audioSeek > 0.001) audioArgs.push('-ss', round(audioSeek));
        audioArgs.push('-t', round(audioLength + 0.2), '-i', clip.source);
        const inputIndex = collector.add(audioArgs);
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
        const aLeftPair = pairByLeft.get(clip.id);
        const aRightPair = pairByRight.get(clip.id);
        if (aLeftPair || aRightPair) {
          const aLabel = `a${audioCounter}`;
          segments.push(
            audioChain(clip, track, inputIndex, aLabel, ducking, {
              incoming,
              incomingTail,
              outgoing,
              tail,
            }, audioSeek, true),
          );
          if (aLeftPair) {
            audioLeftStream.set(clip.id, aLabel);
            continue;
          }
          const aLeftLabel = aRightPair ? audioLeftStream.get(aRightPair.left.id) : undefined;
          if (aRightPair && aLeftLabel) {
            const afade = Math.max(
              0.05,
              Math.min(
                aRightPair.plan.duration,
                clipDuration(aRightPair.left),
                clipDuration(aRightPair.right),
              ),
            );
            const axLabel = `ax${audioCounter}`;
            segments.push(`[${aLeftLabel}][${aLabel}]acrossfade=d=${round(afade)}[${axLabel}]`);
            const axsLabel = `axs${audioCounter}`;
            const adelayMs = Math.max(0, Math.round(aRightPair.left.start * 1000));
            segments.push(`[${axLabel}]adelay=${adelayMs}|${adelayMs}[${axsLabel}]`);
            audioLabels.push(`[${axsLabel}]`);
            continue;
          }
          // 兜底：前段本地流缺失时落到普通 amix 路径
        }
        segments.push(
          audioChain(clip, track, inputIndex, `a${audioCounter}`, ducking, {
            incoming,
            incomingTail,
            outgoing,
            tail,
          }, audioSeek),
        );
        audioLabels.push(`[a${audioCounter}]`);
      }
    }
  }

  // 分段渲染时，某一段可能整段都没有音频；给它补一条静音轨，
  // 这样每段 mp4 的流结构一致，最后一步就能用 concat 直接拷贝拼接。
  const silentInput = audioLabels.length === 0 && input.silenceAudio === true;
  if (silentInput) {
    const index = collector.add([
      '-f',
      'lavfi',
      '-t',
      round(duration),
      '-i',
      'anullsrc=r=44100:cl=stereo',
    ]);
    segments.push(
      `[${index}:a]anull,apad,atrim=start=0:end=${round(duration)}[aout]`,
    );
  }

  const hasAudio = audioLabels.length > 0 || silentInput;

  if (format === 'mp3' || format === 'wav' || format === 'flac') {
    if (audioLabels.length === 0) throw new Error('时间线上没有可导出的音频片段');
  }

  let mixed = '';
  if (silentInput) {
    mixed = '[aout]';
  } else if (hasAudio) {
    const mix = audioLabels.length === 1
      ? `${audioLabels[0]}anull`
      : `${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=longest:normalize=0`;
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
  } else if (isVideoContainer(format)) {
    args.push('-map', `[${current}]`);
    if (hasAudio) args.push('-map', mixed);
    args.push('-t', round(duration), '-r', `${fps}`);
    const quality = input.quality;
    const crf = Math.max(12, Math.min(35, quality?.crf ?? 20));
    const preset = quality?.preset ?? 'veryfast';
    const audioBitrate = Math.max(64, Math.min(320, quality?.audioBitrate ?? 192));
    const encoder = quality?.encoder ?? 'x264';
    const useCbr = quality?.rateControl === 'cbr';
    const cbrBitrate = Math.max(200, Math.min(20000, quality?.targetBitrate ?? 5000));
    if (format === 'webm') {
      // WebM 固定 VP9 + Opus；质量模式用 crf 约束（-b:v 0），CBR 用目标码率定码率；cpu-used 5 偏快
      args.push('-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-cpu-used', '5');
      if (useCbr || quality?.twoPass) {
        args.push(
          '-b:v', `${Math.round(cbrBitrate)}k`,
          '-minrate', `${Math.round(cbrBitrate)}k`,
          '-maxrate', `${Math.round(cbrBitrate)}k`,
          '-bufsize', `${Math.round(cbrBitrate * 2)}k`,
        );
      } else {
        args.push('-crf', `${Math.round(crf)}`, '-b:v', '0');
      }
    } else if (encoder === 'hevc') {
      args.push('-c:v', 'libx265', '-preset', preset, '-pix_fmt', 'yuv420p');
      if (useCbr || quality?.twoPass) {
        args.push(
          '-b:v', `${Math.round(cbrBitrate)}k`,
          '-maxrate', `${Math.round(cbrBitrate)}k`,
          '-bufsize', `${Math.round(cbrBitrate * 2)}k`,
        );
      } else {
        args.push('-crf', `${Math.round(crf)}`);
      }
    } else if (encoder === 'prores') {
      // ProRes：0 Proxy / 1 LT / 2 Normal / 3 HQ / 4 4444 / 5 4444 XQ；不接 CRF / CBR，建议封装 MOV
      const proresProfile = Math.max(0, Math.min(5, Math.round(quality?.proresProfile ?? 3)));
      const proresFmt = proresProfile >= 4 ? 'yuv444p10le' : 'yuv422p10le';
      args.push(
        '-c:v', 'prores_ks',
        '-profile:v', String(proresProfile),
        '-vendor', 'ap10',
        '-pix_fmt', proresFmt,
      );
    } else if (encoder === 'nvenc') {
      const nvencPreset = { ultrafast: 'p1', veryfast: 'p2', fast: 'p3', medium: 'p4', slow: 'p5', veryslow: 'p7' }[preset];
      if (useCbr) {
        args.push(
          '-c:v', 'h264_nvenc', '-preset', nvencPreset, '-tune', 'hq', '-rc', 'cbr',
          '-b:v', `${Math.round(cbrBitrate)}k`, '-maxrate', `${Math.round(cbrBitrate)}k`,
          '-bufsize', `${Math.round(cbrBitrate * 2)}k`, '-pix_fmt', 'yuv420p',
        );
      } else {
        args.push(
          '-c:v', 'h264_nvenc', '-preset', nvencPreset, '-tune', 'hq', '-rc', 'vbr',
          '-cq', `${Math.round(crf)}`, '-b:v', '0', '-pix_fmt', 'yuv420p',
        );
      }
    } else if (encoder === 'qsv') {
      if (useCbr) {
        args.push('-c:v', 'h264_qsv', '-preset', preset, '-rc', 'cbr', '-b:v', `${Math.round(cbrBitrate)}k`, '-pix_fmt', 'nv12');
      } else {
        args.push('-c:v', 'h264_qsv', '-preset', preset, '-global_quality', `${Math.round(crf)}`, '-pix_fmt', 'nv12');
      }
    } else if (encoder === 'amf') {
      if (useCbr) {
        args.push(
          '-c:v', 'h264_amf', '-quality', 'balanced', '-rc', 'cbr',
          '-b:v', `${Math.round(cbrBitrate)}k`, '-pix_fmt', 'yuv420p',
        );
      } else {
        args.push(
          '-c:v', 'h264_amf', '-quality', 'balanced', '-rc', 'cqp',
          '-qp_i', `${Math.round(crf)}`, '-qp_p', `${Math.round(crf)}`, '-pix_fmt', 'yuv420p',
        );
      }
    } else {
      args.push('-c:v', 'libx264', '-preset', preset, '-pix_fmt', 'yuv420p');
      if (useCbr || quality?.twoPass) {
        args.push(
          '-b:v', `${Math.round(cbrBitrate)}k`,
          '-maxrate', `${Math.round(cbrBitrate)}k`,
          '-bufsize', `${Math.round(cbrBitrate * 2)}k`,
        );
      } else {
        args.push('-crf', `${Math.round(crf)}`);
      }
    }
    if (hasAudio) {
      if (format === 'webm') {
        args.push('-c:a', 'libopus', '-b:a', `${Math.round(audioBitrate)}k`);
      } else {
        args.push('-c:a', 'aac', '-b:a', `${Math.round(audioBitrate)}k`);
      }
    }
    // 分段渲染时统一音频采样率与声道数：否则各段 AAC 参数不一，
    // 最后的 concat -c copy 会因为流格式不一致而失败或产生杂音。
    if (input.silenceAudio && hasAudio) args.push('-ar', '44100', '-ac', '2');
    if (format === 'mp4' || format === 'mov') args.push('-movflags', '+faststart');
  } else if (format === 'gif') {
    args.push('-map', '[gifout]', '-t', round(outputDuration), '-r', `${fps}`, '-loop', String(gifLoop), '-an');
  } else if (format === 'wav') {
    args.push('-map', mixed);
    args.push('-t', round(duration));
    args.push('-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2');
  } else if (format === 'flac') {
    args.push('-map', mixed);
    args.push('-t', round(duration));
    args.push('-c:a', 'flac', '-ar', '44100', '-ac', '2');
  } else {
    args.push('-map', mixed);
    args.push('-t', round(duration));
    args.push('-c:a', 'libmp3lame', '-q:a', '2', '-ar', '44100');
  }
  args.push(outputPath);

  return { args, duration: outputDuration, hasAudio };
}
