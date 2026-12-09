/**
 * 导出参数自测：校验 ffmpeg filter_complex 的关键结构。
 * `npm run test:export`；若本机有 ffmpeg，可用 OKVIDEO_FFMPEG 指定路径做真实渲染。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { buildExportArgs } from '../src/export/buildCommand.ts';
import { createClip, createProject } from '../src/constants.ts';
import { addClip } from '../src/timeline/ops.ts';
import { applyAnimation } from '../src/timeline/animation.ts';
import { buildConvertArgs } from '../src/export/convertArgs.ts';
import { buildThumbArgs } from '../src/export/thumbArgs.ts';

const project = createProject('导出测试', 1280, 720, 30);
const videoTrack = project.tracks.find((track) => track.type === 'video')!;
const overlayTrack = project.tracks.find((track) => track.type === 'overlay')!;
const audioTrack = project.tracks.find((track) => track.type === 'audio')!;
const subtitleTrack = project.tracks.find((track) => track.type === 'subtitle')!;

const clipA = createClip({
  kind: 'video',
  name: 'A',
  source: 'C:/media/a.mp4',
  sourceDuration: 6,
  duration: 6,
  start: 0,
  hasAudio: true,
});
const clipB = createClip({
  kind: 'color',
  name: '黑场',
  color: '#102030',
  duration: 2,
  start: 6,
});
const overlayClip = createClip({
  kind: 'image',
  name: 'logo',
  source: 'C:/media/logo.png',
  duration: 4,
  start: 1,
});
overlayClip.transform.scale = 0.35;
overlayClip.transform.x = 320;
overlayClip.transform.y = -120;
clipA.volumeKeyframes = [
  { time: 0, volume: 0 },
  { time: 2.5, volume: 1 },
];

const music = createClip({
  kind: 'audio',
  name: 'music',
  source: 'C:/media/music.mp3',
  sourceDuration: 8,
  duration: 7,
  start: 1,
  hasAudio: true,
});
music.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 4 };

const subtitle = createClip({
  kind: 'text',
  name: '字幕',
  duration: 3,
  start: 2,
  text: { content: '你好', fontFamily: 'Arial', fontSize: 40, color: '#fff', bold: false, outline: true, align: 'center' },
});

addClip(videoTrack, clipA, 0);
addClip(videoTrack, clipB, 6);
addClip(overlayTrack, overlayClip, 1);
addClip(audioTrack, music, 1);
addClip(subtitleTrack, subtitle, 2);

const textImages = { [subtitle.id]: 'C:/temp/text.png' };

const mp4 = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/test.mp4',
  textImages,
});

const graph = mp4.args[mp4.args.indexOf('-filter_complex') + 1];
const allArgs = mp4.args.join(' ');
assert.ok(allArgs.includes('color=c=black'), '应有黑底画布输入');
assert.ok(allArgs.includes('color=c=0x102030'), '纯色片段应转成 color 输入');
assert.ok(graph.includes('overlay='), '视频/叠加/字幕应走 overlay');
assert.ok(graph.includes("enable='between(t,"), 'overlay 需要按时间窗口生效');
assert.ok(graph.includes('amix=inputs=2'), '两路音频应混音');
assert.ok(graph.includes('adelay=1000|1000'), '音频需要对齐到片段起点');
assert.ok(graph.includes('apad'), '结尾需要补静音到时间线长度');
assert.ok(graph.includes("volume=volume='"), '音量关键帧应生成 ffmpeg 音量表达式');
assert.ok(graph.includes('eval=frame'), '音量表达式需要逐帧求值');
assert.ok(graph.includes('asetrate='), '升降调应抬采样率');
assert.ok(graph.includes('aresample=44100'), '升降调应重采样回 44.1k');
assert.ok(graph.includes('atempo=0.7937'), '升降调应按比值拉回时长（+4 半音）');

// 升降调小数半音（音分微调）：pitch 4.5，ratio=2^(4.5/12)
{
  const centsProject = createProject('音分微调', 1280, 720, 30);
  const centsTrack = centsProject.tracks.find((track) => track.type === 'audio')!;
  const centsClip = createClip({
    kind: 'audio',
    name: '微调音频',
    source: 'C:/music.mp3',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: true,
  });
  centsClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 4.5 };
  addClip(centsTrack, centsClip, 0);
  const centsPlan = buildExportArgs({
    project: centsProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/cents.mp3',
  });
  const centsGraph = centsPlan.args[centsPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(centsGraph.includes('asetrate=57190.6'), '4.5 半音应抬采样率到 57190.6');
  assert.ok(centsGraph.includes('atempo=0.7711'), '4.5 半音应按比值 0.7711 拉回时长');
}

// 低切 / 高切：highpass 80Hz、lowpass 12000Hz 接入音频链
{
  const bandProject = createProject('高低切', 1280, 720, 30);
  const bandTrack = bandProject.tracks.find((track) => track.type === 'audio')!;
  const bandClip = createClip({
    kind: 'audio',
    name: '滤波音频',
    source: 'C:/music.mp3',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: true,
  });
  bandClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, highpass: 80, lowpass: 12000, bandpass: 1000, bandreject: 3000, bandQ: 4.5 };
  addClip(bandTrack, bandClip, 0);
  const bandPlan = buildExportArgs({
    project: bandProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/band.mp3',
  });
  const bandGraph = bandPlan.args[bandPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(bandGraph.includes('highpass=f=80'), '低切应接 highpass 80Hz');
  assert.ok(bandGraph.includes('lowpass=f=12000'), '高切应接 lowpass 12000Hz');
  assert.ok(bandGraph.includes('bandpass=f=1000:width_type=q:w=4.5'), '带通应接可调 Q 值');
  assert.ok(bandGraph.includes('bandreject=f=3000:width_type=q:w=4.5'), '带阻应接可调 Q 值');
}

// 限幅器：attack/release 独立调节，limit 随强度映射
{
  const limProject = createProject('限幅', 1280, 720, 30);
  const limTrack = limProject.tracks.find((track) => track.type === 'audio')!;
  const limClip = createClip({
    kind: 'audio',
    name: '限幅音频',
    source: 'C:/lim.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  limClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, limiter: 60, limiterAttack: 30, limiterRelease: 200 };
  addClip(limTrack, limClip, 0);
  const limPlan = buildExportArgs({
    project: limProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/lim.mp3',
  });
  const limGraph = limPlan.args[limPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(limGraph.includes('alimiter=limit=0.892:attack=30:release=200'), '限幅器应映射 limit 与可调 attack/release');
}

// 压缩器：阈值/启动/释放独立调节，ratio 随强度映射
{
  const compProject = createProject('压缩', 1280, 720, 30);
  const compTrack = compProject.tracks.find((track) => track.type === 'audio')!;
  const compClip = createClip({
    kind: 'audio',
    name: '压缩音频',
    source: 'C:/comp.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  compClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 60, pitch: 0, compThreshold: -30, compAttack: 40, compRelease: 300, compKnee: 3.5 };
  addClip(compTrack, compClip, 0);
  const compPlan = buildExportArgs({
    project: compProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/comp.mp3',
  });
  const compGraph = compPlan.args[compPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(compGraph.includes('acompressor=threshold=-30dB:ratio=4:attack=40:release=300:knee=3.5'), '压缩器应映射阈值/attack/release/knee 与可调 ratio');
}

// 压缩器：未传参数回退默认 -20dB / 20ms / 250ms
{
  const comp2Project = createProject('压缩默认', 1280, 720, 30);
  const comp2Track = comp2Project.tracks.find((track) => track.type === 'audio')!;
  const comp2Clip = createClip({
    kind: 'audio',
    name: '压缩默认音频',
    source: 'C:/comp2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  comp2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 60, pitch: 0 };
  addClip(comp2Track, comp2Clip, 0);
  const comp2Plan = buildExportArgs({
    project: comp2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/comp2.mp3',
  });
  const comp2Graph = comp2Plan.args[comp2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(comp2Graph.includes('threshold=-20dB:ratio=4:attack=20:release=250:knee=2'), '压缩器缺省应回退默认阈值/启动/释放/拐点');
}

// 回声：延迟 / 衰减独立可调
{
  const echoProject = createProject('回声', 1280, 720, 30);
  const echoTrack = echoProject.tracks.find((track) => track.type === 'audio')!;
  const echoClip = createClip({
    kind: 'audio',
    name: '回声音频',
    source: 'C:/echo.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  echoClip.audioFilter = { denoise: 0, echo: 40, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, echoDelay: 120, echoDecay: 0.45, echoInGain: 0.7, echoOutGain: 0.85 };
  addClip(echoTrack, echoClip, 0);
  const echoPlan = buildExportArgs({
    project: echoProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/echo.mp3',
  });
  const echoGraph = echoPlan.args[echoPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(echoGraph.includes('aecho=0.7:0.85:120:0.45'), '回声应映射可调延迟、衰减与输入/输出增益');
}

// 回声：未传参数回退默认 40ms / 0.3
{
  const echo2Project = createProject('回声默认', 1280, 720, 30);
  const echo2Track = echo2Project.tracks.find((track) => track.type === 'audio')!;
  const echo2Clip = createClip({
    kind: 'audio',
    name: '回声默认音频',
    source: 'C:/echo2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  echo2Clip.audioFilter = { denoise: 0, echo: 40, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0 };
  addClip(echo2Track, echo2Clip, 0);
  const echo2Plan = buildExportArgs({
    project: echo2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/echo2.mp3',
  });
  const echo2Graph = echo2Plan.args[echo2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(echo2Graph.includes('aecho=0.8:0.9:40:0.3'), '回声缺省应回退默认延迟与衰减');
}

// 三段 EQ：中心频率独立可调
{
  const eqProject = createProject('均衡', 1280, 720, 30);
  const eqTrack = eqProject.tracks.find((track) => track.type === 'audio')!;
  const eqClip = createClip({
    kind: 'audio',
    name: '均衡音频',
    source: 'C:/eq.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  eqClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: -2, eqMid: 3, eqHigh: 1, compressor: 0, pitch: 0, eqLowFreq: 180, eqMidFreq: 1500, eqHighFreq: 6000, eqQ: 2.5 };
  addClip(eqTrack, eqClip, 0);
  const eqPlan = buildExportArgs({
    project: eqProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/eq.mp3',
  });
  const eqGraph = eqPlan.args[eqPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(eqGraph.includes('equalizer=f=180:t=q:w=2.5:g=-2'), '低频 EQ 应映射可调中心频率 180 与带宽 Q 2.5');
  assert.ok(eqGraph.includes('equalizer=f=1500:t=q:w=2.5:g=3'), '中频 EQ 应映射可调中心频率 1500 与带宽 Q 2.5');
  assert.ok(eqGraph.includes('equalizer=f=6000:t=q:w=2.5:g=1'), '高频 EQ 应映射可调中心频率 6000 与带宽 Q 2.5');
}

// 搁架：bass/treble 截止频率独立可调
{
  const shelfProject = createProject('搁架', 1280, 720, 30);
  const shelfTrack = shelfProject.tracks.find((track) => track.type === 'audio')!;
  const shelfClip = createClip({
    kind: 'audio',
    name: '搁架音频',
    source: 'C:/shelf.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  shelfClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, bass: 3, bassFreq: 150, treble: -2, trebleFreq: 5000 };
  addClip(shelfTrack, shelfClip, 0);
  const shelfPlan = buildExportArgs({
    project: shelfProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/shelf.mp3',
  });
  const shelfGraph = shelfPlan.args[shelfPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(shelfGraph.includes('bass=g=3:f=150:width_type=h'), '低频搁架应映射可调截止频率 150');
  assert.ok(shelfGraph.includes('treble=g=-2:f=5000:width_type=h'), '高频搁架应映射可调截止频率 5000');
}

// 语音平稳：压大 / 抬小系数独立可调
{
  const speechProject = createProject('语音平稳', 1280, 720, 30);
  const speechTrack = speechProject.tracks.find((track) => track.type === 'audio')!;
  const speechClip = createClip({
    kind: 'audio',
    name: '语音平稳音频',
    source: 'C:/speech.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  speechClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, speechnorm: true, speechExpansion: 3, speechCompression: 1 };
  addClip(speechTrack, speechClip, 0);
  const speechPlan = buildExportArgs({
    project: speechProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/speech.mp3',
  });
  const speechGraph = speechPlan.args[speechPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(speechGraph.includes('speechnorm=peak=0.95:expansion=3:compression=1'), '语音平稳应映射可调压大/抬小系数');
}

// 语音平稳：未传系数回退默认 2:2
{
  const speech2Project = createProject('语音平稳默认', 1280, 720, 30);
  const speech2Track = speech2Project.tracks.find((track) => track.type === 'audio')!;
  const speech2Clip = createClip({
    kind: 'audio',
    name: '语音平稳默认音频',
    source: 'C:/speech2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  speech2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, speechnorm: true };
  addClip(speech2Track, speech2Clip, 0);
  const speech2Plan = buildExportArgs({
    project: speech2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/speech2.mp3',
  });
  const speech2Graph = speech2Plan.args[speech2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(speech2Graph.includes('expansion=2:compression=2'), '语音平稳缺省应回退默认压大/抬小系数');
}

// 音频非局部均值降噪：强度 s 映射，研究窗时长 r 可调
{
  const nlmProject = createProject('音频均值降噪', 1280, 720, 30);
  const nlmTrack = nlmProject.tracks.find((track) => track.type === 'audio')!;
  const nlmClip = createClip({
    kind: 'audio',
    name: '均值降噪音频',
    source: 'C:/nlm.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  nlmClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, anlmdn: 60, anlmdnResearch: 0.009 };
  addClip(nlmTrack, nlmClip, 0);
  const nlmPlan = buildExportArgs({
    project: nlmProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/nlm.mp3',
  });
  const nlmGraph = nlmPlan.args[nlmPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(nlmGraph.includes('anlmdn=s=1.84:r=0.009'), '音频均值降噪应映射强度 s 与可调研究窗 r');
}

// 音频非局部均值降噪：未传研究窗回退默认 0.006
{
  const nlm2Project = createProject('均值降噪默认', 1280, 720, 30);
  const nlm2Track = nlm2Project.tracks.find((track) => track.type === 'audio')!;
  const nlm2Clip = createClip({
    kind: 'audio',
    name: '均值降噪默认音频',
    source: 'C:/nlm2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  nlm2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, anlmdn: 60 };
  addClip(nlm2Track, nlm2Clip, 0);
  const nlm2Plan = buildExportArgs({
    project: nlm2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/nlm2.mp3',
  });
  const nlm2Graph = nlm2Plan.args[nlm2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(nlm2Graph.includes(':r=0.006'), '音频均值降噪缺省应回退默认研究窗 0.006');
}

// FFT 降噪：强度 nr 映射，噪声底 nf 可调
{
  const fftProject = createProject('FFT降噪', 1280, 720, 30);
  const fftTrack = fftProject.tracks.find((track) => track.type === 'audio')!;
  const fftClip = createClip({
    kind: 'audio',
    name: 'FFT降噪音频',
    source: 'C:/fft.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  fftClip.audioFilter = { denoise: 60, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, denoiseNf: -35 };
  addClip(fftTrack, fftClip, 0);
  const fftPlan = buildExportArgs({
    project: fftProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/fft.mp3',
  });
  const fftGraph = fftPlan.args[fftPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(fftGraph.includes('afftdn=nr=18.8:nf=-35'), 'FFT 降噪应映射强度 nr 与可调噪声底 nf');
}

// FFT 降噪：未传噪声底回退默认 -25
{
  const fft2Project = createProject('FFT降噪默认', 1280, 720, 30);
  const fft2Track = fft2Project.tracks.find((track) => track.type === 'audio')!;
  const fft2Clip = createClip({
    kind: 'audio',
    name: 'FFT降噪默认音频',
    source: 'C:/fft2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  fft2Clip.audioFilter = { denoise: 60, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0 };
  addClip(fft2Track, fft2Clip, 0);
  const fft2Plan = buildExportArgs({
    project: fft2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/fft2.mp3',
  });
  const fft2Graph = fft2Plan.args[fft2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(fft2Graph.includes(':nf=-25'), 'FFT 降噪缺省应回退默认噪声底 -25');
}

// 小波降噪：sigma/percent 映射，分解层数 levels 可调
{
  const wvProject = createProject('小波降噪', 1280, 720, 30);
  const wvTrack = wvProject.tracks.find((track) => track.type === 'audio')!;
  const wvClip = createClip({
    kind: 'audio',
    name: '小波降噪音频',
    source: 'C:/wv.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  wvClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, wavet: 60, wavetLevels: 8 };
  addClip(wvTrack, wvClip, 0);
  const wvPlan = buildExportArgs({
    project: wvProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/wv.mp3',
  });
  const wvGraph = wvPlan.args[wvPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(wvGraph.includes('afwtdn=sigma=0.23:levels=8:percent=60'), '小波降噪应映射 sigma/percent 与可调分解层数 levels');
}

// 小波降噪：未传层数回退默认 10
{
  const wv2Project = createProject('小波降噪默认', 1280, 720, 30);
  const wv2Track = wv2Project.tracks.find((track) => track.type === 'audio')!;
  const wv2Clip = createClip({
    kind: 'audio',
    name: '小波降噪默认音频',
    source: 'C:/wv2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  wv2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, wavet: 60 };
  addClip(wv2Track, wv2Clip, 0);
  const wv2Plan = buildExportArgs({
    project: wv2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/wv2.mp3',
  });
  const wv2Graph = wv2Plan.args[wv2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(wv2Graph.includes(':levels=10:'), '小波降噪缺省应回退默认分解层数 10');
}

// 去咔哒：窗口 w 与重叠 o 可调
{
  const dkProject = createProject('去咔哒', 1280, 720, 30);
  const dkTrack = dkProject.tracks.find((track) => track.type === 'audio')!;
  const dkClip = createClip({
    kind: 'audio',
    name: '去咔哒音频',
    source: 'C:/dk.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  dkClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, declick: true, declickW: 40, declickO: 60, declickT: 10, declickB: 5, declickM: 1 };
  addClip(dkTrack, dkClip, 0);
  const dkPlan = buildExportArgs({
    project: dkProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/dk.mp3',
  });
  const dkGraph = dkPlan.args[dkPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(dkGraph.includes('adeclick=w=40:o=60:t=10:b=5:m=1'), '去咔哒应映射可调窗口、重叠、阈值、融合与叠加方法 m');
}

// 去咔哒：未传窗口/重叠回退默认 55/75
{
  const dk2Project = createProject('去咔哒默认', 1280, 720, 30);
  const dk2Track = dk2Project.tracks.find((track) => track.type === 'audio')!;
  const dk2Clip = createClip({
    kind: 'audio',
    name: '去咔哒默认音频',
    source: 'C:/dk2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  dk2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, declick: true };
  addClip(dk2Track, dk2Clip, 0);
  const dk2Plan = buildExportArgs({
    project: dk2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/dk2.mp3',
  });
  const dk2Graph = dk2Plan.args[dk2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(dk2Graph.includes('adeclick=w=55:o=75:t=2:b=2:m=0'), '去咔哒缺省应回退默认窗口 55、重叠 75、阈值 2、融合 2 与方法叠加 0');
}

// 去削波：窗口 w 与重叠 o 可调
{
  const dcProject = createProject('去削波', 1280, 720, 30);
  const dcTrack = dcProject.tracks.find((track) => track.type === 'audio')!;
  const dcClip = createClip({
    kind: 'audio',
    name: '去削波音频',
    source: 'C:/dc.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  dcClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, declip: true, declipW: 40, declipO: 60, declipT: 20, declipM: 1, declipN: 2000 };
  addClip(dcTrack, dcClip, 0);
  const dcPlan = buildExportArgs({
    project: dcProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/dc.mp3',
  });
  const dcGraph = dcPlan.args[dcPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(dcGraph.includes('adeclip=w=40:o=60:t=20:m=1:n=2000'), '去削波应映射可调窗口、重叠、阈值、方法与直方图尺寸 n');
}

// 去削波：未传窗口/重叠回退默认 55/75
{
  const dc2Project = createProject('去削波默认', 1280, 720, 30);
  const dc2Track = dc2Project.tracks.find((track) => track.type === 'audio')!;
  const dc2Clip = createClip({
    kind: 'audio',
    name: '去削波默认音频',
    source: 'C:/dc2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  dc2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, declip: true };
  addClip(dc2Track, dc2Clip, 0);
  const dc2Plan = buildExportArgs({
    project: dc2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/dc2.mp3',
  });
  const dc2Graph = dc2Plan.args[dc2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(dc2Graph.includes('adeclip=w=55:o=75:t=10:m=0:n=1000'), '去削波缺省应回退默认窗口 55、重叠 75、阈值 10、方法叠加 0 与直方图 1000');
}

// 去齿音：强度映射 i，频率可调 f
{
  const deeProject = createProject('去齿音', 1280, 720, 30);
  const deeTrack = deeProject.tracks.find((track) => track.type === 'audio')!;
  const deeClip = createClip({
    kind: 'audio',
    name: '齿音音频',
    source: 'C:/dee.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  deeClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, deesser: 60, deesserFreq: 0.7, deesserMax: 0.8 };
  addClip(deeTrack, deeClip, 0);
  const deePlan = buildExportArgs({
    project: deeProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/dee.mp3',
  });
  const deeGraph = deePlan.args[deePlan.args.indexOf('-filter_complex') + 1];
  assert.ok(deeGraph.includes('deesser=i=0.48:m=0.8:f=0.7'), '去齿音应映射强度 i、可调频率 f 与最大去齿 m');
}

// 去齿音：未传最大去齿回退默认 0.5
{
  const dee2Project = createProject('去齿音默认', 1280, 720, 30);
  const dee2Track = dee2Project.tracks.find((track) => track.type === 'audio')!;
  const dee2Clip = createClip({
    kind: 'audio',
    name: '齿音默认音频',
    source: 'C:/dee2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  dee2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, deesser: 60 };
  addClip(dee2Track, dee2Clip, 0);
  const dee2Plan = buildExportArgs({
    project: dee2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/dee2.mp3',
  });
  const dee2Graph = dee2Plan.args[dee2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(dee2Graph.includes(':m=0.5:'), '去齿音缺省应回退默认最大去齿 0.5');
}

// 低音增强：强度映射 boost，截止频率可调
{
  const subProject = createProject('低音增强', 1280, 720, 30);
  const subTrack = subProject.tracks.find((track) => track.type === 'audio')!;
  const subClip = createClip({
    kind: 'audio',
    name: '低音音频',
    source: 'C:/sub.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  subClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, subBoost: 60, subBoostCutoff: 80 };
  addClip(subTrack, subClip, 0);
  const subPlan = buildExportArgs({
    project: subProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/sub.mp3',
  });
  const subGraph = subPlan.args[subPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(subGraph.includes('asubboost=boost=5.2:cutoff=80'), '低音增强应映射 boost 与可调截止频率');
}

// 高频激励：强度映射 amount，起始频率可调
{
  const exProject = createProject('高频激励', 1280, 720, 30);
  const exTrack = exProject.tracks.find((track) => track.type === 'audio')!;
  const exClip = createClip({
    kind: 'audio',
    name: '激励音频',
    source: 'C:/ex.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  exClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, exciter: 60, exciterFreq: 9000, exciterDrive: 6.7 };
  addClip(exTrack, exClip, 0);
  const exPlan = buildExportArgs({
    project: exProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/ex.mp3',
  });
  const exGraph = exPlan.args[exPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(exGraph.includes('aexciter=amount=4.8:drive=6.7:freq=9000'), '高频激励应映射 amount、可调起始频率与谐波 drive');
}

// 高频激励：未传谐波量回退默认 8.5
{
  const ex2Project = createProject('激励默认', 1280, 720, 30);
  const ex2Track = ex2Project.tracks.find((track) => track.type === 'audio')!;
  const ex2Clip = createClip({
    kind: 'audio',
    name: '激励默认音频',
    source: 'C:/ex2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  ex2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, exciter: 60 };
  addClip(ex2Track, ex2Clip, 0);
  const ex2Plan = buildExportArgs({
    project: ex2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/ex2.mp3',
  });
  const ex2Graph = ex2Plan.args[ex2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(ex2Graph.includes(':drive=8.5:'), '高频激励缺省应回退默认谐波量 8.5');
}

// 颤音：强度映射 d，频率可调
{
  const viProject = createProject('颤音', 1280, 720, 30);
  const viTrack = viProject.tracks.find((track) => track.type === 'audio')!;
  const viClip = createClip({
    kind: 'audio',
    name: '颤音音频',
    source: 'C:/vi.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  viClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, vibrato: 60, vibratoRate: 8, vibratoDepth: 0.7 };
  addClip(viTrack, viClip, 0);
  const viPlan = buildExportArgs({
    project: viProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/vi.mp3',
  });
  const viGraph = viPlan.args[viPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(viGraph.includes('vibrato=f=8:d=0.7'), '颤音应映射可调深度 d 与可调频率 f');
}

// 镶边：强度映射 depth/width，速度可调
{
  const flProject = createProject('镶边', 1280, 720, 30);
  const flTrack = flProject.tracks.find((track) => track.type === 'audio')!;
  const flClip = createClip({
    kind: 'audio',
    name: '镶边音频',
    source: 'C:/fl.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  flClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, flanger: 60, flangerSpeed: 2, flangerRegen: 30, flangerDelay: 10, flangerShape: 1, flangerPhase: 90, flangerInterp: 1 };
  addClip(flTrack, flClip, 0);
  const flPlan = buildExportArgs({
    project: flProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/fl.mp3',
  });
  const flGraph = flPlan.args[flPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(flGraph.includes('flanger=delay=10:depth=3:regen=30:width=60:speed=2:shape=1:phase=90:interp=1'), '镶边应映射 depth/width/速度、反馈、延迟、波形、相位与可选插值 interp');
}

// 镶边：未传反馈回退默认 0
{
  const fl2Project = createProject('镶边默认', 1280, 720, 30);
  const fl2Track = fl2Project.tracks.find((track) => track.type === 'audio')!;
  const fl2Clip = createClip({
    kind: 'audio',
    name: '镶边默认音频',
    source: 'C:/fl2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  fl2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, flanger: 60 };
  addClip(fl2Track, fl2Clip, 0);
  const fl2Plan = buildExportArgs({
    project: fl2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/fl2.mp3',
  });
  const fl2Graph = fl2Plan.args[fl2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(fl2Graph.includes(':regen=0:'), '镶边缺省应回退默认反馈 0');
  assert.ok(fl2Graph.includes('flanger=delay=0:'), '镶边缺省应回退默认基础延迟 0');
  assert.ok(fl2Graph.includes(':shape=0:'), '镶边缺省应回退默认波形正弦 0');
  assert.ok(fl2Graph.includes(':phase=25:'), '镶边缺省应回退默认相位 25');
  assert.ok(fl2Graph.includes(':interp=0'), '镶边缺省应回退默认插值线性 0');
}

// 相位调制：强度映射 decay，扫频速度可调
{
  const phProject = createProject('相位', 1280, 720, 30);
  const phTrack = phProject.tracks.find((track) => track.type === 'audio')!;
  const phClip = createClip({
    kind: 'audio',
    name: '相位音频',
    source: 'C:/ph.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  phClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, phaser: 60, phaserSpeed: 1.5, phaserDelay: 4, phaserDecay: 0.7, phaserType: 1 };
  addClip(phTrack, phClip, 0);
  const phPlan = buildExportArgs({
    project: phProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/ph.mp3',
  });
  const phGraph = phPlan.args[phPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(phGraph.includes('aphaser=delay=4:decay=0.7:speed=1.5:type=1'), '相位应映射可调延迟 delay、衰减 decay、速度 speed 与类型 type');
}

// 相位调制：未传延迟回退默认 3
{
  const ph2Project = createProject('相位默认', 1280, 720, 30);
  const ph2Track = ph2Project.tracks.find((track) => track.type === 'audio')!;
  const ph2Clip = createClip({
    kind: 'audio',
    name: '相位默认音频',
    source: 'C:/ph2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  ph2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, phaser: 60 };
  addClip(ph2Track, ph2Clip, 0);
  const ph2Plan = buildExportArgs({
    project: ph2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/ph2.mp3',
  });
  const ph2Graph = ph2Plan.args[ph2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(ph2Graph.includes('delay=3:'), '相位缺省应回退默认延迟 3');
  assert.ok(ph2Graph.includes('decay=0.4'), '相位缺省应回退默认衰减 0.4');
  assert.ok(ph2Graph.includes('type=0'), '相位缺省应回退默认类型 0');
}

// 合唱：强度映射 depth/decay，延迟与扫频速度可调
{
  const chorusProject = createProject('合唱', 1280, 720, 30);
  const chorusTrack = chorusProject.tracks.find((track) => track.type === 'audio')!;
  const chorusClip = createClip({
    kind: 'audio',
    name: '合唱音频',
    source: 'C:/chorus.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  chorusClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, chorus: 60 };
  addClip(chorusTrack, chorusClip, 0);
  const chorusPlan = buildExportArgs({
    project: chorusProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/chorus.mp3',
  });
  const chorusGraph = chorusPlan.args[chorusPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(chorusGraph.includes('in_gain=0.4:out_gain=0.4:delays=40|60:decays=0.38|0.38:speeds=0.4|0.4:depths=2.4|2.4'), '合唱默认增益/延迟/速度应映射 in_gain/out_gain/delays/speeds');
}

// 合唱：独立延迟与速度按 1:1.5 展开双声部
{
  const chorus2Project = createProject('合唱参数', 1280, 720, 30);
  const chorus2Track = chorus2Project.tracks.find((track) => track.type === 'audio')!;
  const chorus2Clip = createClip({
    kind: 'audio',
    name: '合唱参数音频',
    source: 'C:/chorus2.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  chorus2Clip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, chorus: 60, chorusDelay: 60, chorusSpeed: 1.2, chorusInGain: 0.5, chorusOutGain: 0.6 };
  addClip(chorus2Track, chorus2Clip, 0);
  const chorus2Plan = buildExportArgs({
    project: chorus2Project,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/chorus2.mp3',
  });
  const chorus2Graph = chorus2Plan.args[chorus2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(chorus2Graph.includes('in_gain=0.5:out_gain=0.6'), '合唱应映射可调输入/输出增益');
  assert.ok(chorus2Graph.includes('delays=60|90'), '合唱延迟 60 应按 1:1.5 展开为 60|90');
  assert.ok(chorus2Graph.includes('speeds=1.2|1.2'), '合唱速度 1.2 应双声部同速');
}

// 震音：tremolo 50 映射 tremolo=f=5:d=0.45
{
  const tremProject = createProject('震音', 1280, 720, 30);
  const tremTrack = tremProject.tracks.find((track) => track.type === 'audio')!;
  const tremClip = createClip({
    kind: 'audio',
    name: '震音音频',
    source: 'C:/music.mp3',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: true,
  });
  tremClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, tremolo: 50, tremoloRate: 8, tremoloDepth: 0.6 };
  addClip(tremTrack, tremClip, 0);
  const tremPlan = buildExportArgs({
    project: tremProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/tremolo.mp3',
  });
  const tremGraph = tremPlan.args[tremPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(tremGraph.includes('tremolo=f=8:d=0.6'), '震音应映射可调频率 f=8 与可调深度 d=0.6');
}

// 噪声门：阈值 dB 换算线性幅度（-30 dB ≈ 0.032）
{
  const gateProject = createProject('噪声门', 1280, 720, 30);
  const gateTrack = gateProject.tracks.find((track) => track.type === 'audio')!;
  const gateClip = createClip({
    kind: 'audio',
    name: '门限音频',
    source: 'C:/gate.mp3',
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: true,
  });
  gateClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, gate: 60, gateThreshold: -30, gateRatio: 5, gateAttack: 40, gateRelease: 400 };
  addClip(gateTrack, gateClip, 0);
  const gatePlan = buildExportArgs({
    project: gateProject,
    format: 'mp3',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/gate.mp3',
  });
  const gateGraph = gatePlan.args[gatePlan.args.indexOf('-filter_complex') + 1];
  assert.ok(gateGraph.includes('agate=threshold=0.032:ratio=5:attack=40:release=400'), '噪声门阈值/比率/启动/释放应映射 agate 参数');
}
assert.equal(mp4.args.filter((arg) => arg === '-map').length, 2, 'mp4 应同时映射画面与音频');
assert.ok(mp4.args.includes('libx264'), '应使用 H.264 编码');
assert.ok(mp4.args.includes('+faststart'));
assert.ok(mp4.args.includes('-crf'), '默认应为 CRF 质量模式');
assert.equal(mp4.duration, 8);

// CBR 定码率：应输出目标码率 / 最大码率 / 缓冲，且不再带 -crf
const cbr = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/cbr.mp4',
  quality: { crf: 20, preset: 'medium', audioBitrate: 192, rateControl: 'cbr', targetBitrate: 8000 },
});
assert.ok(cbr.args.includes('-b:v'), 'CBR 应设置目标视频码率');
assert.ok(cbr.args.includes('8000k'), 'CBR 目标码率应为 8000k');
assert.ok(cbr.args.includes('-maxrate'), 'CBR 应限制最大码率');
assert.ok(cbr.args.includes('-bufsize'), 'CBR 应设置缓冲大小');
assert.ok(!cbr.args.includes('-crf'), 'CBR 模式不应再带 CRF');

// HEVC：libx265 + CRF，不输出 H.264 编码器
const hevc = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/hevc.mp4',
  quality: { crf: 22, preset: 'medium', audioBitrate: 192, encoder: 'hevc' },
});
assert.ok(hevc.args.includes('libx265'), 'HEVC 应使用 libx265');
assert.ok(hevc.args[hevc.args.indexOf('-crf') + 1] === '22', 'HEVC 应带 CRF 22');
assert.ok(!hevc.args.includes('libx264'), 'HEVC 不应使用 libx264');

// HEVC CBR：libx265 定码率，带 -b:v/-maxrate/-bufsize，不接 -crf
const hevcCbr = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/hevc-cbr.mp4',
  quality: { crf: 22, preset: 'medium', audioBitrate: 192, encoder: 'hevc', rateControl: 'cbr', targetBitrate: 4000 },
});
assert.ok(hevcCbr.args.includes('libx265'), 'HEVC CBR 应使用 libx265');
assert.ok(hevcCbr.args[hevcCbr.args.indexOf('-b:v') + 1] === '4000k', 'HEVC CBR 应带目标码率 4000k');
assert.ok(hevcCbr.args.includes('-maxrate'), 'HEVC CBR 应带 maxrate');
assert.ok(hevcCbr.args.includes('-bufsize'), 'HEVC CBR 应带 bufsize');
assert.ok(!hevcCbr.args.includes('-crf'), 'HEVC CBR 不应接 CRF');

// HEVC two-pass：libx265 两遍按目标码率，带 -b:v，不接 -crf
const hevcTwoPass = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/hevc-2pass.mp4',
  quality: { crf: 22, preset: 'medium', audioBitrate: 192, encoder: 'hevc', twoPass: true, targetBitrate: 3000 },
});
assert.ok(hevcTwoPass.args.includes('libx265'), 'HEVC two-pass 应使用 libx265');
assert.ok(hevcTwoPass.args[hevcTwoPass.args.indexOf('-b:v') + 1] === '3000k', 'HEVC two-pass 应带目标码率 3000k');
assert.ok(!hevcTwoPass.args.includes('-crf'), 'HEVC two-pass 不应接 CRF');

// ProRes：prores_ks HQ 10bit 4:2:2，不接 CRF / CBR，封装 MOV
const prores = buildExportArgs({
  project,
  format: 'mov',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/prores.mov',
  quality: { crf: 22, preset: 'medium', audioBitrate: 192, encoder: 'prores' },
});
assert.ok(prores.args.includes('prores_ks'), 'ProRes 应使用 prores_ks');
assert.ok(prores.args.includes('-profile:v'), 'ProRes 应指定 profile');
assert.ok(prores.args.includes('yuv422p10le'), 'ProRes 应为 10bit 4:2:2');
assert.ok(!prores.args.includes('-crf'), 'ProRes 不应接 CRF');
assert.ok(!prores.args.includes('libx264'), 'ProRes 不应使用 libx264');
assert.ok(prores.args[prores.args.indexOf('-profile:v') + 1] === '3', '默认 ProRes 应为 HQ profile 3');

// ProRes 4444：profile 4，4:4:4 像素格式
const prores444 = buildExportArgs({
  project,
  format: 'mov',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/prores444.mov',
  quality: { crf: 22, preset: 'medium', audioBitrate: 192, encoder: 'prores', proresProfile: 4 },
});
assert.ok(prores444.args[prores444.args.indexOf('-profile:v') + 1] === '4', '4444 应为 profile 4');
assert.ok(prores444.args.includes('yuv444p10le'), '4444 应为 4:4:4 像素格式');

// ProRes 4444 XQ：profile 5，4:4:4 像素格式
const proresXq = buildExportArgs({
  project,
  format: 'mov',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/prores-xq.mov',
  quality: { crf: 22, preset: 'medium', audioBitrate: 192, encoder: 'prores', proresProfile: 5 },
});
assert.ok(proresXq.args[proresXq.args.indexOf('-profile:v') + 1] === '5', '4444 XQ 应为 profile 5');
assert.ok(proresXq.args.includes('yuv444p10le'), '4444 XQ 应为 4:4:4 像素格式');

// ProRes Proxy：profile 0，4:2:2
const proresProxy = buildExportArgs({
  project,
  format: 'mov',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/proxy.mov',
  quality: { crf: 22, preset: 'medium', audioBitrate: 192, encoder: 'prores', proresProfile: 0 },
});
assert.ok(proresProxy.args[proresProxy.args.indexOf('-profile:v') + 1] === '0', 'Proxy 应为 profile 0');

// WebM：VP9 视频 + Opus 音频，不写 faststart
const webm = buildExportArgs({
  project,
  format: 'webm',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/webm.webm',
  quality: { crf: 24, preset: 'medium', audioBitrate: 128 },
});
assert.ok(webm.args.includes('libvpx-vp9'), 'WebM 应使用 VP9');
assert.ok(webm.args.includes('libopus'), 'WebM 应使用 Opus 音频');
assert.ok(!webm.args.includes('+faststart'), 'WebM 不写 faststart');
assert.ok(!webm.args.includes('libx264'), 'WebM 不应使用 H.264');

// WebM CBR：VP9 定码率，带 -b:v/-minrate/-maxrate，不接 -crf
const webmCbr = buildExportArgs({
  project,
  format: 'webm',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/webm-cbr.webm',
  quality: { crf: 30, preset: 'medium', audioBitrate: 128, rateControl: 'cbr', targetBitrate: 3000 },
});
assert.ok(webmCbr.args.includes('libvpx-vp9'), 'WebM CBR 应使用 VP9');
assert.ok(webmCbr.args[webmCbr.args.indexOf('-b:v') + 1] === '3000k', 'WebM CBR 应带目标码率 3000k');
assert.ok(webmCbr.args.includes('-minrate'), 'WebM CBR 应带 minrate');
assert.ok(webmCbr.args.includes('-maxrate'), 'WebM CBR 应带 maxrate');
assert.ok(!webmCbr.args.includes('-crf'), 'WebM CBR 不应接 CRF');

// WebM two-pass：VP9 两遍按目标码率，带 -b:v，不接 -crf
const webmTp = buildExportArgs({
  project,
  format: 'webm',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/webm-tp.webm',
  quality: { crf: 30, preset: 'medium', audioBitrate: 128, targetBitrate: 2000, twoPass: true },
});
assert.ok(webmTp.args.includes('libvpx-vp9'), 'WebM two-pass 应使用 VP9');
assert.ok(webmTp.args[webmTp.args.indexOf('-b:v') + 1] === '2000k', 'WebM two-pass 应带目标码率 2000k');
assert.ok(!webmTp.args.includes('-crf'), 'WebM two-pass 不应接 CRF');

// 硬件 CBR：NVENC / QSV / AMF 走定码率，不再带 CQ / 全局质量
{
  const hwCbr = (encoder: 'nvenc' | 'qsv' | 'amf') =>
    buildExportArgs({
      project,
      format: 'mp4',
      width: 1280,
      height: 720,
      fps: 30,
      outputPath: 'C:/out/hw.mp4',
      quality: { crf: 20, preset: 'medium', audioBitrate: 192, encoder, rateControl: 'cbr', targetBitrate: 6000 },
    });
  const nv = hwCbr('nvenc');
  assert.ok(nv.args[nv.args.indexOf('-rc') + 1] === 'cbr', 'NVENC CBR 应设 rc=cbr');
  assert.ok(nv.args.includes('6000k'), 'NVENC CBR 目标码率应为 6000k');
  assert.ok(!nv.args.includes('-cq'), 'NVENC CBR 不应带 CQ');
  const qsv = hwCbr('qsv');
  assert.ok(qsv.args.includes('h264_qsv'), 'QSV 应使用 h264_qsv');
  assert.ok(qsv.args[qsv.args.indexOf('-rc') + 1] === 'cbr', 'QSV CBR 应设 rc=cbr');
  assert.ok(!qsv.args.includes('-global_quality'), 'QSV CBR 不应带全局质量');
  const amf = hwCbr('amf');
  assert.ok(amf.args.includes('h264_amf'), 'AMF 应使用 h264_amf');
  assert.ok(amf.args.includes('6000k'), 'AMF CBR 目标码率应为 6000k');
}

// two-pass：x264 按目标码率编码，不带 CRF（pass 号由执行层注入）
const tp = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/tp.mp4',
  quality: { crf: 20, preset: 'medium', audioBitrate: 192, targetBitrate: 6000, twoPass: true },
});
assert.ok(tp.args.includes('libx264'), 'two-pass 应使用 x264');
assert.ok(tp.args.includes('6000k'), 'two-pass 应按目标码率 6000k');
assert.ok(!tp.args.includes('-crf'), 'two-pass 不应带 CRF');

// 混合模式：铺满叠加轨走 blend 并带时间窗；位移 / 画中画片段回退普通 overlay
{
  const blendProject = createProject('混合', 1280, 720, 30);
  const bTrack = blendProject.tracks.find((track) => track.type === 'video')!;
  const bOverlay = blendProject.tracks.find((track) => track.type === 'overlay')!;
  const base = createClip({
    kind: 'video', name: '底', source: 'C:/media/a.mp4', sourceDuration: 6, duration: 3, start: 0, hasAudio: false,
  });
  const top = createClip({
    kind: 'video', name: '混合层', source: 'C:/media/b.mp4', sourceDuration: 6, duration: 3, start: 0, hasAudio: false,
  });
  top.blend = 'multiply';
  addClip(bTrack, base, 0);
  addClip(bOverlay, top, 0);
  top.start = 0;
  const bp = buildExportArgs({
    project: blendProject, format: 'mp4', width: 1280, height: 720, fps: 30, outputPath: 'C:/out/blend.mp4',
  });
  const bg = bp.args[bp.args.indexOf('-filter_complex') + 1];
  assert.ok(bg.includes('blend=all_mode=multiply'), '铺满混合层应走 blend multiply');
  assert.ok(bg.includes("enable='between(t,0,"), 'blend 应带时间窗 enable');
}
overlayClip.blend = 'screen';
const overlayPlan = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/ov.mp4',
});
const overlayGraph = overlayPlan.args[overlayPlan.args.indexOf('-filter_complex') + 1];
assert.ok(!overlayGraph.includes('blend=all_mode=screen'), '叠加轨片段应回退普通 overlay');

// 水印：透明 PNG 叠加在最上层，按角落定位并设不透明度
const wm = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/wm.mp4',
  watermark: { path: 'C:/temp/logo.png', position: 'bottom-right', scale: 0.15, opacity: 0.8 },
});
const wmGraph = wm.args[wm.args.indexOf('-filter_complex') + 1];
assert.ok(wmGraph.includes('colorchannelmixer=aa=0.8'), '水印应设置不透明度');
assert.ok(wmGraph.includes('overlay=x=W-w-'), '右下水印应贴右侧');
assert.ok(wmGraph.includes('y=H-h-'), '右下水印应贴底部');
assert.ok(wm.args.includes('C:/temp/logo.png'), '水印图片应作为输入');

// 模糊：片段 blur 半径导出为 gblur，sigma 取半径的一半
{
  const blurProject = createProject('模糊', 1280, 720, 30);
  const blurTrack = blurProject.tracks.find((track) => track.type === 'video')!;
  const blurClip = createClip({
    kind: 'video',
    name: '模糊画面',
    source: 'C:/media/a.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  blurClip.filter.blur = 10;
  addClip(blurTrack, blurClip, 0);
  const blurPlan = buildExportArgs({
    project: blurProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/blur.mp4',
  });
  const blurGraph = blurPlan.args[blurPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(blurGraph.includes('gblur=sigma=5'), '10px 模糊应映射为 sigma 5');
}

// 锐化：sharpen 60 映射 unsharp amount 0.9（亮度 / 色度同量）
{
  const sharpProject = createProject('锐化', 1280, 720, 30);
  const sharpTrack = sharpProject.tracks.find((track) => track.type === 'video')!;
  const sharpClip = createClip({
    kind: 'video',
    name: '锐化画面',
    source: 'C:/media/a.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  sharpClip.filter.sharpen = 60;
  addClip(sharpTrack, sharpClip, 0);
  const sharpPlan = buildExportArgs({
    project: sharpProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/sharp.mp4',
  });
  const sharpGraph = sharpPlan.args[sharpPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(sharpGraph.includes('unsharp=5:5:0.9:5:5:0.9'), '60 锐化应映射 unsharp amount 0.9');
}

// 胶片颗粒：grain 50 映射 noise=alls=50:allf=t 时域噪点
{
  const grainProject = createProject('颗粒', 1280, 720, 30);
  const grainTrack = grainProject.tracks.find((track) => track.type === 'video')!;
  const grainClip = createClip({
    kind: 'video',
    name: '颗粒画面',
    source: 'C:/media/a.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  grainClip.filter.grain = 50;
  addClip(grainTrack, grainClip, 0);
  const grainPlan = buildExportArgs({
    project: grainProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/grain.mp4',
  });
  const grainGraph = grainPlan.args[grainPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(grainGraph.includes('noise=alls=50:allf=t'), '50 颗粒应映射 noise alls 50 时域噪点');
}

// 降噪：denoise 50 映射 hqdn3d 空域 + 时域强度
{
  const denoiseProject = createProject('降噪', 1280, 720, 30);
  const denoiseTrack = denoiseProject.tracks.find((track) => track.type === 'video')!;
  const denoiseClip = createClip({
    kind: 'video',
    name: '降噪画面',
    source: 'C:/media/a.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  denoiseClip.filter.denoise = 50;
  addClip(denoiseTrack, denoiseClip, 0);
  const denoisePlan = buildExportArgs({
    project: denoiseProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/denoise.mp4',
  });
  const denoiseGraph = denoisePlan.args[denoisePlan.args.indexOf('-filter_complex') + 1];
  assert.ok(denoiseGraph.includes('hqdn3d=2:1.5:3:2'), '50 降噪应映射 hqdn3d 空间 2/1.5、时域 3/2');
}

// 降噪：色彩强度独立分调，亮度/色彩两组系数
{
  const chromaProject = createProject('色彩降噪', 1280, 720, 30);
  const chromaTrack = chromaProject.tracks.find((track) => track.type === 'video')!;
  const chromaClip = createClip({
    kind: 'video',
    name: '色彩降噪画面',
    source: 'C:/media/b.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  chromaClip.filter.denoise = 50;
  chromaClip.filter.denoiseChroma = 25;
  addClip(chromaTrack, chromaClip, 0);
  const chromaPlan = buildExportArgs({
    project: chromaProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/denoise-chroma.mp4',
  });
  const chromaGraph = chromaPlan.args[chromaPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(chromaGraph.includes('hqdn3d=2:0.75:3:1'), '色彩降噪独立取值应映射 hqdn3d 色彩通道 0.75/1');
}

// 镜头畸变：k1/k2 档位各自映射径向系数
{
  const lensProject = createProject('镜头畸变', 1280, 720, 30);
  const lensTrack = lensProject.tracks.find((track) => track.type === 'video')!;
  const lensClip = createClip({
    kind: 'video',
    name: '畸变画面',
    source: 'C:/media/lens.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  lensClip.filter.lensDistort = 50;
  lensClip.filter.lensK2 = 50;
  addClip(lensTrack, lensClip, 0);
  const lensPlan = buildExportArgs({
    project: lensProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/lens.mp4',
  });
  const lensGraph = lensPlan.args[lensPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(lensGraph.includes('lenscorrection=cx=0.5:cy=0.5:k1=0.25:k2=0.25:i=1'), 'k1/k2 档位 50 应各自映射 0.25');
}

// 镜头畸变：k1 为 0 时仅 k2 也接入滤镜
{
  const lens2Project = createProject('畸变二次', 1280, 720, 30);
  const lens2Track = lens2Project.tracks.find((track) => track.type === 'video')!;
  const lens2Clip = createClip({
    kind: 'video',
    name: '二次系数画面',
    source: 'C:/media/lens2.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  lens2Clip.filter.lensK2 = 100;
  addClip(lens2Track, lens2Clip, 0);
  const lens2Plan = buildExportArgs({
    project: lens2Project,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/lens2.mp4',
  });
  const lens2Graph = lens2Plan.args[lens2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(lens2Graph.includes('k1=0:k2=0.5'), '仅 k2 满档应接入滤镜且 k2 映射 0.5');
}

// 去块效应：默认 strong 强去块
{
  const dbProject = createProject('去块', 1280, 720, 30);
  const dbTrack = dbProject.tracks.find((track) => track.type === 'video')!;
  const dbClip = createClip({
    kind: 'video',
    name: '去块画面',
    source: 'C:/media/deblock.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  dbClip.filter.deblock = true;
  addClip(dbTrack, dbClip, 0);
  const dbPlan = buildExportArgs({
    project: dbProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/deblock.mp4',
  });
  const dbGraph = dbPlan.args[dbPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(dbGraph.includes('deblock=filter=strong'), '去块默认应走 strong 强去块');
}

// 去块效应：弱档走 weak
{
  const db2Project = createProject('去块弱档', 1280, 720, 30);
  const db2Track = db2Project.tracks.find((track) => track.type === 'video')!;
  const db2Clip = createClip({
    kind: 'video',
    name: '弱档画面',
    source: 'C:/media/deblock2.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  db2Clip.filter.deblock = true;
  db2Clip.filter.deblockWeak = true;
  addClip(db2Track, db2Clip, 0);
  const db2Plan = buildExportArgs({
    project: db2Project,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/deblock2.mp4',
  });
  const db2Graph = db2Plan.args[db2Plan.args.indexOf('-filter_complex') + 1];
  assert.ok(db2Graph.includes('deblock=filter=weak'), '去块弱档应走 weak');
}

// 强降噪：denoiseStrong 叠加 nlmeans 非局部均值降噪
{
  const strongProject = createProject('强降噪', 1280, 720, 30);
  const strongTrack = strongProject.tracks.find((track) => track.type === 'video')!;
  const strongClip = createClip({
    kind: 'video',
    name: '强降噪画面',
    source: 'C:/media/nl.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  strongClip.filter.denoiseStrong = true;
  addClip(strongTrack, strongClip, 0);
  const strongPlan = buildExportArgs({
    project: strongProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/nl.mp4',
  });
  const strongGraph = strongPlan.args[strongPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(strongGraph.includes('nlmeans=s=7:p=1:r=3'), '强降噪应叠加 nlmeans 非局部均值降噪');
}

// bm3d：三维块匹配降噪开关接入 basic 估计模式
{
  const bmProject = createProject('bm3d 降噪', 1280, 720, 30);
  const bmTrack = bmProject.tracks.find((track) => track.type === 'video')!;
  const bmClip = createClip({
    kind: 'video',
    name: 'bm3d 画面',
    source: 'C:/media/bm.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  bmClip.filter.bm3d = true;
  addClip(bmTrack, bmClip, 0);
  const bmPlan = buildExportArgs({
    project: bmProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/bm.mp4',
  });
  const bmGraph = bmPlan.args[bmPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(bmGraph.includes('bm3d=sigma=1:estim=basic'), 'bm3d 应接入 basic 估计模式三维块匹配降噪');
}

// 去色带：deband 开关消除渐变阶梯色带
{
  const debandProject = createProject('去色带', 1280, 720, 30);
  const debandTrack = debandProject.tracks.find((track) => track.type === 'video')!;
  const debandClip = createClip({
    kind: 'video',
    name: '去色带画面',
    source: 'C:/media/deband.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  debandClip.filter.deband = true;
  addClip(debandTrack, debandClip, 0);
  const debandPlan = buildExportArgs({
    project: debandProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/deband.mp4',
  });
  const debandGraph = debandPlan.args[debandPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(debandGraph.includes('deband'), '去色带应接入 deband 滤镜');
}

// 色度降噪：chromanr 开关压制彩色噪点
{
  const chromaProject = createProject('色度降噪', 1280, 720, 30);
  const chromaTrack = chromaProject.tracks.find((track) => track.type === 'video')!;
  const chromaClip = createClip({
    kind: 'video',
    name: '色度降噪画面',
    source: 'C:/media/chroma.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  chromaClip.filter.chromaDenoise = true;
  addClip(chromaTrack, chromaClip, 0);
  const chromaPlan = buildExportArgs({
    project: chromaProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/chroma.mp4',
  });
  const chromaGraph = chromaPlan.args[chromaPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(chromaGraph.includes('chromanr'), '色度降噪应接入 chromanr 滤镜');
}

// 梯度抑制：gradfun 开关去除压缩伪影与色带
{
  const gradProject = createProject('梯度抑制', 1280, 720, 30);
  const gradTrack = gradProject.tracks.find((track) => track.type === 'video')!;
  const gradClip = createClip({
    kind: 'video',
    name: '梯度抑制画面',
    source: 'C:/media/grad.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  gradClip.filter.gradfun = true;
  addClip(gradTrack, gradClip, 0);
  const gradPlan = buildExportArgs({
    project: gradProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/grad.mp4',
  });
  const gradGraph = gradPlan.args[gradPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(gradGraph.includes('gradfun=3.2:20'), '梯度抑制应接入 gradfun 滤镜');
}

// 时域降噪：atadenoise 开关跨帧平滑时序噪点
{
  const tdProject = createProject('时域降噪', 1280, 720, 30);
  const tdTrack = tdProject.tracks.find((track) => track.type === 'video')!;
  const tdClip = createClip({
    kind: 'video',
    name: '时域降噪画面',
    source: 'C:/media/td.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  tdClip.filter.temporalDenoise = true;
  addClip(tdTrack, tdClip, 0);
  const tdPlan = buildExportArgs({
    project: tdProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/td.mp4',
  });
  const tdGraph = tdPlan.args[tdPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(tdGraph.includes('atadenoise'), '时域降噪应接入 atadenoise 滤镜');
}

// 色轮三段冷暖：阴影/中间调/高光分别映射 colorbalance 对应平面
{
  const wheelProject = createProject('色轮', 1280, 720, 30);
  const wheelTrack = wheelProject.tracks.find((track) => track.type === 'video')!;
  const wheelClip = createClip({
    kind: 'video',
    name: '色轮画面',
    source: 'C:/media/wheel.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  wheelClip.filter.balanceShadow = 100;
  wheelClip.filter.balanceMid = -100;
  wheelClip.filter.balanceHighlight = 60;
  addClip(wheelTrack, wheelClip, 0);
  const wheelPlan = buildExportArgs({
    project: wheelProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/wheel.mp4',
  });
  const wheelGraph = wheelPlan.args[wheelPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(wheelGraph.includes('colorbalance='), '三段冷暖应接入 colorbalance');
  assert.ok(wheelGraph.includes('rs=') && wheelGraph.includes('bs='), '阴影冷暖应映射 rs/bs');
  assert.ok(wheelGraph.includes('rm=') && wheelGraph.includes('bm='), '中间调冷暖应映射 rm/bm');
  assert.ok(wheelGraph.includes('rh=') && wheelGraph.includes('bh='), '高光冷暖应映射 rh/bh');
}

// 色相旋转：hue 角度映射 hue=h=<度>
{
  const hueProject = createProject('色相', 1280, 720, 30);
  const hueTrack = hueProject.tracks.find((track) => track.type === 'video')!;
  const hueClip = createClip({
    kind: 'video',
    name: '色相画面',
    source: 'C:/media/hue.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  hueClip.filter.hue = 90;
  addClip(hueTrack, hueClip, 0);
  const huePlan = buildExportArgs({
    project: hueProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/hue.mp4',
  });
  const hueGraph = huePlan.args[huePlan.args.indexOf('-filter_complex') + 1];
  assert.ok(hueGraph.includes('hue=h=90'), '色相旋转应映射 hue=h=角度');
}

// HSL 定向调色：选色组映射 huesaturation colors + saturation/intensity
{
  const hslProject = createProject('HSL 定向', 1280, 720, 30);
  const hslTrack = hslProject.tracks.find((track) => track.type === 'video')!;
  const hslClip = createClip({
    kind: 'video',
    name: 'HSL 画面',
    source: 'C:/media/hsl.mp4',
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  hslClip.filter.hslColor = 'r';
  hslClip.filter.hslSaturation = 60;
  hslClip.filter.hslLightness = -30;
  addClip(hslTrack, hslClip, 0);
  const hslPlan = buildExportArgs({
    project: hslProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/hsl.mp4',
  });
  const hslGraph = hslPlan.args[hslPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(hslGraph.includes('huesaturation=colors=r'), '定向调色应映射 colors 色组');
  assert.ok(hslGraph.includes('saturation=0.6'), '定向饱和度应映射 saturation');
  assert.ok(hslGraph.includes('intensity=-0.3'), '定向明度应映射 intensity');
}

// 故障：glitch 50 映射 rgbashift 红蓝通道错位（水平 10px、垂直 5px）
{
  const glitchProject = createProject('故障', 1280, 720, 30);
  const glitchTrack = glitchProject.tracks.find((track) => track.type === 'video')!;
  const glitchClip = createClip({
    kind: 'video',
    name: '故障画面',
    source: 'C:/media/a.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  glitchClip.filter.glitch = 50;
  addClip(glitchTrack, glitchClip, 0);
  const glitchPlan = buildExportArgs({
    project: glitchProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/glitch.mp4',
  });
  const glitchGraph = glitchPlan.args[glitchPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(glitchGraph.includes('rgbashift=rh=10:rv=5:bh=-10:bv=-5'), '50 故障应映射 rgbashift 通道错位');
}

// 暗角：vignette 50 映射 angle=0.55（强度越大 angle 越小、暗角越重）
{
  const vigProject = createProject('暗角', 1280, 720, 30);
  const vigTrack = vigProject.tracks.find((track) => track.type === 'video')!;
  const vigClip = createClip({
    kind: 'video',
    name: '暗角画面',
    source: 'C:/media/a.mp4',
    sourceDuration: 6,
    duration: 6,
    start: 0,
    hasAudio: false,
  });
  vigClip.filter.vignette = 50;
  addClip(vigTrack, vigClip, 0);
  const vigPlan = buildExportArgs({
    project: vigProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/vignette.mp4',
  });
  const vigGraph = vigPlan.args[vigPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(vigGraph.includes('vignette=angle=0.55'), '50 暗角应映射 vignette angle 0.55');
}

// 发光外光晕：叠加轨片段分叉光晕支路（split + gblur 提亮），先叠光晕再叠原片
{
  const glowProject = createProject('发光', 1280, 720, 30);
  const glowTrack = glowProject.tracks.find((track) => track.type === 'overlay')!;
  const glowClip = createClip({
    kind: 'image',
    name: '发光图层',
    source: 'C:/media/logo.png',
    duration: 4,
    start: 1,
  });
  glowClip.filter.glow = 60;
  addClip(glowTrack, glowClip, 1);
  const glowPlan = buildExportArgs({
    project: glowProject,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: 'C:/out/glow.mp4',
  });
  const glowGraph = glowPlan.args[glowPlan.args.indexOf('-filter_complex') + 1];
  assert.ok(glowGraph.includes('split['), '发光片段应分叉光晕支路');
  assert.ok(glowGraph.includes('gblur=sigma=6'), '60 发光应映射 gblur sigma 6');
  assert.ok(glowGraph.includes('eq=brightness=0.3'), '光晕支路应提亮 0.3');
  assert.ok((glowGraph.match(/overlay=x=/g) ?? []).length >= 2, '光晕 + 原片应两次叠加');
}

// MOV / MKV 复用 H.264 + AAC；MOV 写 faststart，MKV 不写
for (const [format, expectFaststart] of [['mov', true], ['mkv', false]] as const) {
  const plan = buildExportArgs({
    project,
    format,
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: `C:/out/${format}.${format}`,
  });
  assert.ok(plan.args.includes('libx264'), `${format} 应使用 H.264 编码`);
  assert.equal(plan.args.includes('+faststart'), expectFaststart, `${format} faststart 标记应符合预期`);
}

const mp3 = buildExportArgs({
  project,
  format: 'mp3',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/test.mp3',
});
assert.ok(mp3.args.includes('libmp3lame'), '音频导出应为 mp3 编码');
assert.ok(!mp3.args.includes('libx264'), 'mp3 导出不该有视频编码');
assert.ok(mp3.args.indexOf('-map') >= 0);
const wav = buildExportArgs({
  project,
  format: 'wav',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/test.wav',
});
assert.ok(wav.args.includes('pcm_s16le'), 'WAV 导出应为 PCM 编码');
assert.ok(!wav.args.includes('libx264'), 'WAV 导出不该有视频编码');
const flac = buildExportArgs({
  project,
  format: 'flac',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/test.flac',
});
assert.ok(flac.args.includes('flac'), 'FLAC 导出应为 flac 编码');
assert.ok(!flac.args.includes('libx264'), 'FLAC 导出不该有视频编码');
assert.ok(flac.args.indexOf('-map') >= 0);

const still = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: 'C:/out/frame.png',
  stillAt: 2.5,
});
const stillGraph = still.args[still.args.indexOf('-filter_complex') + 1];
assert.ok(stillGraph.includes('trim=start=2.5'), '当前帧应按时间点截取');
assert.ok(still.args.includes('-frames:v'), '当前帧应只输出一帧');
assert.ok(still.args.includes('image2'), '当前帧应输出图片');

// 拼接点音频交叉淡化：前一段裁剪后仍有余量时，音频延长并淡出，后一段淡入
{
  const p = createProject('crossfade', 640, 360, 30);
  const vTrack = p.tracks.find((track) => track.type === 'video')!;
  const a = createClip({
    kind: 'video',
    name: 'A',
    source: 'C:/media/a.mp4',
    sourceDuration: 4,
    duration: 3,
    start: 0,
    hasAudio: true,
  });
  a.outPoint = 3;
  const b = createClip({
    kind: 'video',
    name: 'B',
    source: 'C:/media/b.mp4',
    sourceDuration: 4,
    duration: 3,
    start: 3,
    hasAudio: true,
  });
  b.transition = { kind: 'dissolve', duration: 0.8 };
  addClip(vTrack, a, 0);
  addClip(vTrack, b, 3);
  const plan = buildExportArgs({
    project: p,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: 'C:/out/crossfade.mp4',
  });
  const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.ok(graph.includes('atrim=start=0:end=3.8'), '前一段音频应延长到转场结束');
  assert.ok(graph.includes('acrossfade=d=0.8'), '配对音频应走 acrossfade 交叉淡化串联');
}

// 片段级入场 / 出场动画预设
{
  const animClip = createClip({ kind: 'image', name: 'anim', duration: 5, start: 0 });
  animClip.transform.scale = 1;
  animClip.transform.opacity = 1;
  const size = { width: 1280, height: 720 };

  // 缩放进入 + 缩放退出：首尾缩放 0.6、透明度 0，基准态居中，缓动 easeOut/easeIn
  const zoom = applyAnimation(animClip, 'zoomIn', 'zoomOut', size);
  assert.equal(zoom.keyframes.length, 4, '入场+出场运动应生成四个关键帧');
  assert.equal(zoom.keyframes[0].time, 0, '首帧在片段起点');
  assert.equal(zoom.keyframes[0].scale, 0.6, '缩放进入起始应为基准的 0.6');
  assert.equal(zoom.keyframes[0].opacity, 0, '缩放进入起始应透明');
  assert.equal(zoom.keyframes[0].easing, 'easeOut', '入场段应 easeOut');
  assert.equal(zoom.keyframes[3].time, 5, '末帧在片段终点');
  assert.equal(zoom.keyframes[3].scale, 0.6, '缩放退出终点应为基准的 0.6');
  assert.equal(zoom.keyframes[3].opacity, 0, '缩放退出终点应透明');
  assert.equal(zoom.keyframes[3].easing, 'easeIn', '出场段应 easeIn');

  // 左滑入：起始 x 左移画幅 15%（-192）
  const slide = applyAnimation(animClip, 'slideLeft', 'none', size);
  assert.equal(slide.keyframes.length, 2, '单侧滑动应生成两个关键帧');
  assert.ok(Math.abs(slide.keyframes[0].x - (-192)) < 1e-3, '左滑入起始 x 应为 -192');

  // 淡入淡出：只写 fadeIn/fadeOut，不进关键帧
  const fade = applyAnimation(animClip, 'fade', 'fade', size);
  assert.equal(fade.keyframes.length, 0, '淡入淡出不应写位置关键帧');
  assert.ok(Math.abs(fade.fadeIn - 0.35) < 1e-3, '淡入时长应为 0.35s');
  assert.ok(Math.abs(fade.fadeOut - 0.35) < 1e-3, '淡出时长应为 0.35s');

  // 无预设：空补丁
  const none = applyAnimation(animClip, 'none', 'none', size);
  assert.equal(none.keyframes.length, 0, '无预设不应生成关键帧');
  assert.equal(none.fadeIn, 0, '无预设不应有淡入');
  assert.equal(none.fadeOut, 0, '无预设不应有淡出');
}

// 转格式参数构造
{
  const videoProbe = { duration: 2, width: 1280, height: 720, hasVideo: true, hasAudio: true };
  const audioProbe = { duration: 2, width: 0, height: 0, hasVideo: false, hasAudio: true };

  const mp4 = buildConvertArgs('in.mov', 'out.mp4', 'mp4', videoProbe);
  assert.ok(mp4.includes('libx264'), 'MP4 视频应使用 libx264');
  assert.ok(mp4.includes('aac'), 'MP4 音频应使用 aac');
  assert.ok(mp4.includes('+faststart'), 'MP4 应写 faststart');
  assert.ok(mp4.includes('yuv420p'), 'MP4 应为 yuv420p');

  const webm = buildConvertArgs('in.mp4', 'out.webm', 'webm', videoProbe);
  assert.ok(webm.includes('libvpx-vp9'), 'WebM 应使用 VP9');
  assert.ok(webm.includes('libopus'), 'WebM 音频应使用 Opus');

  const mp3 = buildConvertArgs('in.wav', 'out.mp3', 'mp3', audioProbe);
  assert.ok(mp3.includes('-vn'), 'MP3 应丢弃视频流');
  assert.ok(mp3.includes('libmp3lame'), 'MP3 应使用 lame');

  const wav = buildConvertArgs('in.mp3', 'out.wav', 'wav', audioProbe);
  assert.ok(wav.includes('pcm_s16le'), 'WAV 应为 PCM 16bit');

  const flac = buildConvertArgs('in.wav', 'out.flac', 'flac', audioProbe);
  assert.ok(flac.includes('flac'), 'FLAC 应使用 flac 编码器');

  const noVideo = buildConvertArgs('in.aac', 'out.mp4', 'mp4', audioProbe);
  assert.ok(noVideo.includes('-vn'), '无视频流输入转视频容器应丢弃视频流');
}

// 缩略图网格参数：4 列 × 8 帧，6s 视频均匀抽帧
{
  const args = buildThumbArgs('in.mp4', 'out_strip.jpg', { cols: 4, frames: 8, thumbW: 320, duration: 6 });
  const vf = args[args.indexOf('-vf') + 1];
  assert.ok(vf.includes('fps=1/0.75'), '间隔应为时长/帧数=0.75s');
  assert.ok(vf.includes('scale=320:-1'), '单帧宽度应为 320');
  assert.ok(vf.includes('tile=4x2'), '网格应为 4 列 2 行');
  assert.ok(args.includes('-frames:v') && args[args.indexOf('-frames:v') + 1] === '1', '只输出单张图');
}

console.log('导出参数自测通过');

const ffmpeg = process.env.OKVIDEO_FFMPEG;
if (ffmpeg) {
  const { textImages: _ignored, ...rest } = { textImages };
  assert.ok(rest);
  console.log(`OKVIDEO_FFMPEG 已设置，可手动用以下参数验证：\n${ffmpeg} ${mp4.args.join(' ')}`);
} else {
  const probe = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
  console.log(
    probe.error
      ? '本脚本只验证参数结构；真实渲染请跑 npm run test:export:real（使用内置 ffmpeg）。'
      : '检测到系统 ffmpeg；真实渲染请跑 npm run test:export:real（优先使用内置 ffmpeg）。',
  );
}
