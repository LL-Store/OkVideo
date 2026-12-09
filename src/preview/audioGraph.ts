/**
 * 预览音频链路：用 WebAudio 接管视频 / 音频元素的输出，
 * 让轨道音量、声像、三段 EQ、压缩与回声在预览中真实生效。
 *
 * 浏览器要求音频上下文在用户手势中创建，因此在首次指针 / 键盘操作时初始化；
 * 上下文不可用时返回 false，调用方回退到 element.volume。
 * 降噪没有等价的实时节点，预览只用高通近似去掉低频噪声，最终效果以导出为准。
 */

import type { Clip } from '@/types';
import { peakToLevel } from './levelMeter';

interface AudioChain {
  gain: GainNode;
  denoise: BiquadFilterNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  pre: GainNode;
  pan: StereoPannerNode;
  delay: DelayNode;
  wet: GainNode;
}

let context: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let analyserData: Float32Array<ArrayBuffer> | null = null;
let installed = false;
const chains = new WeakMap<HTMLMediaElement, AudioChain>();

function ensureContext(): AudioContext | null {
  if (context) return context;
  try {
    context = new AudioContext();
    analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyserData = new Float32Array(analyser.fftSize);
    analyser.connect(context.destination);
  } catch {
    context = null;
    analyser = null;
    analyserData = null;
  }
  return context;
}

/** 在用户手势里初始化并恢复音频上下文 */
export function installPreviewAudio(): void {
  if (installed) return;
  installed = true;
  const resume = () => {
    const ctx = ensureContext();
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  };
  document.addEventListener('pointerdown', resume, true);
  document.addEventListener('keydown', resume, true);
}

function createChain(element: HTMLMediaElement, ctx: AudioContext): AudioChain | null {
  try {
    const source = ctx.createMediaElementSource(element);
    const gain = ctx.createGain();
    const denoise = ctx.createBiquadFilter();
    denoise.type = 'highpass';
    const low = ctx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 200;
    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 1000;
    mid.Q.value = 0.9;
    const high = ctx.createBiquadFilter();
    high.type = 'highshelf';
    high.frequency.value = 6000;
    const compressor = ctx.createDynamicsCompressor();
    const pre = ctx.createGain();
    const pan = ctx.createStereoPanner();
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.18;
    const wet = ctx.createGain();
    wet.gain.value = 0;

    source.connect(gain);
    gain.connect(denoise);
    denoise.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(compressor);
    compressor.connect(pre);
    pre.connect(pan);
    pre.connect(delay);
    delay.connect(wet);
    wet.connect(pan);
    wet.connect(delay);
    pan.connect(analyser ?? ctx.destination);

    const chain = { gain, denoise, low, mid, high, compressor, pre, pan, delay, wet };
    chains.set(element, chain);
    return chain;
  } catch {
    return null;
  }
}

export interface PreviewAudioParams {
  /** 片段音量 × 轨道音量；静音或未独奏时为 0 */
  level: number;
  /** 轨道声像 -1…1 */
  pan: number;
  playing: boolean;
}

/**
 * 同步元素的音频参数；返回 true 表示已接入 WebAudio，
 * 调用方应把 element.volume 设为 1，避免二次衰减。
 */
export function syncPreviewAudio(
  element: HTMLMediaElement,
  clip: Clip,
  params: PreviewAudioParams,
): boolean {
  const ctx = ensureContext();
  if (!ctx) return false;
  const chain = chains.get(element) ?? createChain(element, ctx);
  if (!chain) return false;

  const filter = clip.audioFilter;
  const denoise = Math.max(0, Math.min(100, filter?.denoise ?? 0));
  const echo = Math.max(0, Math.min(100, filter?.echo ?? 0));
  const compressor = Math.max(0, Math.min(100, filter?.compressor ?? 0));

  chain.gain.gain.value = Math.max(0, Math.min(1, params.level));
  // 降噪在预览里无法复现频谱减除，用可变高通近似压低低频底噪
  chain.denoise.frequency.value = denoise > 0 ? 60 + denoise * 1.2 : 20;
  chain.denoise.Q.value = 0.7;
  chain.low.gain.value = filter?.eqLow ?? 0;
  chain.mid.gain.value = filter?.eqMid ?? 0;
  chain.high.gain.value = filter?.eqHigh ?? 0;
  chain.compressor.threshold.value = compressor > 0 ? -12 - compressor * 0.16 : 0;
  chain.compressor.ratio.value = 1 + compressor / 100 * 5;
  chain.compressor.knee.value = 10;
  chain.pan.pan.value = Math.max(-1, Math.min(1, params.pan));
  chain.wet.gain.value = echo > 0 ? echo / 100 * 0.35 : 0;

  if (params.playing && ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
  return true;
}

/** 读取当前混音峰值表显 0…1；无 WebAudio 上下文时返回 0 */
export function readPreviewMeter(): number {
  if (!analyser || !analyserData) return 0;
  analyser.getFloatTimeDomainData(analyserData);
  let peak = 0;
  for (let i = 0; i < analyserData.length; i += 1) {
    const v = Math.abs(analyserData[i]);
    if (v > peak) peak = v;
  }
  return peakToLevel(peak);
}
