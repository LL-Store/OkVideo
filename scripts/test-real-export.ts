/**
 * 真实导出验证：用安装包内置的 ffmpeg 真跑一遍 MP4 与 MP3 导出。
 *
 *   npm run ffmpeg:fetch        # 先准备内置二进制
 *   npm run test:export:real    # 再跑本脚本
 *
 * 与 test-export-args 的区别：这里会真正编码文件，并用 ffprobe 读回编码、
 * 时长、音轨，确认「纯色片段 + 音频 + 切割时间」这条链路可用。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildExportArgs } from '../src/export/buildCommand.ts';
import { buildMergeArgs, type MergeMeta } from '../src/export/mergeArgs.ts';
import { buildConvertArgs } from '../src/export/convertArgs.ts';
import { buildThumbArgs } from '../src/export/thumbArgs.ts';
import { planSegments, sliceProject } from '../src/export/segment.ts';
import { createClip, createProject, defaultText } from '../src/constants.ts';
import { addClip } from '../src/timeline/ops.ts';
import { applyAnimation } from '../src/timeline/animation.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.platform === 'win32' ? '.exe' : '';
const folder =
  process.platform === 'win32'
    ? 'windows-x64'
    : process.platform === 'darwin'
      ? `macos-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
      : `linux-${process.arch === 'arm64' ? 'arm64' : 'x64'}`;
const toolDir = path.join(projectRoot, 'src-tauri', 'resources', 'ffmpeg', folder);
const ffmpeg = path.join(toolDir, `ffmpeg${exe}`);
const ffprobe = path.join(toolDir, `ffprobe${exe}`);

if (!fs.existsSync(ffmpeg) || !fs.existsSync(ffprobe)) {
  console.error(`找不到内置 ffmpeg：${toolDir}\n请先运行 npm run ffmpeg:fetch`);
  process.exit(1);
}

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'okvideo-export-'));
console.log(`临时目录：${workDir}`);

function run(args: string[], label: string): string {
  const result = spawnSync(ffmpeg, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error(result.stderr?.slice(-2000));
    throw new Error(`${label} 失败（退出码 ${result.status}）`);
  }
  return result.stderr ?? '';
}

function probe(file: string): {
  format: string;
  duration: number;
  codecs: string[];
} {
  const result = spawnSync(
    ffprobe,
    [
      '-v',
      'error',
      '-show_entries',
      'format=format_name,duration',
      '-show_entries',
      'stream=codec_type,codec_name',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) throw new Error(`ffprobe 读取失败：${result.stderr}`);
  const data = JSON.parse(result.stdout) as {
    format: { format_name: string; duration: string };
    streams: { codec_type: string; codec_name: string }[];
  };
  return {
    format: data.format.format_name,
    duration: Number(data.format.duration),
    codecs: data.streams.map((stream) => `${stream.codec_type}:${stream.codec_name}`),
  };
}

// 1. 先用内置 ffmpeg 造一段 3 秒正弦波，作为音频素材
const tone = path.join(workDir, 'tone.wav');
run(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', tone], '生成测试音频');
assert.ok(fs.statSync(tone).size > 0, '测试音频应生成');

// 2. 两个纯色片段拼接 + 一段音频，覆盖「拼接 / 混合 / 时间对齐」
const project = createProject('真实导出', 1280, 720, 30);
const videoTrack = project.tracks.find((track) => track.type === 'video')!;
const audioTrack = project.tracks.find((track) => track.type === 'audio')!;

addClip(
  videoTrack,
  createClip({ kind: 'color', name: '蓝场', color: '#102030', duration: 3, start: 0 }),
  0,
);
addClip(
  videoTrack,
  createClip({ kind: 'color', name: '绿场', color: '#204030', duration: 2, start: 3 }),
  3,
);
addClip(
  audioTrack,
  createClip({
    kind: 'audio',
    name: '正弦波',
    source: tone,
    sourceDuration: 3,
    duration: 3,
    start: 0,
    hasAudio: true,
  }),
  0,
);

const mp4Path = path.join(workDir, 'out.mp4');
const mp4Plan = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: mp4Path,
  quality: { crf: 18, preset: 'slow', audioBitrate: 256 },
});
assert.ok(mp4Plan.args.includes('slow'), 'MP4 质量档 preset 未生效');
assert.ok(
  mp4Plan.args[mp4Plan.args.indexOf('-crf') + 1] === '18',
  'MP4 质量档 CRF 未生效',
);
assert.ok(mp4Plan.args.includes('yuv420p'), 'MP4 像素格式未生效');
assert.ok(mp4Plan.args.includes('256k'), 'MP4 音频码率未生效');
const nvencPlan = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: path.join(workDir, 'nvenc.mp4'),
  quality: { crf: 18, preset: 'slow', audioBitrate: 256, encoder: 'nvenc' },
});
assert.ok(nvencPlan.args.includes('h264_nvenc'), 'NVENC 编码器未生效');
assert.ok(nvencPlan.args.includes('p5'), 'NVENC preset 映射错误');
assert.ok(nvencPlan.args.join(' ').includes('-cq 18'), 'NVENC 质量参数错误');
run(mp4Plan.args, 'MP4 导出');

const mp4 = probe(mp4Path);
assert.ok(fs.statSync(mp4Path).size > 20000, `MP4 体积异常：${fs.statSync(mp4Path).size}`);
assert.ok(mp4.format.includes('mp4'), `MP4 容器应为 mp4，实际 ${mp4.format}`);
assert.ok(Math.abs(mp4.duration - 5) < 0.35, `MP4 时长应约 5s，实际 ${mp4.duration}`);
assert.ok(mp4.codecs.includes('video:h264'), `MP4 应为 h264，实际 ${mp4.codecs.join(',')}`);
assert.ok(mp4.codecs.some((codec) => codec.startsWith('audio:')), 'MP4 应含音轨');
console.log(`MP4 通过：${(fs.statSync(mp4Path).size / 1024).toFixed(0)} KB，${mp4.duration.toFixed(2)}s，${mp4.codecs.join(' / ')}`);

// 2.1 GIF：同一时间线走调色板量化路径，只保留画面
const gifPath = path.join(workDir, 'out.gif');
const gifPlan = buildExportArgs({
  project,
  format: 'gif',
  width: 1280,
  height: 720,
  fps: 12,
  outputPath: gifPath,
});
run(gifPlan.args, 'GIF 导出');

const gif = probe(gifPath);
assert.ok(fs.statSync(gifPath).size > 1000, `GIF 体积异常：${fs.statSync(gifPath).size}`);
assert.ok(gif.format.includes('gif'), `GIF 容器应为 gif，实际 ${gif.format}`);
assert.ok(Math.abs(gif.duration - 5) < 0.5, `GIF 时长应约 5s，实际 ${gif.duration}`);
assert.ok(!gif.codecs.some((codec) => codec.startsWith('audio:')), 'GIF 不应含音频流');
console.log(`GIF 通过：${(fs.statSync(gifPath).size / 1024).toFixed(0)} KB，${gif.duration.toFixed(2)}s，${gif.codecs.join(' / ')}`);

// 2.2 GIF 区间：只导出 1.2s–3.0s，长度约 1.8s；同时验证循环次数参数
const gifRangePath = path.join(workDir, 'out-range.gif');
const gifRangePlan = buildExportArgs({
  project,
  format: 'gif',
  width: 640,
  height: 360,
  fps: 12,
  outputPath: gifRangePath,
  gif: { start: 1.2, end: 3, loop: 2 },
});
run(gifRangePlan.args, 'GIF 区间导出');

const gifRange = probe(gifRangePath);
assert.ok(
  Math.abs(gifRange.duration - 1.8) < 0.35,
  `GIF 区间时长应约 1.8s，实际 ${gifRange.duration}`,
);
assert.ok(
  gifRangePlan.args.includes('-loop') && gifRangePlan.args[gifRangePlan.args.indexOf('-loop') + 1] === '2',
  'GIF 区间导出应写入循环次数 2',
);
console.log(`GIF 区间通过：${(fs.statSync(gifRangePath).size / 1024).toFixed(0)} KB，${gifRange.duration.toFixed(2)}s`);

// 3. 只保留声音：同一时间线导出 MP3
const mp3Path = path.join(workDir, 'out.mp3');
const mp3Plan = buildExportArgs({
  project,
  format: 'mp3',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: mp3Path,
});
run(mp3Plan.args, 'MP3 导出');

const mp3 = probe(mp3Path);
assert.ok(fs.statSync(mp3Path).size > 10000, `MP3 体积异常：${fs.statSync(mp3Path).size}`);
assert.ok(mp3.format.includes('mp3'), `MP3 容器应为 mp3，实际 ${mp3.format}`);
assert.ok(
  Math.abs(mp3.duration - 5) < 0.35,
  `MP3 时长应等于工程时长约 5s（音频轨仅 3s，尾部补静音），实际 ${mp3.duration}`,
);
assert.ok(mp3.codecs.includes('audio:mp3'), `MP3 应为 mp3，实际 ${mp3.codecs.join(',')}`);
assert.ok(!mp3.codecs.some((codec) => codec.startsWith('video:')), 'MP3 不应含视频流');
console.log(`MP3 通过：${(fs.statSync(mp3Path).size / 1024).toFixed(0)} KB，${mp3.duration.toFixed(2)}s，${mp3.codecs.join(' / ')}`);

// 3.1 WAV：PCM 立体声，时长与工程一致
const wavPath = path.join(workDir, 'out.wav');
const wavPlan = buildExportArgs({
  project,
  format: 'wav',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: wavPath,
});
run(wavPlan.args, 'WAV 导出');
const wav = probe(wavPath);
assert.ok(fs.statSync(wavPath).size > 10000, `WAV 体积异常：${fs.statSync(wavPath).size}`);
assert.ok(Math.abs(wav.duration - 5) < 0.35, `WAV 时长应约 5s，实际 ${wav.duration}`);
assert.ok(wav.codecs.includes('audio:pcm_s16le'), `WAV 应为 PCM，实际 ${wav.codecs.join(',')}`);
assert.ok(!wav.codecs.some((codec) => codec.startsWith('video:')), 'WAV 不应含视频流');
console.log(`WAV 通过：${(fs.statSync(wavPath).size / 1024).toFixed(0)} KB，${wav.duration.toFixed(2)}s，${wav.codecs.join(' / ')}`);

// 3.2 FLAC：无损压缩立体声，时长与工程一致
const flacPath = path.join(workDir, 'out.flac');
const flacPlan = buildExportArgs({
  project,
  format: 'flac',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: flacPath,
});
run(flacPlan.args, 'FLAC 导出');
const flac = probe(flacPath);
assert.ok(fs.statSync(flacPath).size > 5000, `FLAC 体积异常：${fs.statSync(flacPath).size}`);
assert.ok(Math.abs(flac.duration - 5) < 0.35, `FLAC 时长应约 5s，实际 ${flac.duration}`);
assert.ok(flac.codecs.includes('audio:flac'), `FLAC 应为 flac，实际 ${flac.codecs.join(',')}`);
assert.ok(!flac.codecs.some((codec) => codec.startsWith('video:')), 'FLAC 不应含视频流');
console.log(`FLAC 通过：${(fs.statSync(flacPath).size / 1024).toFixed(0)} KB，${flac.duration.toFixed(2)}s，${flac.codecs.join(' / ')}`);

// 3.2 升降调：+4 半音变调不变速，成片时长仍等于工程时长
{
  const pitchProject = createProject('升降调', 1280, 720, 30);
  const pitchAudio = pitchProject.tracks.find((track) => track.type === 'audio')!;
  const pitchClip = createClip({
    kind: 'audio', name: '升调', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  pitchClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 4 };
  addClip(pitchAudio, pitchClip, 0);
  const pitchPath = path.join(workDir, 'pitch.mp3');
  const pitchPlan = buildExportArgs({
    project: pitchProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: pitchPath,
  });
  assert.ok(pitchPlan.args.join(' ').includes('asetrate='), '升降调应含 asetrate 链');
  run(pitchPlan.args, '升降调导出');
  const pitchResult = probe(pitchPath);
  assert.ok(Math.abs(pitchResult.duration - 2) < 0.3, `升降调成片时长应约 2s（不变速），实际 ${pitchResult.duration}`);
  console.log(`升降调通过：${(fs.statSync(pitchPath).size / 1024).toFixed(0)} KB，${pitchResult.duration.toFixed(2)}s，+4 半音`);
}

// 3.2b 升降调小数半音：+4.5 半音变调不变速，成片时长仍约 2s
{
  const centsProject = createProject('音分微调', 1280, 720, 30);
  const centsAudio = centsProject.tracks.find((track) => track.type === 'audio')!;
  const centsClip = createClip({
    kind: 'audio', name: '微调', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  centsClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 4.5 };
  addClip(centsAudio, centsClip, 0);
  const centsPath = path.join(workDir, 'cents.mp3');
  const centsPlan = buildExportArgs({
    project: centsProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: centsPath,
  });
  assert.ok(centsPlan.args.join(' ').includes('asetrate=57190.6'), '4.5 半音应抬采样率到 57190.6');
  run(centsPlan.args, '音分微调导出');
  const centsResult = probe(centsPath);
  assert.ok(Math.abs(centsResult.duration - 2) < 0.3, `音分微调成片时长应约 2s（不变速），实际 ${centsResult.duration}`);
  console.log(`音分微调通过：${(fs.statSync(centsPath).size / 1024).toFixed(0)} KB，${centsResult.duration.toFixed(2)}s，+4.5 半音`);
}

// 3.2c 低切 / 高切：highpass 80Hz、lowpass 12000Hz 真实渲染
{
  const bandProject = createProject('高低切', 1280, 720, 30);
  const bandAudio = bandProject.tracks.find((track) => track.type === 'audio')!;
  const bandClip = createClip({
    kind: 'audio', name: '滤波音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  bandClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, highpass: 80, lowpass: 12000 };
  addClip(bandAudio, bandClip, 0);
  const bandPath = path.join(workDir, 'band.mp3');
  const bandPlan = buildExportArgs({
    project: bandProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: bandPath,
  });
  assert.ok(bandPlan.args.join(' ').includes('highpass=f=80'), '低切应接 highpass 80Hz');
  assert.ok(bandPlan.args.join(' ').includes('lowpass=f=12000'), '高切应接 lowpass 12000Hz');
  run(bandPlan.args, '高低切导出');
  const bandResult = probe(bandPath);
  assert.ok(Math.abs(bandResult.duration - 2) < 0.3, `高低切成片时长应约 2s，实际 ${bandResult.duration}`);
  console.log(`高低切通过：${(fs.statSync(bandPath).size / 1024).toFixed(0)} KB，${bandResult.duration.toFixed(2)}s，低切 80Hz / 高切 12000Hz`);
}

// 3.2c1 带通 / 带阻：bandpass 1000Hz、bandreject 3000Hz 真实渲染
{
  const bpProject = createProject('带通带阻', 1280, 720, 30);
  const bpAudio = bpProject.tracks.find((track) => track.type === 'audio')!;
  const bpClip = createClip({
    kind: 'audio', name: '频段滤波音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  bpClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, bandpass: 1000, bandreject: 3000 };
  addClip(bpAudio, bpClip, 0);
  const bpPath = path.join(workDir, 'bandpass.mp3');
  const bpPlan = buildExportArgs({
    project: bpProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: bpPath,
  });
  const bpArgs = bpPlan.args.join(' ');
  assert.ok(bpArgs.includes('bandpass=f=1000'), '带通应接 bandpass 1000Hz');
  assert.ok(bpArgs.includes('bandreject=f=3000'), '带阻应接 bandreject 3000Hz');
  run(bpPlan.args, '带通带阻导出');
  const bpResult = probe(bpPath);
  assert.ok(Math.abs(bpResult.duration - 2) < 0.3, `带通带阻成片时长应约 2s，实际 ${bpResult.duration}`);
  console.log(`带通带阻通过：${(fs.statSync(bpPath).size / 1024).toFixed(0)} KB，${bpResult.duration.toFixed(2)}s，带通 1000Hz / 带阻 3000Hz`);
}

// 3.2c2 限幅器：limiter 60 经 alimiter 真实渲染，防爆音削波
{
  const limProject = createProject('限幅器', 1280, 720, 30);
  const limAudio = limProject.tracks.find((track) => track.type === 'audio')!;
  const limClip = createClip({
    kind: 'audio', name: '限幅音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  limClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, limiter: 60 };
  addClip(limAudio, limClip, 0);
  const limPath = path.join(workDir, 'limiter.mp3');
  const limPlan = buildExportArgs({
    project: limProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: limPath,
  });
  assert.ok(limPlan.args.join(' ').includes('alimiter=limit='), '限幅器应接入 alimiter');
  run(limPlan.args, '限幅器导出');
  const limResult = probe(limPath);
  assert.ok(Math.abs(limResult.duration - 2) < 0.3, `限幅器成片时长应约 2s，实际 ${limResult.duration}`);
  console.log(`限幅器通过：${(fs.statSync(limPath).size / 1024).toFixed(0)} KB，${limResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c3 噪声门：gate 60 经 agate 真实渲染，压制低于阈值的底噪
{
  const gateProject = createProject('噪声门', 1280, 720, 30);
  const gateAudio = gateProject.tracks.find((track) => track.type === 'audio')!;
  const gateClip = createClip({
    kind: 'audio', name: '噪声门音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  gateClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, gate: 60 };
  addClip(gateAudio, gateClip, 0);
  const gatePath = path.join(workDir, 'gate.mp3');
  const gatePlan = buildExportArgs({
    project: gateProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: gatePath,
  });
  assert.ok(gatePlan.args.join(' ').includes('agate=threshold='), '噪声门应接入 agate');
  run(gatePlan.args, '噪声门导出');
  const gateResult = probe(gatePath);
  assert.ok(Math.abs(gateResult.duration - 2) < 0.3, `噪声门成片时长应约 2s，实际 ${gateResult.duration}`);
  console.log(`噪声门通过：${(fs.statSync(gatePath).size / 1024).toFixed(0)} KB，${gateResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c4 均值降噪：anlmdn 60 经 anlmdn 叠加在 FFT 降噪后真实渲染
{
  const nlmProject = createProject('均值降噪', 1280, 720, 30);
  const nlmAudio = nlmProject.tracks.find((track) => track.type === 'audio')!;
  const nlmClip = createClip({
    kind: 'audio', name: '均值降噪音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  nlmClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, anlmdn: 60 };
  addClip(nlmAudio, nlmClip, 0);
  const nlmPath = path.join(workDir, 'anlmdn.mp3');
  const nlmPlan = buildExportArgs({
    project: nlmProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: nlmPath,
  });
  assert.ok(nlmPlan.args.join(' ').includes('anlmdn=s='), '均值降噪应接入 anlmdn');
  run(nlmPlan.args, '均值降噪导出');
  const nlmResult = probe(nlmPath);
  assert.ok(Math.abs(nlmResult.duration - 2) < 0.3, `均值降噪成片时长应约 2s，实际 ${nlmResult.duration}`);
  console.log(`均值降噪通过：${(fs.statSync(nlmPath).size / 1024).toFixed(0)} KB，${nlmResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c5 削波修复：declip 开关经 adeclip 真实渲染
{
  const dcProject = createProject('削波修复', 1280, 720, 30);
  const dcAudio = dcProject.tracks.find((track) => track.type === 'audio')!;
  const dcClip = createClip({
    kind: 'audio', name: '削波音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  dcClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, declip: true };
  addClip(dcAudio, dcClip, 0);
  const dcPath = path.join(workDir, 'declip.mp3');
  const dcPlan = buildExportArgs({
    project: dcProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: dcPath,
  });
  assert.ok(dcPlan.args.join(' ').includes('adeclip='), '削波修复应接入 adeclip');
  run(dcPlan.args, '削波修复导出');
  const dcResult = probe(dcPath);
  assert.ok(Math.abs(dcResult.duration - 2) < 0.3, `削波修复成片时长应约 2s，实际 ${dcResult.duration}`);
  console.log(`削波修复通过：${(fs.statSync(dcPath).size / 1024).toFixed(0)} KB，${dcResult.duration.toFixed(2)}s`);
}

// 3.2c6 脉冲去噪：declick 开关经 adeclick 真实渲染
{
  const pkProject = createProject('脉冲去噪', 1280, 720, 30);
  const pkAudio = pkProject.tracks.find((track) => track.type === 'audio')!;
  const pkClip = createClip({
    kind: 'audio', name: '脉冲音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  pkClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, declick: true };
  addClip(pkAudio, pkClip, 0);
  const pkPath = path.join(workDir, 'declick.mp3');
  const pkPlan = buildExportArgs({
    project: pkProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: pkPath,
  });
  assert.ok(pkPlan.args.join(' ').includes('adeclick='), '脉冲去噪应接入 adeclick');
  run(pkPlan.args, '脉冲去噪导出');
  const pkResult = probe(pkPath);
  assert.ok(Math.abs(pkResult.duration - 2) < 0.3, `脉冲去噪成片时长应约 2s，实际 ${pkResult.duration}`);
  console.log(`脉冲去噪通过：${(fs.statSync(pkPath).size / 1024).toFixed(0)} KB，${pkResult.duration.toFixed(2)}s`);
}

// 3.2c7 立体声拓宽：stereoWiden 经 extrastereo 真实渲染
{
  const swProject = createProject('立体声拓宽', 1280, 720, 30);
  const swAudio = swProject.tracks.find((track) => track.type === 'audio')!;
  const swClip = createClip({
    kind: 'audio', name: '拓宽音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  swClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, stereoWiden: 60 };
  addClip(swAudio, swClip, 0);
  const swPath = path.join(workDir, 'stereo-widen.mp3');
  const swPlan = buildExportArgs({
    project: swProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: swPath,
  });
  assert.ok(swPlan.args.join(' ').includes('extrastereo='), '立体声拓宽应接入 extrastereo');
  run(swPlan.args, '立体声拓宽导出');
  const swResult = probe(swPath);
  assert.ok(Math.abs(swResult.duration - 2) < 0.3, `立体声拓宽成片时长应约 2s，实际 ${swResult.duration}`);
  console.log(`立体声拓宽通过：${(fs.statSync(swPath).size / 1024).toFixed(0)} KB，${swResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c8 镶边特效：flanger 强度经 flanger 真实渲染
{
  const flProject = createProject('镶边特效', 1280, 720, 30);
  const flAudio = flProject.tracks.find((track) => track.type === 'audio')!;
  const flClip = createClip({
    kind: 'audio', name: '镶边音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  flClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, flanger: 60 };
  addClip(flAudio, flClip, 0);
  const flPath = path.join(workDir, 'flanger.mp3');
  const flPlan = buildExportArgs({
    project: flProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: flPath,
  });
  assert.ok(flPlan.args.join(' ').includes('flanger='), '镶边应接入 flanger');
  run(flPlan.args, '镶边特效导出');
  const flResult = probe(flPath);
  assert.ok(Math.abs(flResult.duration - 2) < 0.3, `镶边成片时长应约 2s，实际 ${flResult.duration}`);
  console.log(`镶边特效通过：${(fs.statSync(flPath).size / 1024).toFixed(0)} KB，${flResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c9 低/高频搁架：bass/treble 经 bass/treble 滤镜真实渲染
{
  const btProject = createProject('搁架提升', 1280, 720, 30);
  const btAudio = btProject.tracks.find((track) => track.type === 'audio')!;
  const btClip = createClip({
    kind: 'audio', name: '搁架音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  btClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, bass: 4, treble: -3 };
  addClip(btAudio, btClip, 0);
  const btPath = path.join(workDir, 'bass-treble.mp3');
  const btPlan = buildExportArgs({
    project: btProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: btPath,
  });
  const btArgs = btPlan.args.join(' ');
  assert.ok(btArgs.includes('bass='), '低频搁架应接入 bass');
  assert.ok(btArgs.includes('treble='), '高频搁架应接入 treble');
  run(btPlan.args, '搁架提升导出');
  const btResult = probe(btPath);
  assert.ok(Math.abs(btResult.duration - 2) < 0.3, `搁架成片时长应约 2s，实际 ${btResult.duration}`);
  console.log(`搁架提升通过：${(fs.statSync(btPath).size / 1024).toFixed(0)} KB，${btResult.duration.toFixed(2)}s`);
}

// 3.2c10 小波降噪：wavet 强度经 afwtdn 真实渲染
{
  const wvProject = createProject('小波降噪', 1280, 720, 30);
  const wvAudio = wvProject.tracks.find((track) => track.type === 'audio')!;
  const wvClip = createClip({
    kind: 'audio', name: '小波音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  wvClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, wavet: 60 };
  addClip(wvAudio, wvClip, 0);
  const wvPath = path.join(workDir, 'wavet.mp3');
  const wvPlan = buildExportArgs({
    project: wvProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: wvPath,
  });
  assert.ok(wvPlan.args.join(' ').includes('afwtdn='), '小波降噪应接入 afwtdn');
  run(wvPlan.args, '小波降噪导出');
  const wvResult = probe(wvPath);
  assert.ok(Math.abs(wvResult.duration - 2) < 0.3, `小波降噪成片时长应约 2s，实际 ${wvResult.duration}`);
  console.log(`小波降噪通过：${(fs.statSync(wvPath).size / 1024).toFixed(0)} KB，${wvResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c11 音高颤音：vibrato 强度经 vibrato 真实渲染
{
  const vbProject = createProject('音高颤音', 1280, 720, 30);
  const vbAudio = vbProject.tracks.find((track) => track.type === 'audio')!;
  const vbClip = createClip({
    kind: 'audio', name: '颤音音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  vbClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, vibrato: 60 };
  addClip(vbAudio, vbClip, 0);
  const vbPath = path.join(workDir, 'vibrato.mp3');
  const vbPlan = buildExportArgs({
    project: vbProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: vbPath,
  });
  assert.ok(vbPlan.args.join(' ').includes('vibrato='), '音高颤音应接入 vibrato');
  run(vbPlan.args, '音高颤音导出');
  const vbResult = probe(vbPath);
  assert.ok(Math.abs(vbResult.duration - 2) < 0.3, `颤音成片时长应约 2s，实际 ${vbResult.duration}`);
  console.log(`音高颤音通过：${(fs.statSync(vbPath).size / 1024).toFixed(0)} KB，${vbResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c12 合唱：chorus 强度经 chorus 真实渲染
{
  const csProject = createProject('合唱特效', 1280, 720, 30);
  const csAudio = csProject.tracks.find((track) => track.type === 'audio')!;
  const csClip = createClip({
    kind: 'audio', name: '合唱音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  csClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, chorus: 60 };
  addClip(csAudio, csClip, 0);
  const csPath = path.join(workDir, 'chorus.mp3');
  const csPlan = buildExportArgs({
    project: csProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: csPath,
  });
  assert.ok(csPlan.args.join(' ').includes('chorus='), '合唱应接入 chorus');
  run(csPlan.args, '合唱导出');
  const csResult = probe(csPath);
  assert.ok(Math.abs(csResult.duration - 2) < 0.3, `合唱成片时长应约 2s，实际 ${csResult.duration}`);
  console.log(`合唱通过：${(fs.statSync(csPath).size / 1024).toFixed(0)} KB，${csResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c13 相位：phaser 强度经 aphaser 真实渲染
{
  const phProject = createProject('相位特效', 1280, 720, 30);
  const phAudio = phProject.tracks.find((track) => track.type === 'audio')!;
  const phClip = createClip({
    kind: 'audio', name: '相位音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  phClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, phaser: 60 };
  addClip(phAudio, phClip, 0);
  const phPath = path.join(workDir, 'phaser.mp3');
  const phPlan = buildExportArgs({
    project: phProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: phPath,
  });
  assert.ok(phPlan.args.join(' ').includes('aphaser='), '相位应接入 aphaser');
  run(phPlan.args, '相位导出');
  const phResult = probe(phPath);
  assert.ok(Math.abs(phResult.duration - 2) < 0.3, `相位成片时长应约 2s，实际 ${phResult.duration}`);
  console.log(`相位通过：${(fs.statSync(phPath).size / 1024).toFixed(0)} KB，${phResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c14 清晰度：crystalizer 强度经 crystalizer 真实渲染
{
  const crProject = createProject('清晰度增强', 1280, 720, 30);
  const crAudio = crProject.tracks.find((track) => track.type === 'audio')!;
  const crClip = createClip({
    kind: 'audio', name: '清晰度音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  crClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, crystalizer: 60 };
  addClip(crAudio, crClip, 0);
  const crPath = path.join(workDir, 'crystalizer.mp3');
  const crPlan = buildExportArgs({
    project: crProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: crPath,
  });
  const crArgs = crPlan.args.join(' ');
  assert.ok(crArgs.includes('crystalizer='), '清晰度应接入 crystalizer');
  assert.ok(crArgs.includes('i='), '清晰度应映射 intensity');
  run(crPlan.args, '清晰度导出');
  const crResult = probe(crPath);
  assert.ok(Math.abs(crResult.duration - 2) < 0.3, `清晰度成片时长应约 2s，实际 ${crResult.duration}`);
  console.log(`清晰度通过：${(fs.statSync(crPath).size / 1024).toFixed(0)} KB，${crResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c15 去齿音：deesser 强度经 deesser 真实渲染
{
  const dsProject = createProject('去齿音', 1280, 720, 30);
  const dsAudio = dsProject.tracks.find((track) => track.type === 'audio')!;
  const dsClip = createClip({
    kind: 'audio', name: '去齿音音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  dsClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, deesser: 60 };
  addClip(dsAudio, dsClip, 0);
  const dsPath = path.join(workDir, 'deesser.mp3');
  const dsPlan = buildExportArgs({
    project: dsProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: dsPath,
  });
  const dsArgs = dsPlan.args.join(' ');
  assert.ok(dsArgs.includes('deesser='), '去齿音应接入 deesser');
  assert.ok(dsArgs.includes('i='), '去齿音应映射 intensity');
  run(dsPlan.args, '去齿音导出');
  const dsResult = probe(dsPath);
  assert.ok(Math.abs(dsResult.duration - 2) < 0.3, `去齿音成片时长应约 2s，实际 ${dsResult.duration}`);
  console.log(`去齿音通过：${(fs.statSync(dsPath).size / 1024).toFixed(0)} KB，${dsResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c16 高频激励：exciter 强度经 aexciter 真实渲染
{
  const exProject = createProject('高频激励', 1280, 720, 30);
  const exAudio = exProject.tracks.find((track) => track.type === 'audio')!;
  const exClip = createClip({
    kind: 'audio', name: '激励音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  exClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, exciter: 60 };
  addClip(exAudio, exClip, 0);
  const exPath = path.join(workDir, 'aexciter.mp3');
  const exPlan = buildExportArgs({
    project: exProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: exPath,
  });
  const exArgs = exPlan.args.join(' ');
  assert.ok(exArgs.includes('aexciter='), '高频激励应接入 aexciter');
  assert.ok(exArgs.includes('amount='), '高频激励应映射 amount');
  run(exPlan.args, '高频激励导出');
  const exResult = probe(exPath);
  assert.ok(Math.abs(exResult.duration - 2) < 0.3, `高频激励成片时长应约 2s，实际 ${exResult.duration}`);
  console.log(`高频激励通过：${(fs.statSync(exPath).size / 1024).toFixed(0)} KB，${exResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c17 低音增强：subBoost 强度经 asubboost 真实渲染
{
  const sbProject = createProject('低音增强', 1280, 720, 30);
  const sbAudio = sbProject.tracks.find((track) => track.type === 'audio')!;
  const sbClip = createClip({
    kind: 'audio', name: '低音音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  sbClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, subBoost: 60 };
  addClip(sbAudio, sbClip, 0);
  const sbPath = path.join(workDir, 'asubboost.mp3');
  const sbPlan = buildExportArgs({
    project: sbProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: sbPath,
  });
  const sbArgs = sbPlan.args.join(' ');
  assert.ok(sbArgs.includes('asubboost='), '低音增强应接入 asubboost');
  assert.ok(sbArgs.includes('boost='), '低音增强应映射 boost');
  run(sbPlan.args, '低音增强导出');
  const sbResult = probe(sbPath);
  assert.ok(Math.abs(sbResult.duration - 2) < 0.3, `低音增强成片时长应约 2s，实际 ${sbResult.duration}`);
  console.log(`低音增强通过：${(fs.statSync(sbPath).size / 1024).toFixed(0)} KB，${sbResult.duration.toFixed(2)}s，强度 60`);
}

// 3.2c18 语音响度平稳：speechnorm 开关真实渲染
{
  const snProject = createProject('语音平稳', 1280, 720, 30);
  const snAudio = snProject.tracks.find((track) => track.type === 'audio')!;
  const snClip = createClip({
    kind: 'audio', name: '语音音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  snClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, speechnorm: true };
  addClip(snAudio, snClip, 0);
  const snPath = path.join(workDir, 'speechnorm.mp3');
  const snPlan = buildExportArgs({
    project: snProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: snPath,
  });
  const snArgs = snPlan.args.join(' ');
  assert.ok(snArgs.includes('speechnorm='), '语音平稳应接入 speechnorm');
  run(snPlan.args, '语音平稳导出');
  const snResult = probe(snPath);
  assert.ok(Math.abs(snResult.duration - 2) < 0.3, `语音平稳成片时长应约 2s，实际 ${snResult.duration}`);
  console.log(`语音平稳通过：${(fs.statSync(snPath).size / 1024).toFixed(0)} KB，${snResult.duration.toFixed(2)}s`);
}

// 3.2d 震音：tremolo 50 经 tremolo 滤镜真实渲染
{
  const tremProject = createProject('震音', 1280, 720, 30);
  const tremAudio = tremProject.tracks.find((track) => track.type === 'audio')!;
  const tremClip = createClip({
    kind: 'audio', name: '震音音频', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true,
  });
  tremClip.audioFilter = { denoise: 0, echo: 0, normalize: false, eqLow: 0, eqMid: 0, eqHigh: 0, compressor: 0, pitch: 0, tremolo: 50, tremoloRate: 8 };
  addClip(tremAudio, tremClip, 0);
  const tremPath = path.join(workDir, 'tremolo.mp3');
  const tremPlan = buildExportArgs({
    project: tremProject, format: 'mp3', width: 1280, height: 720, fps: 30, outputPath: tremPath,
  });
  assert.ok(tremPlan.args.join(' ').includes('tremolo=f=8:d=0.5'), '震音 + 8Hz 应接 tremolo f=8 depth 缺省 0.5');
  run(tremPlan.args, '震音导出');
  const tremResult = probe(tremPath);
  assert.ok(Math.abs(tremResult.duration - 2) < 0.3, `震音成片时长应约 2s，实际 ${tremResult.duration}`);
  console.log(`震音通过：${(fs.statSync(tremPath).size / 1024).toFixed(0)} KB，${tremResult.duration.toFixed(2)}s，强度 50`);
}

// 3.2 当前帧：按播放头截取一帧 PNG
const stillPath = path.join(workDir, 'frame.png');
const stillPlan = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: stillPath,
  stillAt: 2.2,
});
run(stillPlan.args, '当前帧导出');
const still = probe(stillPath);
assert.ok(fs.statSync(stillPath).size > 1000, `当前帧体积异常：${fs.statSync(stillPath).size}`);
assert.ok(still.codecs.includes('video:png'), `当前帧应为 PNG，实际 ${still.codecs.join(',')}`);
assert.ok(!still.codecs.some((codec) => codec.startsWith('audio:')), '当前帧不应含音频流');
console.log(`当前帧通过：${(fs.statSync(stillPath).size / 1024).toFixed(0)} KB，${still.codecs.join(' / ')}`);

// 3.3 封面帧：随片在 1s 处抽一张 PNG（复用 stillAt 抽帧链路）
const coverPath = path.join(workDir, 'cover.png');
const coverPlan = buildExportArgs({
  project,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: coverPath,
  stillAt: 1,
});
run(coverPlan.args, '封面帧导出');
const cover = probe(coverPath);
assert.ok(fs.statSync(coverPath).size > 1000, `封面帧体积异常：${fs.statSync(coverPath).size}`);
assert.ok(cover.codecs.includes('video:png'), `封面帧应为 PNG，实际 ${cover.codecs.join(',')}`);
console.log(`封面帧通过：${(fs.statSync(coverPath).size / 1024).toFixed(0)} KB，${cover.codecs.join(' / ')}`);

// 4. 画面几何：裁剪 + 旋转 + 水平/垂直翻转真实渲染
const source = path.join(workDir, 'geometry.mp4');
run(
  [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=640x360:rate=30:duration=2',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    source,
  ],
  '生成几何测试素材',
);

// 防抖：deshake 单遍局部匹配平移，强度映射 rx/ry 1→32px，edge mirror
{
  const shakeOut = path.join(workDir, 'deshake-out.mp4');
  const range = 6 <= 5 ? 16 : 32;
  run(
    [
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
      shakeOut,
    ],
    'deshake 防抖导出',
  );
  const shakeResult = probe(shakeOut);
  assert.ok(Math.abs(shakeResult.duration - 2) < 0.3, `防抖成片时长应约 2s，实际 ${shakeResult.duration}`);
  console.log(`deshake 防抖通过：${(fs.statSync(shakeOut).size / 1024).toFixed(0)} KB，${shakeResult.duration.toFixed(2)}s，搜索范围 ${range}px`);
}

const geometry = createProject('画面几何', 1280, 720, 30);
const geometryTrack = geometry.tracks.find((track) => track.type === 'video')!;
const geometryClip = createClip({
  kind: 'video',
  name: '几何测试',
  source,
  sourceDuration: 2,
  duration: 2,
  start: 0,
});
geometryClip.transform.crop = { left: 0.1, top: 0.08, right: 0.1, bottom: 0.08 };
geometryClip.transform.rotation = 90;
geometryClip.transform.flipH = true;
geometryClip.transform.flipV = true;
geometryClip.filter.temperature = 30;
geometryClip.filter.tint = -20;
geometryClip.filter.gamma = 1.2;
const lutPath = path.join(workDir, 'identity.cube');
fs.writeFileSync(
  lutPath,
  [
    'TITLE "Identity"',
    'LUT_3D_SIZE 2',
    '0 0 0',
    '1 0 0',
    '0 1 0',
    '1 1 0',
    '0 0 1',
    '1 0 1',
    '0 1 1',
    '1 1 1',
    '',
  ].join('\n'),
);
geometryClip.filter.lut = lutPath;
geometryClip.filter.curves = {
  all: [
    { x: 0, y: 0.05 },
    { x: 0.5, y: 0.42 },
    { x: 1, y: 0.96 },
  ],
  r: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
  g: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
  b: [
    { x: 0, y: 0 },
    { x: 0.7, y: 0.6 },
    { x: 1, y: 1 },
  ],
};
geometryClip.key = { color: '#00b140', similarity: 0.35, blend: 0.12, spill: 0.2 };
addClip(geometryTrack, geometryClip, 0);

const geometryPath = path.join(workDir, 'geometry-out.mp4');
const geometryPlan = buildExportArgs({
  project: geometry,
  format: 'mp4',
  width: 1280,
  height: 720,
  fps: 30,
  outputPath: geometryPath,
});
const geometryFilter = geometryPlan.args.join(' ');
assert.ok(geometryFilter.includes('crop=w=iw*'), '几何导出应包含裁剪');
assert.ok(geometryFilter.includes('transpose=1'), '几何导出应包含顺时针旋转 90°');
assert.ok(geometryFilter.includes('hflip'), '几何导出应包含水平翻转');
assert.ok(geometryFilter.includes('vflip'), '几何导出应包含垂直翻转');
assert.ok(geometryFilter.includes('colorbalance='), '几何导出应包含色温/色调校正');
assert.ok(geometryFilter.includes('gamma=1.2'), '几何导出应包含 Gamma');
assert.ok(geometryFilter.includes('lut3d=file='), '几何导出应包含 LUT');
assert.ok(geometryFilter.includes('curves=all='), '导出应包含亮度曲线');
assert.ok(geometryFilter.includes('b=0/0 0.7/0.6 1/1'), '导出应包含蓝色通道曲线');
assert.ok(geometryFilter.includes('chromakey=color=0x00b140'), '导出应包含绿幕抠像');
assert.ok(geometryFilter.includes('despill=type=green'), '导出应包含绿色溢色抑制');
run(geometryPlan.args, '几何导出');

const geometryResult = probe(geometryPath);
assert.ok(Math.abs(geometryResult.duration - 2) < 0.3, `几何导出时长应约 2s，实际 ${geometryResult.duration}`);
assert.ok(geometryResult.codecs.includes('video:h264'), `几何导出应为 h264，实际 ${geometryResult.codecs.join(',')}`);
console.log(`几何导出通过：${(fs.statSync(geometryPath).size / 1024).toFixed(0)} KB，${geometryResult.duration.toFixed(2)}s`);

// 5. 倒放：视频 reverse + 音频 areverse
const reverse = createProject('倒放', 640, 360, 30);
const reverseVideoTrack = reverse.tracks.find((track) => track.type === 'video')!;
const reverseAudioTrack = reverse.tracks.find((track) => track.type === 'audio')!;
const reverseVideoClip = createClip({
  kind: 'video',
  name: '倒放画面',
  source,
  sourceDuration: 2,
  duration: 2,
  start: 0,
  hasAudio: false,
});
reverseVideoClip.reverse = true;
addClip(reverseVideoTrack, reverseVideoClip, 0);
const reverseAudioClip = createClip({
  kind: 'audio',
  name: '倒放声音',
  source: tone,
  sourceDuration: 3,
  duration: 2,
  start: 0,
  hasAudio: true,
});
reverseAudioClip.reverse = true;
addClip(reverseAudioTrack, reverseAudioClip, 0);

const reversePath = path.join(workDir, 'reverse-out.mp4');
const reversePlan = buildExportArgs({
  project: reverse,
  format: 'mp4',
  width: 640,
  height: 360,
  fps: 30,
  outputPath: reversePath,
});
const reverseFilter = reversePlan.args.join(' ');
assert.ok(reverseFilter.includes('reverse'), '倒放导出应包含视频 reverse');
assert.ok(reverseFilter.includes('areverse'), '倒放导出应包含音频 areverse');
run(reversePlan.args, '倒放导出');
const reverseResult = probe(reversePath);
assert.ok(Math.abs(reverseResult.duration - 2) < 0.3, `倒放导出时长应约 2s，实际 ${reverseResult.duration}`);
assert.ok(reverseResult.codecs.includes('audio:aac'), `倒放导出应保留音频，实际 ${reverseResult.codecs.join(',')}`);
console.log(`倒放导出通过：${(fs.statSync(reversePath).size / 1024).toFixed(0)} KB，${reverseResult.duration.toFixed(2)}s`);

// 6. 关键帧：逐帧缩放 + 位置 + 透明度
const keyframeProject = createProject('关键帧', 640, 360, 30);
const keyframeTrack = keyframeProject.tracks.find((track) => track.type === 'video')!;
const keyframeClip = createClip({
  kind: 'video',
  name: '关键帧画面',
  source,
  sourceDuration: 2,
  duration: 2,
  start: 0,
});
keyframeClip.keyframes = [
  { time: 0, x: -120, y: 0, scale: 0.6, opacity: 1, easing: 'easeInOut' },
  { time: 1, x: 0, y: 20, scale: 1, opacity: 0.6, easing: 'easeOut' },
  { time: 2, x: 120, y: 0, scale: 1.4, opacity: 0.3 },
];
addClip(keyframeTrack, keyframeClip, 0);

const keyframePath = path.join(workDir, 'keyframe-out.mp4');
const keyframePlan = buildExportArgs({
  project: keyframeProject,
  format: 'mp4',
  width: 640,
  height: 360,
  fps: 30,
  outputPath: keyframePath,
});
const keyframeFilter = keyframePlan.args.join(' ');
assert.ok(keyframeFilter.includes('zoompan='), '关键帧缩放应使用 zoompan 动画');
assert.ok(keyframeFilter.includes('z='), '关键帧缩放应包含 z 表达式');
assert.ok(keyframeFilter.includes('geq='), '关键帧透明度应使用 geq');
assert.ok(keyframeFilter.includes('(main_w-overlay_w)/2'), '关键帧位置应按动态尺寸居中');
run(keyframePlan.args, '关键帧导出');
const keyframeResult = probe(keyframePath);
assert.ok(Math.abs(keyframeResult.duration - 2) < 0.3, `关键帧导出时长应约 2s，实际 ${keyframeResult.duration}`);
assert.ok(keyframeResult.codecs.includes('video:h264'), `关键帧导出应为 h264，实际 ${keyframeResult.codecs.join(',')}`);
console.log(`关键帧导出通过：${(fs.statSync(keyframePath).size / 1024).toFixed(0)} KB，${keyframeResult.duration.toFixed(2)}s`);

// 6b. 片段入场/出场动画预设：缩放进入 + 缩放退出，关键帧走既有 zoompan 链路
const animProject = createProject('动画预设', 640, 360, 30);
const animTrack = animProject.tracks.find((track) => track.type === 'video')!;
const animClip = createClip({
  kind: 'video',
  name: '动画预设画面',
  source,
  sourceDuration: 2,
  duration: 2,
  start: 0,
});
const animPatch = applyAnimation(animClip, 'zoomIn', 'zoomOut', { width: 640, height: 360 });
animClip.keyframes = animPatch.keyframes;
animClip.fadeIn = animPatch.fadeIn;
animClip.fadeOut = animPatch.fadeOut;
addClip(animTrack, animClip, 0);

const animPath = path.join(workDir, 'animation-out.mp4');
const animPlan = buildExportArgs({
  project: animProject,
  format: 'mp4',
  width: 640,
  height: 360,
  fps: 30,
  outputPath: animPath,
});
const animFilter = animPlan.args.join(' ');
assert.ok(animFilter.includes('zoompan='), '预设动画缩放应使用 zoompan');
assert.ok(animPatch.keyframes.length === 4, '入场+出场应生成四个关键帧');
run(animPlan.args, '动画预设导出');
const animResult = probe(animPath);
assert.ok(Math.abs(animResult.duration - 2) < 0.3, `动画预设导出时长应约 2s，实际 ${animResult.duration}`);
assert.ok(animResult.codecs.includes('video:h264'), `动画预设导出应为 h264，实际 ${animResult.codecs.join(',')}`);
console.log(`动画预设导出通过：${(fs.statSync(animPath).size / 1024).toFixed(0)} KB，${animResult.duration.toFixed(2)}s`);

// 7. 字幕入场动画：下方滑入 + 整幅字幕 PNG 叠加
const subtitleProject = createProject('字幕动画', 640, 360, 30);
const subtitleTrack = subtitleProject.tracks.find((track) => track.type === 'subtitle')!;
const subtitleText = defaultText('字幕动画测试');
subtitleText.animation = 'slideUp';
const subtitleClip = createClip({
  kind: 'text',
  name: '字幕动画测试',
  duration: 2,
  start: 0,
  text: subtitleText,
});
addClip(subtitleTrack, subtitleClip, 0);

const subtitlePng = path.join(workDir, 'subtitle.png');
run(
  [
    '-f',
    'lavfi',
    '-i',
    'color=c=0xFFFFFF80:s=640x360:d=1',
    '-frames:v',
    '1',
    '-pix_fmt',
    'rgba',
    subtitlePng,
  ],
  '字幕底图生成',
);
const subtitlePath = path.join(workDir, 'subtitle-out.mp4');
const subtitlePlan = buildExportArgs({
  project: subtitleProject,
  format: 'mp4',
  width: 640,
  height: 360,
  fps: 30,
  outputPath: subtitlePath,
  textImages: { [subtitleClip.id]: subtitlePng },
});
run(subtitlePlan.args, '字幕动画导出');
const subtitleResult = probe(subtitlePath);
assert.ok(Math.abs(subtitleResult.duration - 2) < 0.3, `字幕动画时长应约 2s，实际 ${subtitleResult.duration}`);
assert.ok(subtitleResult.codecs.includes('video:h264'), `字幕动画应为 h264，实际 ${subtitleResult.codecs.join(',')}`);
console.log(`字幕动画导出通过：${(fs.statSync(subtitlePath).size / 1024).toFixed(0)} KB，${subtitleResult.duration.toFixed(2)}s`);

// 7.1 水印：角落透明 PNG 叠加，按比例缩放并设不透明度
{
  const wmProject = createProject('水印', 640, 360, 30);
  const wmTrack = wmProject.tracks.find((track) => track.type === 'video')!;
  addClip(
    wmTrack,
    createClip({ kind: 'video', name: '水印画面', source, sourceDuration: 2, duration: 2, start: 0 }),
    0,
  );
  const wmLogo = path.join(workDir, 'logo.png');
  run(
    ['-f', 'lavfi', '-i', 'color=c=0xFFFFFF80:s=200x80:d=1', '-frames:v', '1', '-pix_fmt', 'rgba', wmLogo],
    '水印底图生成',
  );
  const wmOut = path.join(workDir, 'wm-out.mp4');
  const wmPlan = buildExportArgs({
    project: wmProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: wmOut,
    watermark: { path: wmLogo, position: 'bottom-right', scale: 0.2, opacity: 0.8 },
  });
  const wmFilter = wmPlan.args.join(' ');
  assert.ok(wmFilter.includes('colorchannelmixer=aa=0.8'), '水印应设置不透明度');
  assert.ok(wmFilter.includes('overlay=x=W-w-'), '右下水印应贴右侧');
  assert.ok(wmFilter.includes('y=H-h-'), '右下水印应贴底部');
  run(wmPlan.args, '水印导出');
  const wmResult = probe(wmOut);
  assert.ok(Math.abs(wmResult.duration - 2) < 0.3, `水印成片时长应约 2s，实际 ${wmResult.duration}`);
  assert.ok(wmResult.codecs.includes('video:h264'), `水印成片应为 h264，实际 ${wmResult.codecs.join(',')}`);
  console.log(`水印导出通过：${(fs.statSync(wmOut).size / 1024).toFixed(0)} KB，${wmResult.duration.toFixed(2)}s`);
}

// 7.2 模糊：片段 blur 半径经 gblur 真实渲染
{
  const blurProject = createProject('模糊', 640, 360, 30);
  const blurTrack = blurProject.tracks.find((track) => track.type === 'video')!;
  const blurClip = createClip({
    kind: 'video',
    name: '模糊画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  blurClip.filter.blur = 10;
  addClip(blurTrack, blurClip, 0);
  const blurOut = path.join(workDir, 'blur-out.mp4');
  const blurPlan = buildExportArgs({
    project: blurProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: blurOut,
  });
  assert.ok(blurPlan.args.join(' ').includes('gblur=sigma=5'), '模糊应映射为 gblur sigma 5');
  run(blurPlan.args, '模糊导出');
  const blurResult = probe(blurOut);
  assert.ok(Math.abs(blurResult.duration - 2) < 0.3, `模糊成片时长应约 2s，实际 ${blurResult.duration}`);
  assert.ok(blurResult.codecs.includes('video:h264'), `模糊成片应为 h264，实际 ${blurResult.codecs.join(',')}`);
  console.log(`模糊导出通过：${(fs.statSync(blurOut).size / 1024).toFixed(0)} KB，${blurResult.duration.toFixed(2)}s`);
}

// 7.2.1 锐化：sharpen 60 经 unsharp 真实渲染
{
  const sharpProject = createProject('锐化', 640, 360, 30);
  const sharpTrack = sharpProject.tracks.find((track) => track.type === 'video')!;
  const sharpClip = createClip({
    kind: 'video',
    name: '锐化画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  sharpClip.filter.sharpen = 60;
  addClip(sharpTrack, sharpClip, 0);
  const sharpOut = path.join(workDir, 'sharp-out.mp4');
  const sharpPlan = buildExportArgs({
    project: sharpProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: sharpOut,
  });
  assert.ok(sharpPlan.args.join(' ').includes('unsharp=5:5:0.9'), '锐化应映射 unsharp amount 0.9');
  run(sharpPlan.args, '锐化导出');
  const sharpResult = probe(sharpOut);
  assert.ok(Math.abs(sharpResult.duration - 2) < 0.3, `锐化成片时长应约 2s，实际 ${sharpResult.duration}`);
  assert.ok(sharpResult.codecs.includes('video:h264'), `锐化成片应为 h264，实际 ${sharpResult.codecs.join(',')}`);
  console.log(`锐化导出通过：${(fs.statSync(sharpOut).size / 1024).toFixed(0)} KB，${sharpResult.duration.toFixed(2)}s`);
}

// 7.2.1b 胶片颗粒：grain 50 经 noise 真实渲染
{
  const grainProject = createProject('颗粒', 640, 360, 30);
  const grainTrack = grainProject.tracks.find((track) => track.type === 'video')!;
  const grainClip = createClip({
    kind: 'video',
    name: '颗粒画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  grainClip.filter.grain = 50;
  addClip(grainTrack, grainClip, 0);
  const grainOut = path.join(workDir, 'grain-out.mp4');
  const grainPlan = buildExportArgs({
    project: grainProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: grainOut,
  });
  assert.ok(grainPlan.args.join(' ').includes('noise=alls=50:allf=t'), '颗粒应映射 noise alls 50');
  run(grainPlan.args, '颗粒导出');
  const grainResult = probe(grainOut);
  assert.ok(Math.abs(grainResult.duration - 2) < 0.3, `颗粒成片时长应约 2s，实际 ${grainResult.duration}`);
  assert.ok(grainResult.codecs.includes('video:h264'), `颗粒成片应为 h264，实际 ${grainResult.codecs.join(',')}`);
  console.log(`颗粒导出通过：${(fs.statSync(grainOut).size / 1024).toFixed(0)} KB，${grainResult.duration.toFixed(2)}s`);
}

// 7.2.1c 降噪：denoise 50 经 hqdn3d 真实渲染
{
  const denoiseProject = createProject('降噪', 640, 360, 30);
  const denoiseTrack = denoiseProject.tracks.find((track) => track.type === 'video')!;
  const denoiseClip = createClip({
    kind: 'video',
    name: '降噪画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  denoiseClip.filter.denoise = 50;
  addClip(denoiseTrack, denoiseClip, 0);
  const denoiseOut = path.join(workDir, 'denoise-out.mp4');
  const denoisePlan = buildExportArgs({
    project: denoiseProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: denoiseOut,
  });
  assert.ok(denoisePlan.args.join(' ').includes('hqdn3d='), '降噪应映射 hqdn3d');
  run(denoisePlan.args, '降噪导出');
  const denoiseResult = probe(denoiseOut);
  assert.ok(Math.abs(denoiseResult.duration - 2) < 0.3, `降噪成片时长应约 2s，实际 ${denoiseResult.duration}`);
  assert.ok(denoiseResult.codecs.includes('video:h264'), `降噪成片应为 h264，实际 ${denoiseResult.codecs.join(',')}`);
  console.log(`降噪导出通过：${(fs.statSync(denoiseOut).size / 1024).toFixed(0)} KB，${denoiseResult.duration.toFixed(2)}s`);
}

// 7.2.1c2 强降噪：denoiseStrong 叠加 nlmeans 真实渲染
{
  const strongProject = createProject('强降噪', 640, 360, 30);
  const strongTrack = strongProject.tracks.find((track) => track.type === 'video')!;
  const strongClip = createClip({
    kind: 'video',
    name: '强降噪画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
  });
  strongClip.filter.denoiseStrong = true;
  addClip(strongTrack, strongClip, 0);
  const strongOut = path.join(workDir, 'nlmeans-out.mp4');
  const strongPlan = buildExportArgs({
    project: strongProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: strongOut,
  });
  assert.ok(strongPlan.args.join(' ').includes('nlmeans='), '强降噪应叠加 nlmeans');
  run(strongPlan.args, '强降噪导出');
  const strongResult = probe(strongOut);
  assert.ok(Math.abs(strongResult.duration - 2) < 0.3, `强降噪成片时长应约 2s，实际 ${strongResult.duration}`);
  assert.ok(strongResult.codecs.includes('video:h264'), `强降噪成片应为 h264，实际 ${strongResult.codecs.join(',')}`);
  console.log(`强降噪导出通过：${(fs.statSync(strongOut).size / 1024).toFixed(0)} KB，${strongResult.duration.toFixed(2)}s`);
}

// 7.2.1c3 去色带：deband 真实渲染
{
  const debandProject = createProject('去色带', 640, 360, 30);
  const debandTrack = debandProject.tracks.find((track) => track.type === 'video')!;
  const debandClip = createClip({
    kind: 'video',
    name: '去色带画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  debandClip.filter.deband = true;
  addClip(debandTrack, debandClip, 0);
  const debandOut = path.join(workDir, 'deband-out.mp4');
  const debandPlan = buildExportArgs({
    project: debandProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: debandOut,
  });
  assert.ok(debandPlan.args.join(' ').includes('deband'), '去色带应接入 deband');
  run(debandPlan.args, '去色带导出');
  const debandResult = probe(debandOut);
  assert.ok(Math.abs(debandResult.duration - 2) < 0.3, `去色带成片时长应约 2s，实际 ${debandResult.duration}`);
  assert.ok(debandResult.codecs.includes('video:h264'), `去色带成片应为 h264，实际 ${debandResult.codecs.join(',')}`);
  console.log(`去色带导出通过：${(fs.statSync(debandOut).size / 1024).toFixed(0)} KB，${debandResult.duration.toFixed(2)}s`);
}

// 7.2.1c3b 去块效应：deblock 开关真实渲染
{
  const dbProject = createProject('去块效应', 640, 360, 30);
  const dbTrack = dbProject.tracks.find((track) => track.type === 'video')!;
  const dbClip = createClip({
    kind: 'video',
    name: '去块画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  dbClip.filter.deblock = true;
  addClip(dbTrack, dbClip, 0);
  const dbOut = path.join(workDir, 'deblock-out.mp4');
  const dbPlan = buildExportArgs({
    project: dbProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: dbOut,
  });
  assert.ok(dbPlan.args.join(' ').includes('deblock='), '去块效应应接入 deblock');
  run(dbPlan.args, '去块效应导出');
  const dbResult = probe(dbOut);
  assert.ok(Math.abs(dbResult.duration - 2) < 0.3, `去块效应成片时长应约 2s，实际 ${dbResult.duration}`);
  console.log(`去块效应导出通过：${(fs.statSync(dbOut).size / 1024).toFixed(0)} KB，${dbResult.duration.toFixed(2)}s`);
}

// 7.2.1c3c 去隔行：deinterlace 开关经 yadif 真实渲染
{
  const diProject = createProject('去隔行', 640, 360, 30);
  const diTrack = diProject.tracks.find((track) => track.type === 'video')!;
  const diClip = createClip({
    kind: 'video',
    name: '去隔行画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  diClip.filter.deinterlace = true;
  addClip(diTrack, diClip, 0);
  const diOut = path.join(workDir, 'yadif-out.mp4');
  const diPlan = buildExportArgs({
    project: diProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: diOut,
  });
  assert.ok(diPlan.args.join(' ').includes('yadif='), '去隔行应接入 yadif');
  run(diPlan.args, '去隔行导出');
  const diResult = probe(diOut);
  assert.ok(Math.abs(diResult.duration - 2) < 0.3, `去隔行成片时长应约 2s，实际 ${diResult.duration}`);
  console.log(`去隔行导出通过：${(fs.statSync(diOut).size / 1024).toFixed(0)} KB，${diResult.duration.toFixed(2)}s`);
}

// 7.2.1c3d 镜头畸变校正：lensDistort -60 经 lenscorrection 真实渲染
{
  const lcProject = createProject('镜头畸变', 640, 360, 30);
  const lcTrack = lcProject.tracks.find((track) => track.type === 'video')!;
  const lcClip = createClip({
    kind: 'video',
    name: '畸变画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  lcClip.filter.lensDistort = -60;
  addClip(lcTrack, lcClip, 0);
  const lcOut = path.join(workDir, 'lenscorrection-out.mp4');
  const lcPlan = buildExportArgs({
    project: lcProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: lcOut,
  });
  const lcArgs = lcPlan.args.join(' ');
  assert.ok(lcArgs.includes('lenscorrection='), '镜头畸变应接入 lenscorrection');
  assert.ok(lcArgs.includes('k1=-0.3'), '畸变 -60 应映射 k1=-0.3');
  run(lcPlan.args, '镜头畸变导出');
  const lcResult = probe(lcOut);
  assert.ok(Math.abs(lcResult.duration - 2) < 0.3, `镜头畸变成片时长应约 2s，实际 ${lcResult.duration}`);
  console.log(`镜头畸变导出通过：${(fs.statSync(lcOut).size / 1024).toFixed(0)} KB，${lcResult.duration.toFixed(2)}s，k1=-0.3`);
}

// 7.2.1c3b 色度降噪：chromanr 真实渲染
{
  const chromaProject = createProject('色度降噪', 640, 360, 30);
  const chromaTrack = chromaProject.tracks.find((track) => track.type === 'video')!;
  const chromaClip = createClip({
    kind: 'video',
    name: '色度降噪画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  chromaClip.filter.chromaDenoise = true;
  addClip(chromaTrack, chromaClip, 0);
  const chromaOut = path.join(workDir, 'chroma-out.mp4');
  const chromaPlan = buildExportArgs({
    project: chromaProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: chromaOut,
  });
  assert.ok(chromaPlan.args.join(' ').includes('chromanr'), '色度降噪应接入 chromanr');
  run(chromaPlan.args, '色度降噪导出');
  const chromaResult = probe(chromaOut);
  assert.ok(Math.abs(chromaResult.duration - 2) < 0.3, `色度降噪成片时长应约 2s，实际 ${chromaResult.duration}`);
  assert.ok(chromaResult.codecs.includes('video:h264'), `色度降噪成片应为 h264，实际 ${chromaResult.codecs.join(',')}`);
  console.log(`色度降噪导出通过：${(fs.statSync(chromaOut).size / 1024).toFixed(0)} KB，${chromaResult.duration.toFixed(2)}s`);
}

// 7.2.1c3c 梯度抑制：gradfun 真实渲染
{
  const gradProject = createProject('梯度抑制', 640, 360, 30);
  const gradTrack = gradProject.tracks.find((track) => track.type === 'video')!;
  const gradClip = createClip({
    kind: 'video',
    name: '梯度抑制画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  gradClip.filter.gradfun = true;
  addClip(gradTrack, gradClip, 0);
  const gradOut = path.join(workDir, 'gradfun-out.mp4');
  const gradPlan = buildExportArgs({
    project: gradProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: gradOut,
  });
  assert.ok(gradPlan.args.join(' ').includes('gradfun='), '梯度抑制应接入 gradfun');
  run(gradPlan.args, '梯度抑制导出');
  const gradResult = probe(gradOut);
  assert.ok(Math.abs(gradResult.duration - 2) < 0.3, `梯度抑制成片时长应约 2s，实际 ${gradResult.duration}`);
  assert.ok(gradResult.codecs.includes('video:h264'), `梯度抑制成片应为 h264，实际 ${gradResult.codecs.join(',')}`);
  console.log(`梯度抑制导出通过：${(fs.statSync(gradOut).size / 1024).toFixed(0)} KB，${gradResult.duration.toFixed(2)}s`);
}

// 7.2.1c3d 时域降噪：atadenoise 真实渲染
{
  const tdProject = createProject('时域降噪', 640, 360, 30);
  const tdTrack = tdProject.tracks.find((track) => track.type === 'video')!;
  const tdClip = createClip({
    kind: 'video',
    name: '时域降噪画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  tdClip.filter.temporalDenoise = true;
  addClip(tdTrack, tdClip, 0);
  const tdOut = path.join(workDir, 'atadenoise-out.mp4');
  const tdPlan = buildExportArgs({
    project: tdProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: tdOut,
  });
  assert.ok(tdPlan.args.join(' ').includes('atadenoise'), '时域降噪应接入 atadenoise');
  run(tdPlan.args, '时域降噪导出');
  const tdResult = probe(tdOut);
  assert.ok(Math.abs(tdResult.duration - 2) < 0.3, `时域降噪成片时长应约 2s，实际 ${tdResult.duration}`);
  assert.ok(tdResult.codecs.includes('video:h264'), `时域降噪成片应为 h264，实际 ${tdResult.codecs.join(',')}`);
  console.log(`时域降噪导出通过：${(fs.statSync(tdOut).size / 1024).toFixed(0)} KB，${tdResult.duration.toFixed(2)}s`);
}

// 7.2.1c3e 时域中值降噪：tmedian 真实渲染
{
  const tmProject = createProject('中值降噪', 640, 360, 30);
  const tmTrack = tmProject.tracks.find((track) => track.type === 'video')!;
  const tmClip = createClip({
    kind: 'video',
    name: '中值降噪画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  tmClip.filter.tmedian = 60;
  addClip(tmTrack, tmClip, 0);
  const tmOut = path.join(workDir, 'tmedian-out.mp4');
  const tmPlan = buildExportArgs({
    project: tmProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: tmOut,
  });
  const tmArgs = tmPlan.args.join(' ');
  assert.ok(tmArgs.includes('tmedian='), '中值降噪应接入 tmedian');
  assert.ok(tmArgs.includes('radius='), '中值降噪应映射 radius');
  run(tmPlan.args, '中值降噪导出');
  const tmResult = probe(tmOut);
  assert.ok(Math.abs(tmResult.duration - 2) < 0.3, `中值降噪成片时长应约 2s，实际 ${tmResult.duration}`);
  console.log(`中值降噪导出通过：${(fs.statSync(tmOut).size / 1024).toFixed(0)} KB，${tmResult.duration.toFixed(2)}s`);
}

// 7.2.1c4 色轮三段冷暖：colorbalance 阴影/中间调/高光真实渲染
{
  const wheelProject = createProject('色轮', 640, 360, 30);
  const wheelTrack = wheelProject.tracks.find((track) => track.type === 'video')!;
  const wheelClip = createClip({
    kind: 'video',
    name: '色轮画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  wheelClip.filter.balanceShadow = 100;
  wheelClip.filter.balanceMid = -100;
  wheelClip.filter.balanceHighlight = 60;
  addClip(wheelTrack, wheelClip, 0);
  const wheelOut = path.join(workDir, 'wheel-out.mp4');
  const wheelPlan = buildExportArgs({
    project: wheelProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: wheelOut,
  });
  assert.ok(wheelPlan.args.join(' ').includes('colorbalance='), '色轮应接入 colorbalance');
  run(wheelPlan.args, '色轮导出');
  const wheelResult = probe(wheelOut);
  assert.ok(Math.abs(wheelResult.duration - 2) < 0.3, `色轮成片时长应约 2s，实际 ${wheelResult.duration}`);
  assert.ok(wheelResult.codecs.includes('video:h264'), `色轮成片应为 h264，实际 ${wheelResult.codecs.join(',')}`);
  console.log(`色轮导出通过：${(fs.statSync(wheelOut).size / 1024).toFixed(0)} KB，${wheelResult.duration.toFixed(2)}s`);
}

// 7.2.1c5 色相旋转：hue 真实渲染
{
  const hueProject = createProject('色相', 640, 360, 30);
  const hueTrack = hueProject.tracks.find((track) => track.type === 'video')!;
  const hueClip = createClip({
    kind: 'video',
    name: '色相画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  hueClip.filter.hue = 90;
  addClip(hueTrack, hueClip, 0);
  const hueOut = path.join(workDir, 'hue-out.mp4');
  const huePlan = buildExportArgs({
    project: hueProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: hueOut,
  });
  assert.ok(huePlan.args.join(' ').includes('hue=h='), '色相应接入 hue');
  run(huePlan.args, '色相导出');
  const hueResult = probe(hueOut);
  assert.ok(Math.abs(hueResult.duration - 2) < 0.3, `色相成片时长应约 2s，实际 ${hueResult.duration}`);
  assert.ok(hueResult.codecs.includes('video:h264'), `色相成片应为 h264，实际 ${hueResult.codecs.join(',')}`);
  console.log(`色相导出通过：${(fs.statSync(hueOut).size / 1024).toFixed(0)} KB，${hueResult.duration.toFixed(2)}s`);
}

// 7.2.1c6 HSL 定向调色：huesaturation 真实渲染
{
  const hslProject = createProject('HSL 定向', 640, 360, 30);
  const hslTrack = hslProject.tracks.find((track) => track.type === 'video')!;
  const hslClip = createClip({
    kind: 'video',
    name: 'HSL 画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  hslClip.filter.hslColor = 'r';
  hslClip.filter.hslSaturation = 60;
  hslClip.filter.hslLightness = -30;
  hslClip.filter.hslHue = 30;
  addClip(hslTrack, hslClip, 0);
  const hslOut = path.join(workDir, 'hsl-out.mp4');
  const hslPlan = buildExportArgs({
    project: hslProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: hslOut,
  });
  const hslArgs = hslPlan.args.join(' ');
  assert.ok(hslArgs.includes('huesaturation='), '定向调色应接入 huesaturation');
  assert.ok(hslArgs.includes('hue=30'), '定向色相应映射 hue=30');
  run(hslPlan.args, 'HSL 定向导出');
  const hslResult = probe(hslOut);
  assert.ok(Math.abs(hslResult.duration - 2) < 0.3, `HSL 成片时长应约 2s，实际 ${hslResult.duration}`);
  assert.ok(hslResult.codecs.includes('video:h264'), `HSL 成片应为 h264，实际 ${hslResult.codecs.join(',')}`);
  console.log(`HSL 定向导出通过：${(fs.statSync(hslOut).size / 1024).toFixed(0)} KB，${hslResult.duration.toFixed(2)}s`);
}

// 7.2.1d 故障：glitch 50 经 rgbashift 通道错位真实渲染
{
  const glitchProject = createProject('故障', 640, 360, 30);
  const glitchTrack = glitchProject.tracks.find((track) => track.type === 'video')!;
  const glitchClip = createClip({
    kind: 'video',
    name: '故障画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  glitchClip.filter.glitch = 50;
  addClip(glitchTrack, glitchClip, 0);
  const glitchOut = path.join(workDir, 'glitch-out.mp4');
  const glitchPlan = buildExportArgs({
    project: glitchProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: glitchOut,
  });
  assert.ok(glitchPlan.args.join(' ').includes('rgbashift='), '故障应映射 rgbashift');
  run(glitchPlan.args, '故障导出');
  const glitchResult = probe(glitchOut);
  assert.ok(Math.abs(glitchResult.duration - 2) < 0.3, `故障成片时长应约 2s，实际 ${glitchResult.duration}`);
  assert.ok(glitchResult.codecs.includes('video:h264'), `故障成片应为 h264，实际 ${glitchResult.codecs.join(',')}`);
  console.log(`故障导出通过：${(fs.statSync(glitchOut).size / 1024).toFixed(0)} KB，${glitchResult.duration.toFixed(2)}s`);
}

// 7.2.1e 暗角：vignette 50 经 vignette 滤镜真实渲染
{
  const vigProject = createProject('暗角', 640, 360, 30);
  const vigTrack = vigProject.tracks.find((track) => track.type === 'video')!;
  const vigClip = createClip({
    kind: 'video',
    name: '暗角画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  vigClip.filter.vignette = 50;
  addClip(vigTrack, vigClip, 0);
  const vigOut = path.join(workDir, 'vignette-out.mp4');
  const vigPlan = buildExportArgs({
    project: vigProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: vigOut,
  });
  assert.ok(vigPlan.args.join(' ').includes('vignette='), '暗角应映射 vignette');
  run(vigPlan.args, '暗角导出');
  const vigResult = probe(vigOut);
  assert.ok(Math.abs(vigResult.duration - 2) < 0.3, `暗角成片时长应约 2s，实际 ${vigResult.duration}`);
  assert.ok(vigResult.codecs.includes('video:h264'), `暗角成片应为 h264，实际 ${vigResult.codecs.join(',')}`);
  console.log(`暗角导出通过：${(fs.statSync(vigOut).size / 1024).toFixed(0)} KB，${vigResult.duration.toFixed(2)}s`);
}

// 7.2.1f 像素化：pixelize 50 经 pixelize 滤镜真实渲染
{
  const pxProject = createProject('像素化', 640, 360, 30);
  const pxTrack = pxProject.tracks.find((track) => track.type === 'video')!;
  const pxClip = createClip({
    kind: 'video',
    name: '像素化画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  pxClip.filter.pixelize = 50;
  addClip(pxTrack, pxClip, 0);
  const pxOut = path.join(workDir, 'pixelize-out.mp4');
  const pxPlan = buildExportArgs({
    project: pxProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: pxOut,
  });
  assert.ok(pxPlan.args.join(' ').includes('pixelize='), '像素化应映射 pixelize');
  run(pxPlan.args, '像素化导出');
  const pxResult = probe(pxOut);
  assert.ok(Math.abs(pxResult.duration - 2) < 0.3, `像素化成片时长应约 2s，实际 ${pxResult.duration}`);
  assert.ok(pxResult.codecs.includes('video:h264'), `像素化成片应为 h264，实际 ${pxResult.codecs.join(',')}`);
  console.log(`像素化导出通过：${(fs.statSync(pxOut).size / 1024).toFixed(0)} KB，${pxResult.duration.toFixed(2)}s`);
}

// 7.2.1g 色调分离：posterize 50 经 elbg 颜色量化真实渲染
{
  const psProject = createProject('色调分离', 640, 360, 30);
  const psTrack = psProject.tracks.find((track) => track.type === 'video')!;
  const psClip = createClip({
    kind: 'video',
    name: '色调分离画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  psClip.filter.posterize = 50;
  addClip(psTrack, psClip, 0);
  const psOut = path.join(workDir, 'posterize-out.mp4');
  const psPlan = buildExportArgs({
    project: psProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: psOut,
  });
  assert.ok(psPlan.args.join(' ').includes('elbg='), '色调分离应映射 elbg');
  run(psPlan.args, '色调分离导出');
  const psResult = probe(psOut);
  assert.ok(Math.abs(psResult.duration - 2) < 0.3, `色调分离成片时长应约 2s，实际 ${psResult.duration}`);
  assert.ok(psResult.codecs.includes('video:h264'), `色调分离成片应为 h264，实际 ${psResult.codecs.join(',')}`);
  console.log(`色调分离导出通过：${(fs.statSync(psOut).size / 1024).toFixed(0)} KB，${psResult.duration.toFixed(2)}s`);
}

// 7.2.1h 运动模糊：motionBlur 50 经 dblur 方向模糊真实渲染
{
  const mbProject = createProject('运动模糊', 640, 360, 30);
  const mbTrack = mbProject.tracks.find((track) => track.type === 'video')!;
  const mbClip = createClip({
    kind: 'video',
    name: '运动模糊画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  mbClip.filter.motionBlur = 50;
  addClip(mbTrack, mbClip, 0);
  const mbOut = path.join(workDir, 'motion-blur-out.mp4');
  const mbPlan = buildExportArgs({
    project: mbProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: mbOut,
  });
  assert.ok(mbPlan.args.join(' ').includes('dblur='), '运动模糊应映射 dblur');
  run(mbPlan.args, '运动模糊导出');
  const mbResult = probe(mbOut);
  assert.ok(Math.abs(mbResult.duration - 2) < 0.3, `运动模糊成片时长应约 2s，实际 ${mbResult.duration}`);
  assert.ok(mbResult.codecs.includes('video:h264'), `运动模糊成片应为 h264，实际 ${mbResult.codecs.join(',')}`);
  console.log(`运动模糊导出通过：${(fs.statSync(mbOut).size / 1024).toFixed(0)} KB，${mbResult.duration.toFixed(2)}s`);
}

// 7.2.1i 反色：negative 开关经 negate 真实渲染
{
  const ngProject = createProject('反色', 640, 360, 30);
  const ngTrack = ngProject.tracks.find((track) => track.type === 'video')!;
  const ngClip = createClip({
    kind: 'video',
    name: '反色画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  ngClip.filter.negative = true;
  addClip(ngTrack, ngClip, 0);
  const ngOut = path.join(workDir, 'negative-out.mp4');
  const ngPlan = buildExportArgs({
    project: ngProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: ngOut,
  });
  assert.ok(ngPlan.args.join(' ').includes('negate'), '反色应映射 negate');
  run(ngPlan.args, '反色导出');
  const ngResult = probe(ngOut);
  assert.ok(Math.abs(ngResult.duration - 2) < 0.3, `反色成片时长应约 2s，实际 ${ngResult.duration}`);
  assert.ok(ngResult.codecs.includes('video:h264'), `反色成片应为 h264，实际 ${ngResult.codecs.join(',')}`);
  console.log(`反色导出通过：${(fs.statSync(ngOut).size / 1024).toFixed(0)} KB，${ngResult.duration.toFixed(2)}s`);
}

// 7.2.1i2 黑白去色：blackWhite 开关经 monochrome 真实渲染
{
  const bwProject = createProject('黑白去色', 640, 360, 30);
  const bwTrack = bwProject.tracks.find((track) => track.type === 'video')!;
  const bwClip = createClip({
    kind: 'video',
    name: '黑白画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  bwClip.filter.blackWhite = true;
  addClip(bwTrack, bwClip, 0);
  const bwOut = path.join(workDir, 'monochrome-out.mp4');
  const bwPlan = buildExportArgs({
    project: bwProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: bwOut,
  });
  assert.ok(bwPlan.args.join(' ').includes('monochrome'), '黑白去色应映射 monochrome');
  run(bwPlan.args, '黑白去色导出');
  const bwResult = probe(bwOut);
  assert.ok(Math.abs(bwResult.duration - 2) < 0.3, `黑白去色成片时长应约 2s，实际 ${bwResult.duration}`);
  assert.ok(bwResult.codecs.includes('video:h264'), `黑白去色成片应为 h264，实际 ${bwResult.codecs.join(',')}`);
  console.log(`黑白去色导出通过：${(fs.statSync(bwOut).size / 1024).toFixed(0)} KB，${bwResult.duration.toFixed(2)}s`);
}

// 7.2.1i3 自动白平衡：autoWhite 开关经 grayworld 真实渲染
{
  const awProject = createProject('自动白平衡', 640, 360, 30);
  const awTrack = awProject.tracks.find((track) => track.type === 'video')!;
  const awClip = createClip({
    kind: 'video',
    name: '白平衡画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  awClip.filter.autoWhite = true;
  addClip(awTrack, awClip, 0);
  const awOut = path.join(workDir, 'grayworld-out.mp4');
  const awPlan = buildExportArgs({
    project: awProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: awOut,
  });
  assert.ok(awPlan.args.join(' ').includes('grayworld'), '自动白平衡应映射 grayworld');
  run(awPlan.args, '自动白平衡导出');
  const awResult = probe(awOut);
  assert.ok(Math.abs(awResult.duration - 2) < 0.3, `自动白平衡成片时长应约 2s，实际 ${awResult.duration}`);
  console.log(`自动白平衡导出通过：${(fs.statSync(awOut).size / 1024).toFixed(0)} KB，${awResult.duration.toFixed(2)}s`);
}

// 7.2.1i3b 手动色温：colorTemp -50（偏暖）经 colortemperature 真实渲染
{
  const ctProject = createProject('手动色温', 640, 360, 30);
  const ctTrack = ctProject.tracks.find((track) => track.type === 'video')!;
  const ctClip = createClip({
    kind: 'video',
    name: '色温画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  ctClip.filter.colorTemp = -50;
  addClip(ctTrack, ctClip, 0);
  const ctOut = path.join(workDir, 'colortemp-out.mp4');
  const ctPlan = buildExportArgs({
    project: ctProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: ctOut,
  });
  const ctArgs = ctPlan.args.join(' ');
  assert.ok(ctArgs.includes('colortemperature='), '手动色温应接入 colortemperature');
  assert.ok(ctArgs.includes('temperature=4750'), '色温 -50 应映射 4750K');
  run(ctPlan.args, '手动色温导出');
  const ctResult = probe(ctOut);
  assert.ok(Math.abs(ctResult.duration - 2) < 0.3, `手动色温成片时长应约 2s，实际 ${ctResult.duration}`);
  console.log(`手动色温导出通过：${(fs.statSync(ctOut).size / 1024).toFixed(0)} KB，${ctResult.duration.toFixed(2)}s，4750K 偏暖`);
}

// 7.2.1i3c 曝光补偿：exposure 1.2 EV 经 exposure 滤镜真实渲染
{
  const evProject = createProject('曝光补偿', 640, 360, 30);
  const evTrack = evProject.tracks.find((track) => track.type === 'video')!;
  const evClip = createClip({
    kind: 'video',
    name: '曝光画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  evClip.filter.exposure = 1.2;
  addClip(evTrack, evClip, 0);
  const evOut = path.join(workDir, 'exposure-out.mp4');
  const evPlan = buildExportArgs({
    project: evProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: evOut,
  });
  const evArgs = evPlan.args.join(' ');
  assert.ok(evArgs.includes('exposure='), '曝光补偿应接入 exposure');
  assert.ok(evArgs.includes('exposure=1.2'), '曝光 1.2 EV 应映射 exposure=1.2');
  run(evPlan.args, '曝光补偿导出');
  const evResult = probe(evOut);
  assert.ok(Math.abs(evResult.duration - 2) < 0.3, `曝光补偿成片时长应约 2s，实际 ${evResult.duration}`);
  console.log(`曝光补偿导出通过：${(fs.statSync(evOut).size / 1024).toFixed(0)} KB，${evResult.duration.toFixed(2)}s，+1.2 EV`);
}

// 7.2.1i4 去闪烁：deFlicker 开关经 deflicker 真实渲染
{
  const dfProject = createProject('去闪烁', 640, 360, 30);
  const dfTrack = dfProject.tracks.find((track) => track.type === 'video')!;
  const dfClip = createClip({
    kind: 'video',
    name: '去闪烁画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  dfClip.filter.deFlicker = true;
  addClip(dfTrack, dfClip, 0);
  const dfOut = path.join(workDir, 'deflicker-out.mp4');
  const dfPlan = buildExportArgs({
    project: dfProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: dfOut,
  });
  assert.ok(dfPlan.args.join(' ').includes('deflicker='), '去闪烁应映射 deflicker');
  run(dfPlan.args, '去闪烁导出');
  const dfResult = probe(dfOut);
  assert.ok(Math.abs(dfResult.duration - 2) < 0.3, `去闪烁成片时长应约 2s，实际 ${dfResult.duration}`);
  console.log(`去闪烁导出通过：${(fs.statSync(dfOut).size / 1024).toFixed(0)} KB，${dfResult.duration.toFixed(2)}s`);
}

// 7.2.1j 自适应锐化：cas 50 经 cas 滤镜真实渲染
{
  const csProject = createProject('自适应锐化', 640, 360, 30);
  const csTrack = csProject.tracks.find((track) => track.type === 'video')!;
  const csClip = createClip({
    kind: 'video',
    name: '自适应锐化画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  csClip.filter.cas = 50;
  addClip(csTrack, csClip, 0);
  const csOut = path.join(workDir, 'cas-out.mp4');
  const csPlan = buildExportArgs({
    project: csProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: csOut,
  });
  assert.ok(csPlan.args.join(' ').includes('cas='), '自适应锐化应映射 cas');
  run(csPlan.args, '自适应锐化导出');
  const csResult = probe(csOut);
  assert.ok(Math.abs(csResult.duration - 2) < 0.3, `自适应锐化成片时长应约 2s，实际 ${csResult.duration}`);
  assert.ok(csResult.codecs.includes('video:h264'), `自适应锐化成片应为 h264，实际 ${csResult.codecs.join(',')}`);
  console.log(`自适应锐化导出通过：${(fs.statSync(csOut).size / 1024).toFixed(0)} KB，${csResult.duration.toFixed(2)}s`);
}

// 7.2.1j2 保边模糊：smartblur 60 经 smartblur 滤镜真实渲染
{
  const sbProject = createProject('保边模糊', 640, 360, 30);
  const sbTrack = sbProject.tracks.find((track) => track.type === 'video')!;
  const sbClip = createClip({
    kind: 'video',
    name: '保边模糊画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  sbClip.filter.edgeBlur = 60;
  addClip(sbTrack, sbClip, 0);
  const sbOut = path.join(workDir, 'smartblur-out.mp4');
  const sbPlan = buildExportArgs({
    project: sbProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: sbOut,
  });
  const sbArgs = sbPlan.args.join(' ');
  assert.ok(sbArgs.includes('smartblur='), '保边模糊应映射 smartblur');
  assert.ok(sbArgs.includes('lr=') && sbArgs.includes('ls='), '保边模糊应映射 radius/strength');
  run(sbPlan.args, '保边模糊导出');
  const sbResult = probe(sbOut);
  assert.ok(Math.abs(sbResult.duration - 2) < 0.3, `保边模糊成片时长应约 2s，实际 ${sbResult.duration}`);
  console.log(`保边模糊导出通过：${(fs.statSync(sbOut).size / 1024).toFixed(0)} KB，${sbResult.duration.toFixed(2)}s`);
}

// 7.2.1j3 余晖拖影：lagfun 70 经 lagfun 滤镜真实渲染
{
  const lfProject = createProject('余晖拖影', 640, 360, 30);
  const lfTrack = lfProject.tracks.find((track) => track.type === 'video')!;
  const lfClip = createClip({
    kind: 'video',
    name: '余晖拖影画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  lfClip.filter.trail = 70;
  addClip(lfTrack, lfClip, 0);
  const lfOut = path.join(workDir, 'lagfun-out.mp4');
  const lfPlan = buildExportArgs({
    project: lfProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: lfOut,
  });
  const lfArgs = lfPlan.args.join(' ');
  assert.ok(lfArgs.includes('lagfun='), '余晖拖影应映射 lagfun');
  assert.ok(lfArgs.includes('decay='), '余晖拖影应映射 decay');
  run(lfPlan.args, '余晖拖影导出');
  const lfResult = probe(lfOut);
  assert.ok(Math.abs(lfResult.duration - 2) < 0.3, `余晖拖影成片时长应约 2s，实际 ${lfResult.duration}`);
  console.log(`余晖拖影导出通过：${(fs.statSync(lfOut).size / 1024).toFixed(0)} KB，${lfResult.duration.toFixed(2)}s`);
}

// 7.2.1k 自动对比度：histeq 60 经 histeq 滤镜真实渲染
{
  const acProject = createProject('自动对比度', 640, 360, 30);
  const acTrack = acProject.tracks.find((track) => track.type === 'video')!;
  const acClip = createClip({
    kind: 'video',
    name: '自动对比度画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  acClip.filter.autoContrast = 60;
  addClip(acTrack, acClip, 0);
  const acOut = path.join(workDir, 'histeq-out.mp4');
  const acPlan = buildExportArgs({
    project: acProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: acOut,
  });
  const acArgs = acPlan.args.join(' ');
  assert.ok(acArgs.includes('histeq='), '自动对比度应映射 histeq');
  assert.ok(acArgs.includes('strength=') && acArgs.includes('intensity='), '自动对比度应映射 strength/intensity');
  run(acPlan.args, '自动对比度导出');
  const acResult = probe(acOut);
  assert.ok(Math.abs(acResult.duration - 2) < 0.3, `自动对比度成片时长应约 2s，实际 ${acResult.duration}`);
  console.log(`自动对比度导出通过：${(fs.statSync(acOut).size / 1024).toFixed(0)} KB，${acResult.duration.toFixed(2)}s`);
}

// 7.2.1k2 自然饱和度：vibrance 60 经 vibrance 滤镜真实渲染
{
  const vbProject = createProject('自然饱和度', 640, 360, 30);
  const vbTrack = vbProject.tracks.find((track) => track.type === 'video')!;
  const vbClip = createClip({
    kind: 'video',
    name: '自然饱和画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  vbClip.filter.vibrance = 60;
  addClip(vbTrack, vbClip, 0);
  const vbOut = path.join(workDir, 'vibrance-out.mp4');
  const vbPlan = buildExportArgs({
    project: vbProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: vbOut,
  });
  const vbArgs = vbPlan.args.join(' ');
  assert.ok(vbArgs.includes('vibrance='), '自然饱和度应映射 vibrance');
  assert.ok(vbArgs.includes('intensity='), '自然饱和度应映射 intensity');
  run(vbPlan.args, '自然饱和度导出');
  const vbResult = probe(vbOut);
  assert.ok(Math.abs(vbResult.duration - 2) < 0.3, `自然饱和度成片时长应约 2s，实际 ${vbResult.duration}`);
  console.log(`自然饱和度导出通过：${(fs.statSync(vbOut).size / 1024).toFixed(0)} KB，${vbResult.duration.toFixed(2)}s`);
}

// 7.2.2 发光外光晕：叠加轨图片分叉光晕支路（split + gblur 提亮）双层合成
{
  const glowProject = createProject('发光', 640, 360, 30);
  const glowTrack = glowProject.tracks.find((track) => track.type === 'overlay')!;
  const glowPng = path.join(workDir, 'glow.png');
  run(
    ['-f', 'lavfi', '-i', 'color=c=0x40A0FF80:s=180x180:d=1', '-frames:v', '1', '-pix_fmt', 'rgba', glowPng],
    '发光底图生成',
  );
  const glowClip = createClip({
    kind: 'image',
    name: '发光图层',
    source: glowPng,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  glowClip.filter.glow = 60;
  addClip(glowTrack, glowClip, 0);
  const glowOut = path.join(workDir, 'glow-out.mp4');
  const glowPlan = buildExportArgs({
    project: glowProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: glowOut,
  });
  assert.ok(glowPlan.args.join(' ').includes('gblur=sigma=6'), '发光应分叉 gblur 光晕支路');
  run(glowPlan.args, '发光导出');
  const glowResult = probe(glowOut);
  assert.ok(Math.abs(glowResult.duration - 2) < 0.3, `发光成片时长应约 2s，实际 ${glowResult.duration}`);
  assert.ok(glowResult.codecs.includes('video:h264'), `发光成片应为 h264，实际 ${glowResult.codecs.join(',')}`);
  console.log(`发光导出通过：${(fs.statSync(glowOut).size / 1024).toFixed(0)} KB，${glowResult.duration.toFixed(2)}s`);
}

// 7.3 HEVC：libx265 真实渲染，成片流应为 HEVC
{
  const hevcProject = createProject('HEVC', 640, 360, 30);
  const hevcTrack = hevcProject.tracks.find((track) => track.type === 'video')!;
  const hevcClip = createClip({
    kind: 'video',
    name: 'HEVC 画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  addClip(hevcTrack, hevcClip, 0);
  const hevcOut = path.join(workDir, 'hevc-out.mp4');
  const hevcPlan = buildExportArgs({
    project: hevcProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: hevcOut,
    quality: { crf: 24, preset: 'veryfast', audioBitrate: 128, encoder: 'hevc' },
  });
  assert.ok(hevcPlan.args.join(' ').includes('libx265'), 'HEVC 应使用 libx265');
  run(hevcPlan.args, 'HEVC 导出');
  const hevcResult = probe(hevcOut);
  assert.ok(Math.abs(hevcResult.duration - 2) < 0.3, `HEVC 成片时长应约 2s，实际 ${hevcResult.duration}`);
  assert.ok(
    hevcResult.codecs.some((codec) => codec.startsWith('video:') && /hevc|h265/.test(codec)),
    `HEVC 成片应为 hevc，实际 ${hevcResult.codecs.join(',')}`,
  );
  console.log(`HEVC 导出通过：${(fs.statSync(hevcOut).size / 1024).toFixed(0)} KB，${hevcResult.duration.toFixed(2)}s`);
}

// 7.3.0 HEVC CBR：libx265 定码率真实渲染，成片流应为 HEVC
{
  const hevcCbrProject = createProject('HEVC-CBR', 640, 360, 30);
  const hevcCbrTrack = hevcCbrProject.tracks.find((track) => track.type === 'video')!;
  addClip(hevcCbrTrack, createClip({
    kind: 'video',
    name: 'HEVC CBR 画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  }), 0);
  const hevcCbrOut = path.join(workDir, 'hevc-cbr-out.mp4');
  const hevcCbrPlan = buildExportArgs({
    project: hevcCbrProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: hevcCbrOut,
    quality: { crf: 24, preset: 'veryfast', audioBitrate: 128, encoder: 'hevc', rateControl: 'cbr', targetBitrate: 2000 },
  });
  assert.ok(hevcCbrPlan.args.join(' ').includes('-b:v 2000k'), 'HEVC CBR 应带目标码率 2000k');
  assert.ok(!hevcCbrPlan.args.join(' ').includes('-crf'), 'HEVC CBR 不应接 CRF');
  run(hevcCbrPlan.args, 'HEVC CBR 导出');
  const hevcCbrResult = probe(hevcCbrOut);
  assert.ok(Math.abs(hevcCbrResult.duration - 2) < 0.3, `HEVC CBR 成片时长应约 2s，实际 ${hevcCbrResult.duration}`);
  assert.ok(
    hevcCbrResult.codecs.some((codec) => codec.startsWith('video:') && /hevc|h265/.test(codec)),
    `HEVC CBR 成片应为 hevc，实际 ${hevcCbrResult.codecs.join(',')}`,
  );
  console.log(`HEVC CBR 通过：${(fs.statSync(hevcCbrOut).size / 1024).toFixed(0)} KB，${hevcCbrResult.duration.toFixed(2)}s`);
}

// 7.3.1 ProRes：prores_ks HQ 真实渲染，封装 MOV，成片流应为 ProRes
{
  const proresProject = createProject('ProRes', 640, 360, 30);
  const proresTrack = proresProject.tracks.find((track) => track.type === 'video')!;
  addClip(proresTrack, createClip({
    kind: 'video',
    name: 'ProRes 画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  }), 0);
  const proresOut = path.join(workDir, 'prores-out.mov');
  const proresPlan = buildExportArgs({
    project: proresProject,
    format: 'mov',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: proresOut,
    quality: { crf: 24, preset: 'veryfast', audioBitrate: 128, encoder: 'prores' },
  });
  assert.ok(proresPlan.args.join(' ').includes('prores_ks'), 'ProRes 应使用 prores_ks');
  run(proresPlan.args, 'ProRes 导出');
  const proresResult = probe(proresOut);
  assert.ok(Math.abs(proresResult.duration - 2) < 0.3, `ProRes 成片时长应约 2s，实际 ${proresResult.duration}`);
  assert.ok(
    proresResult.codecs.some((codec) => codec.startsWith('video:') && /prores/.test(codec)),
    `ProRes 成片应为 prores，实际 ${proresResult.codecs.join(',')}`,
  );
  console.log(`ProRes 导出通过：${(fs.statSync(proresOut).size / 1024).toFixed(0)} KB，${proresResult.duration.toFixed(2)}s`);
}

// 7.3.2 ProRes 4444：profile 4，4:4:4 像素格式真实渲染
{
  const p444Project = createProject('ProRes4444', 640, 360, 30);
  const p444Track = p444Project.tracks.find((track) => track.type === 'video')!;
  addClip(p444Track, createClip({
    kind: 'video',
    name: '4444 画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  }), 0);
  const p444Out = path.join(workDir, 'prores444-out.mov');
  const p444Plan = buildExportArgs({
    project: p444Project,
    format: 'mov',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: p444Out,
    quality: { crf: 24, preset: 'veryfast', audioBitrate: 128, encoder: 'prores', proresProfile: 4 },
  });
  assert.ok(p444Plan.args.join(' ').includes('-profile:v 4'), '4444 应为 profile 4');
  assert.ok(p444Plan.args.join(' ').includes('yuv444p10le'), '4444 应为 4:4:4 像素格式');
  run(p444Plan.args, 'ProRes 4444 导出');
  const p444Result = probe(p444Out);
  assert.ok(Math.abs(p444Result.duration - 2) < 0.3, `4444 成片时长应约 2s，实际 ${p444Result.duration}`);
  assert.ok(
    p444Result.codecs.some((codec) => codec.startsWith('video:') && /prores/.test(codec)),
    `4444 成片应为 prores，实际 ${p444Result.codecs.join(',')}`,
  );
  console.log(`ProRes 4444 通过：${(fs.statSync(p444Out).size / 1024).toFixed(0)} KB，${p444Result.duration.toFixed(2)}s`);
}

// 7.3.3 ProRes 4444 XQ：profile 5，4:4:4 真实渲染
{
  const xqProject = createProject('ProResXQ', 640, 360, 30);
  const xqTrack = xqProject.tracks.find((track) => track.type === 'video')!;
  addClip(xqTrack, createClip({
    kind: 'video',
    name: 'XQ 画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  }), 0);
  const xqOut = path.join(workDir, 'prores-xq-out.mov');
  const xqPlan = buildExportArgs({
    project: xqProject,
    format: 'mov',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: xqOut,
    quality: { crf: 24, preset: 'veryfast', audioBitrate: 128, encoder: 'prores', proresProfile: 5 },
  });
  assert.ok(xqPlan.args.join(' ').includes('-profile:v 5'), 'XQ 应为 profile 5');
  assert.ok(xqPlan.args.join(' ').includes('yuv444p10le'), 'XQ 应为 4:4:4 像素格式');
  run(xqPlan.args, 'ProRes 4444 XQ 导出');
  const xqResult = probe(xqOut);
  assert.ok(Math.abs(xqResult.duration - 2) < 0.3, `XQ 成片时长应约 2s，实际 ${xqResult.duration}`);
  assert.ok(
    xqResult.codecs.some((codec) => codec.startsWith('video:') && /prores/.test(codec)),
    `XQ 成片应为 prores，实际 ${xqResult.codecs.join(',')}`,
  );
  console.log(`ProRes 4444 XQ 通过：${(fs.statSync(xqOut).size / 1024).toFixed(0)} KB，${xqResult.duration.toFixed(2)}s`);
}

// 7.4 WebM：VP9 + Opus 真实渲染
{
  const webmProject = createProject('WebM', 640, 360, 30);
  const webmTrack = webmProject.tracks.find((track) => track.type === 'video')!;
  const webmAudioTrack = webmProject.tracks.find((track) => track.type === 'audio')!;
  addClip(
    webmTrack,
    createClip({ kind: 'video', name: 'WebM 画面', source, sourceDuration: 2, duration: 2, start: 0, hasAudio: false }),
    0,
  );
  addClip(
    webmAudioTrack,
    createClip({ kind: 'audio', name: 'WebM 声音', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true }),
    0,
  );
  const webmOut = path.join(workDir, 'webm-out.webm');
  const webmPlan = buildExportArgs({
    project: webmProject,
    format: 'webm',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: webmOut,
    quality: { crf: 28, preset: 'veryfast', audioBitrate: 128 },
  });
  assert.ok(webmPlan.args.join(' ').includes('libvpx-vp9'), 'WebM 应使用 VP9');
  assert.ok(webmPlan.args.join(' ').includes('libopus'), 'WebM 应使用 Opus');
  run(webmPlan.args, 'WebM 导出');
  const webmResult = probe(webmOut);
  assert.ok(Math.abs(webmResult.duration - 2) < 0.3, `WebM 成片时长应约 2s，实际 ${webmResult.duration}`);
  assert.ok(
    webmResult.codecs.some((codec) => codec.startsWith('video:') && /vp9|vp8/.test(codec)),
    `WebM 成片应为 VP9，实际 ${webmResult.codecs.join(',')}`,
  );
  assert.ok(
    webmResult.codecs.some((codec) => codec.startsWith('audio:') && /opus|vorbis/.test(codec)),
    `WebM 音频应为 Opus，实际 ${webmResult.codecs.join(',')}`,
  );
  console.log(`WebM 导出通过：${(fs.statSync(webmOut).size / 1024).toFixed(0)} KB，${webmResult.duration.toFixed(2)}s`);
}

// 7.4.1 WebM CBR：VP9 定码率 + Opus 真实渲染
{
  const webmCbrProject = createProject('WebM-CBR', 640, 360, 30);
  const webmCbrTrack = webmCbrProject.tracks.find((track) => track.type === 'video')!;
  const webmCbrAudioTrack = webmCbrProject.tracks.find((track) => track.type === 'audio')!;
  addClip(webmCbrTrack, createClip({ kind: 'video', name: 'WebM CBR 画面', source, sourceDuration: 2, duration: 2, start: 0, hasAudio: false }), 0);
  addClip(webmCbrAudioTrack, createClip({ kind: 'audio', name: 'WebM CBR 声音', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true }), 0);
  const webmCbrOut = path.join(workDir, 'webm-cbr-out.webm');
  const webmCbrPlan = buildExportArgs({
    project: webmCbrProject,
    format: 'webm',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: webmCbrOut,
    quality: { crf: 30, preset: 'veryfast', audioBitrate: 128, rateControl: 'cbr', targetBitrate: 1500 },
  });
  assert.ok(webmCbrPlan.args.join(' ').includes('-b:v 1500k'), 'WebM CBR 应带目标码率 1500k');
  assert.ok(!webmCbrPlan.args.join(' ').includes('-crf'), 'WebM CBR 不应接 CRF');
  run(webmCbrPlan.args, 'WebM CBR 导出');
  const webmCbrResult = probe(webmCbrOut);
  assert.ok(Math.abs(webmCbrResult.duration - 2) < 0.3, `WebM CBR 成片时长应约 2s，实际 ${webmCbrResult.duration}`);
  assert.ok(
    webmCbrResult.codecs.some((codec) => codec.startsWith('video:') && /vp9|vp8/.test(codec)),
    `WebM CBR 成片应为 VP9，实际 ${webmCbrResult.codecs.join(',')}`,
  );
  console.log(`WebM CBR 通过：${(fs.statSync(webmCbrOut).size / 1024).toFixed(0)} KB，${webmCbrResult.duration.toFixed(2)}s`);
}

// 7.4.2 WebM two-pass：VP9 两遍统计 + 按目标码率出成片
{
  const webmTpProject = createProject('WebM-two-pass', 640, 360, 30);
  const webmTpTrack = webmTpProject.tracks.find((track) => track.type === 'video')!;
  const webmTpAudioTrack = webmTpProject.tracks.find((track) => track.type === 'audio')!;
  addClip(webmTpTrack, createClip({ kind: 'video', name: 'WebM two-pass 画面', source, sourceDuration: 2, duration: 2, start: 0, hasAudio: false }), 0);
  addClip(webmTpAudioTrack, createClip({ kind: 'audio', name: 'WebM two-pass 声音', source: tone, sourceDuration: 3, duration: 2, start: 0, hasAudio: true }), 0);
  const webmTpOut = path.join(workDir, 'webm-tp-out.webm');
  const webmTpPlan = buildExportArgs({
    project: webmTpProject,
    format: 'webm',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: webmTpOut,
    quality: { crf: 30, preset: 'veryfast', audioBitrate: 128, targetBitrate: 1500, twoPass: true },
  });
  assert.ok(webmTpPlan.args.join(' ').includes('-b:v 1500k'), 'WebM two-pass 应带目标码率 1500k');
  assert.ok(!webmTpPlan.args.join(' ').includes('-crf'), 'WebM two-pass 不应带 CRF');
  const webmTpLog = path.join(workDir, 'vp9pass');
  const webmTpPass1 = [...webmTpPlan.args];
  webmTpPass1.pop();
  webmTpPass1.push('-an', '-pass', '1', '-passlogfile', webmTpLog, '-f', 'null', '-');
  run(webmTpPass1, 'WebM two-pass 第一遍统计');
  const webmTpPass2 = [...webmTpPlan.args, '-pass', '2', '-passlogfile', webmTpLog];
  run(webmTpPass2, 'WebM two-pass 第二遍编码');
  const webmTpResult = probe(webmTpOut);
  assert.ok(Math.abs(webmTpResult.duration - 2) < 0.3, `WebM two-pass 成片时长应约 2s，实际 ${webmTpResult.duration}`);
  assert.ok(
    webmTpResult.codecs.some((codec) => codec.startsWith('video:') && /vp9|vp8/.test(codec)),
    `WebM two-pass 成片应为 VP9，实际 ${webmTpResult.codecs.join(',')}`,
  );
  console.log(`WebM two-pass 通过：${(fs.statSync(webmTpOut).size / 1024).toFixed(0)} KB，${webmTpResult.duration.toFixed(2)}s`);
}

// 7.5 two-pass：第一遍统计（null 输出），第二遍按日志出成片
{
  const tpProject = createProject('two-pass', 640, 360, 30);
  const tpTrack = tpProject.tracks.find((track) => track.type === 'video')!;
  addClip(
    tpTrack,
    createClip({ kind: 'video', name: 'two-pass 画面', source, sourceDuration: 2, duration: 2, start: 0, hasAudio: false }),
    0,
  );
  const tpOut = path.join(workDir, 'tp-out.mp4');
  const tpPlan = buildExportArgs({
    project: tpProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: tpOut,
    quality: { crf: 20, preset: 'veryfast', audioBitrate: 128, targetBitrate: 2000, twoPass: true },
  });
  assert.ok(tpPlan.args.join(' ').includes('-b:v 2000k'), 'two-pass 应按目标码率 2000k');
  assert.ok(!tpPlan.args.includes('-crf'), 'two-pass 不应带 CRF');
  const logBase = path.join(workDir, 'x264pass');
  const pass1 = [...tpPlan.args];
  pass1.pop();
  pass1.push('-an', '-pass', '1', '-passlogfile', logBase, '-f', 'null', '-');
  run(pass1, 'two-pass 第一遍统计');
  const pass2 = [...tpPlan.args, '-pass', '2', '-passlogfile', logBase];
  run(pass2, 'two-pass 第二遍编码');
  const tpResult = probe(tpOut);
  assert.ok(Math.abs(tpResult.duration - 2) < 0.3, `two-pass 成片时长应约 2s，实际 ${tpResult.duration}`);
  assert.ok(tpResult.codecs.includes('video:h264'), `two-pass 成片应为 h264，实际 ${tpResult.codecs.join(',')}`);
  console.log(`two-pass 导出通过：${(fs.statSync(tpOut).size / 1024).toFixed(0)} KB，${tpResult.duration.toFixed(2)}s`);
}

// 7.5b HEVC two-pass：libx265 两遍统计 + 按目标码率出成片
{
  const hevcTpProject = createProject('HEVC two-pass', 640, 360, 30);
  const hevcTpTrack = hevcTpProject.tracks.find((track) => track.type === 'video')!;
  addClip(
    hevcTpTrack,
    createClip({ kind: 'video', name: 'HEVC two-pass 画面', source, sourceDuration: 2, duration: 2, start: 0, hasAudio: false }),
    0,
  );
  const hevcTpOut = path.join(workDir, 'hevc-tp-out.mp4');
  const hevcTpPlan = buildExportArgs({
    project: hevcTpProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: hevcTpOut,
    quality: { crf: 20, preset: 'veryfast', audioBitrate: 128, encoder: 'hevc', targetBitrate: 2000, twoPass: true },
  });
  assert.ok(hevcTpPlan.args.join(' ').includes('-b:v 2000k'), 'HEVC two-pass 应按目标码率 2000k');
  assert.ok(!hevcTpPlan.args.includes('-crf'), 'HEVC two-pass 不应带 CRF');
  const hevcLogBase = path.join(workDir, 'x265pass');
  const hevcPass1 = [...hevcTpPlan.args];
  hevcPass1.pop();
  hevcPass1.push('-an', '-pass', '1', '-passlogfile', hevcLogBase, '-f', 'null', '-');
  run(hevcPass1, 'HEVC two-pass 第一遍统计');
  const hevcPass2 = [...hevcTpPlan.args, '-pass', '2', '-passlogfile', hevcLogBase];
  run(hevcPass2, 'HEVC two-pass 第二遍编码');
  const hevcTpResult = probe(hevcTpOut);
  assert.ok(Math.abs(hevcTpResult.duration - 2) < 0.3, `HEVC two-pass 成片时长应约 2s，实际 ${hevcTpResult.duration}`);
  assert.ok(
    hevcTpResult.codecs.some((codec) => codec.startsWith('video:') && /hevc|h265/.test(codec)),
    `HEVC two-pass 成片应为 hevc，实际 ${hevcTpResult.codecs.join(',')}`,
  );
  console.log(`HEVC two-pass 通过：${(fs.statSync(hevcTpOut).size / 1024).toFixed(0)} KB，${hevcTpResult.duration.toFixed(2)}s`);
}

// 7.6 混合模式：multiply 铺满叠加轨真实叠加
{
  const blendProject = createProject('混合', 640, 360, 30);
  const blendTrack = blendProject.tracks.find((track) => track.type === 'video')!;
  const blendOverlay = blendProject.tracks.find((track) => track.type === 'overlay')!;
  const blendBase = createClip({ kind: 'video', name: '底', source, sourceDuration: 2, duration: 2, start: 0, hasAudio: false });
  const blendTop = createClip({ kind: 'video', name: '混合层', source, sourceDuration: 2, duration: 2, start: 0, hasAudio: false });
  blendTop.blend = 'multiply';
  addClip(blendTrack, blendBase, 0);
  addClip(blendOverlay, blendTop, 0);
  blendTop.start = 0;
  const blendOut = path.join(workDir, 'blend-out.mp4');
  const blendPlan = buildExportArgs({
    project: blendProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: blendOut,
  });
  assert.ok(blendPlan.args.join(' ').includes('blend=all_mode=multiply'), '混合层应走 multiply blend');
  run(blendPlan.args, '混合模式导出');
  const blendResult = probe(blendOut);
  assert.ok(Math.abs(blendResult.duration - 2) < 0.3, `混合成片时长应约 2s，实际 ${blendResult.duration}`);
  assert.ok(blendResult.codecs.includes('video:h264'), `混合成片应为 h264，实际 ${blendResult.codecs.join(',')}`);
  console.log(`混合模式导出通过：${(fs.statSync(blendOut).size / 1024).toFixed(0)} KB，${blendResult.duration.toFixed(2)}s`);
}

// 8. 分段渲染 + concat：片段多到需要切段时，真实跑一遍看总时长能不能对上
{
  const segmentProject = createProject('分段导出', 320, 180, 20);
  const segmentTrack = segmentProject.tracks.find((track) => track.type === 'video')!;
  for (let index = 0; index < 60; index += 1) {
    addClip(
      segmentTrack,
      createClip({
        kind: 'video',
        name: `片段 ${index}`,
        source,
        sourceDuration: 2,
        duration: 1,
        start: index,
        hasAudio: false,
      }),
      index,
    );
  }

  const segments = planSegments(segmentProject);
  assert.ok(segments.length > 1, `60 个片段应触发分段，实际 ${segments.length} 段`);

  const segmentFiles: string[] = [];
  for (const [index, segment] of segments.entries()) {
    const subProject = sliceProject(segmentProject, segment);
    const segmentPath = path.join(workDir, `seg-${String(index).padStart(3, '0')}.mp4`);
    const plan = buildExportArgs({
      project: subProject,
      format: 'mp4',
      width: 320,
      height: 180,
      fps: 20,
      outputPath: segmentPath,
      quality: { crf: 28, preset: 'ultrafast', audioBitrate: 128 },
      durationOverride: segment.end - segment.start,
    });
    run(plan.args, `分段渲染第 ${index + 1} 段`);
    const info = probe(segmentPath);
    assert.ok(
      Math.abs(info.duration - (segment.end - segment.start)) < 0.2,
      `第 ${index + 1} 段时长应等于窗口长度 ${(segment.end - segment.start).toFixed(2)}s，实际 ${info.duration}`,
    );
    segmentFiles.push(segmentPath);
  }

  const listPath = path.join(workDir, 'segments.txt');
  fs.writeFileSync(
    listPath,
    `${segmentFiles.map((file) => `file '${file.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n')}\n`,
  );
  const joinedPath = path.join(workDir, 'segmented-out.mp4');
  run(
    ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', joinedPath],
    '分段拼接',
  );

  const joined = probe(joinedPath);
  assert.ok(
    Math.abs(joined.duration - 60) < 1,
    `分段拼接总时长应约 60s，实际 ${joined.duration}`,
  );
  assert.ok(joined.codecs.includes('video:h264'), '分段拼接结果应为 h264');
  console.log(
    `分段拼接通过：${segments.length} 段，${(fs.statSync(joinedPath).size / 1024).toFixed(0)} KB，${joined.duration.toFixed(2)}s`,
  );
}

// 12. 多文件合并：异分辨率 / 帧率 / 有无音频，归一化到基准画幅后 concat
{
  const mergeA = path.join(workDir, 'merge-a.mp4');
  const mergeB = path.join(workDir, 'merge-b.mp4');
  run(
    ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-c:a', 'aac', mergeA],
    '合并段 1（640x360 / 25fps / 带音频）',
  );
  run(
    ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=1080x1920:rate=30', '-c:v', 'libx264', '-an', mergeB],
    '合并段 2（1080x1920 / 30fps / 无音频）',
  );
  const mergeMetas: MergeMeta[] = [
    { width: 640, height: 360, duration: 2, hasAudio: true },
    { width: 1080, height: 1920, duration: 2, hasAudio: false },
  ];
  const mergeOut = path.join(workDir, 'merge-out.mp4');
  const mergeArgs = buildMergeArgs([mergeA, mergeB], mergeMetas, mergeOut);
  const mergeCmd = mergeArgs.join(' ');
  assert.ok(mergeCmd.includes('scale=640:360'), '合并应统一缩放到基准 640x360');
  assert.ok(mergeCmd.includes('anullsrc=r=44100:cl=stereo:d=2'), '无音频段应补限长静音');
  assert.ok(mergeCmd.includes('concat=n=2:v=1:a=1'), '合并应两路音视频 concat');
  run(mergeArgs, '多文件合并导出');
  const mergeResult = probe(mergeOut);
  assert.ok(Math.abs(mergeResult.duration - 4) < 0.3, `合并成片总时长应约 4s，实际 ${mergeResult.duration}`);
  assert.ok(mergeResult.codecs.includes('video:h264'), `合并成片应为 h264，实际 ${mergeResult.codecs.join(',')}`);
  assert.ok(mergeResult.codecs.includes('audio:aac'), `合并成片应含 aac 音轨，实际 ${mergeResult.codecs.join(',')}`);
  const sizeProbe = spawnSync(
    ffprobe,
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', mergeOut],
    { encoding: 'utf8' },
  );
  const [outW, outH] = sizeProbe.stdout.trim().split(',').map(Number);
  assert.ok(outW === 640 && outH === 360, `合并成片应归一化为 640x360，实际 ${outW}x${outH}`);
  console.log(`多文件合并通过：${(fs.statSync(mergeOut).size / 1024).toFixed(0)} KB，${mergeResult.duration.toFixed(2)}s，${outW}x${outH}`);
}

// 转格式：音频 wav → mp3；彩色视频 → mp4
{
  const mp3Out = path.join(workDir, 'converted.mp3');
  const mp3Args = buildConvertArgs(tone, mp3Out, 'mp3', { hasVideo: false, hasAudio: true });
  run(mp3Args, '转格式 MP3');
  const mp3Result = probe(mp3Out);
  assert.ok(mp3Result.codecs.includes('audio:mp3'), `MP3 应为 mp3 编码，实际 ${mp3Result.codecs.join(',')}`);
  console.log(`转格式 MP3 通过：${(fs.statSync(mp3Out).size / 1024).toFixed(0)} KB，${mp3Result.duration.toFixed(2)}s`);

  const srcVideo = path.join(workDir, 'convert-src.mp4');
  run(['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:d=2', srcVideo], '生成转格式源视频');
  const mp4Out = path.join(workDir, 'converted.mp4');
  const mp4Args = buildConvertArgs(srcVideo, mp4Out, 'mp4', { hasVideo: true, hasAudio: true });
  run(mp4Args, '转格式 MP4');
  const mp4Result = probe(mp4Out);
  assert.ok(mp4Result.codecs.includes('video:h264'), `MP4 应为 h264，实际 ${mp4Result.codecs.join(',')}`);
  assert.ok(Math.abs(mp4Result.duration - 2) < 0.3, `转格式时长应约 2s，实际 ${mp4Result.duration}`);
  console.log(`转格式 MP4 通过：${(fs.statSync(mp4Out).size / 1024).toFixed(0)} KB，${mp4Result.duration.toFixed(2)}s`);
}

// 调整图层：调整层调色合并到时段重叠的下层片段，自身不产生独立输入/叠加
{
  const adjProject = createProject('调整图层', 640, 360, 30);
  const adjVideoTrack = adjProject.tracks.find((track) => track.type === 'video')!;
  const adjOverlayTrack = adjProject.tracks.find((track) => track.type === 'overlay')!;
  const baseClip = createClip({
    kind: 'video',
    name: '下层画面',
    source,
    sourceDuration: 2,
    duration: 2,
    start: 0,
    hasAudio: false,
  });
  const adjustClip = createClip({
    kind: 'adjust',
    name: '调整图层',
    duration: 2,
    start: 0,
  });
  adjustClip.filter.temperature = 60;
  adjustClip.filter.hue = 30;
  adjustClip.filter.hslColor = 'r';
  adjustClip.filter.hslSaturation = 60;
  addClip(adjVideoTrack, baseClip, 0);
  addClip(adjOverlayTrack, adjustClip, 0);

  const adjOut = path.join(workDir, 'adjustment-out.mp4');
  const adjPlan = buildExportArgs({
    project: adjProject,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: adjOut,
  });
  const adjFilter = adjPlan.args.join(' ');
  assert.ok(adjFilter.includes('hue=h=30'), '调整层色相应合并到下层片段滤镜链');
  assert.ok(adjFilter.includes('huesaturation='), '调整层定向饱和应合并到下层片段');
  assert.ok(adjFilter.includes('colorbalance='), '调整层色温应合并到下层片段');
  run(adjPlan.args, '调整图层导出');
  const adjResult = probe(adjOut);
  assert.ok(Math.abs(adjResult.duration - 2) < 0.3, `调整图层成片时长应约 2s，实际 ${adjResult.duration}`);
  assert.ok(adjResult.codecs.includes('video:h264'), `调整图层成片应为 h264，实际 ${adjResult.codecs.join(',')}`);
  console.log(`调整图层通过：${(fs.statSync(adjOut).size / 1024).toFixed(0)} KB，${adjResult.duration.toFixed(2)}s`);
}

// 7.3 缩略图网格：buildThumbArgs 经 tile 滤镜真实渲染单张 JPG
{
  const thumbOut = path.join(workDir, 'strip_out.jpg');
  const thumbArgs = buildThumbArgs(source, thumbOut, { cols: 4, frames: 8, thumbW: 320, duration: 2 });
  const thumbVf = thumbArgs[thumbArgs.indexOf('-vf') + 1];
  assert.ok(thumbVf.includes('tile=4x2'), '网格应为 4 列 2 行');
  run(thumbArgs, '缩略图网格导出');
  assert.ok(fs.existsSync(thumbOut), '缩略图网格 JPG 应生成');
  const thumbStat = fs.statSync(thumbOut);
  assert.ok(thumbStat.size > 1000, `缩略图网格应有内容，实际 ${thumbStat.size} 字节`);
  console.log(`缩略图网格通过：${(thumbStat.size / 1024).toFixed(0)} KB`);
}

console.log(`\n真实导出验证通过，产物保留在 ${workDir}`);
