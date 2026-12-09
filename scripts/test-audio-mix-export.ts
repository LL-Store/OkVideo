/**
 * 音频链路真实导出：轨道增益 / 声像 / 片段滤镜 / 自动闪避 / 混音限幅。
 * 用内置 ffmpeg 生成带声音的视频与原声，再走完整导出流程。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildExportArgs } from '../src/export/buildCommand.ts';
import { createClip, createProject, defaultAudioFilter } from '../src/constants.ts';
import { addClip } from '../src/timeline/ops.ts';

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
if (!fs.existsSync(ffmpeg)) {
  console.error(`找不到内置 ffmpeg：${toolDir}\n请先运行 npm run ffmpeg:fetch`);
  process.exit(1);
}

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'okvideo-audio-'));
const voice = path.join(workDir, 'voice.mp4');
const music = path.join(workDir, 'music.wav');

function run(args: string[], label: string): string {
  const result = spawnSync(ffmpeg, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error(result.stderr?.slice(-2000));
    throw new Error(`${label} 失败（退出码 ${result.status}）`);
  }
  return result.stderr ?? '';
}

// 带原声的“视频轨素材”，以及一条背景音乐
run(
  [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x203040:s=320x180:r=30:d=4',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=880:duration=4',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    voice,
  ],
  '生成带音频的视频',
);
run(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=5', music], '生成背景音乐');

const project = createProject('音频链路', 640, 360, 30);
const videoTrack = project.tracks.find((track) => track.type === 'video')!;
const audioTrack = project.tracks.find((track) => track.type === 'audio')!;

addClip(
  videoTrack,
  createClip({
    kind: 'video',
    name: '带原声画面',
    source: voice,
    sourceDuration: 4,
    duration: 4,
    start: 0,
    hasAudio: true,
  }),
  0,
);

const musicClip = createClip({
  kind: 'audio',
  name: '背景音乐',
  source: music,
  sourceDuration: 5,
  duration: 5,
  start: 0,
  hasAudio: true,
});
musicClip.audioFilter = {
  ...defaultAudioFilter(),
  denoise: 40,
  echo: 30,
  compressor: 50,
  normalize: true,
  eqLow: -3,
  eqMid: 2,
  eqHigh: 4,
};
addClip(audioTrack, musicClip, 0);

// 轨道参数：增益 + 偏左声像 + 自动闪避
audioTrack.volume = 0.7;
audioTrack.pan = -0.5;
audioTrack.ducking = true;
audioTrack.duckLevel = 0.3;
audioTrack.duckAttack = 0.12;
audioTrack.duckRelease = 0.5;
audioTrack.duckTriggers = [videoTrack.id];

const output = path.join(workDir, 'out.mp4');
const plan = buildExportArgs({
  project,
  format: 'mp4',
  width: 640,
  height: 360,
  fps: 30,
  outputPath: output,
});
run(plan.args, '音频滤镜导出');

const probe = spawnSync(
  ffprobe,
  ['-v', 'error', '-show_entries', 'format=duration', '-show_entries', 'stream=codec_type,codec_name', '-of', 'json', output],
  { encoding: 'utf8' },
);
if (probe.status !== 0) throw new Error(`ffprobe 失败：${probe.stderr}`);
const info = JSON.parse(probe.stdout) as {
  format: { duration: string };
  streams: { codec_type: string; codec_name: string }[];
};
assert.ok(fs.statSync(output).size > 10000, `导出体积异常：${fs.statSync(output).size}`);
assert.ok(Math.abs(Number(info.format.duration) - 5) < 0.5, `时长应约 5s，实际 ${info.format.duration}`);
assert.ok(info.streams.some((stream) => stream.codec_type === 'audio'), '应含音轨');
console.log(
  `音频链路通过：${(fs.statSync(output).size / 1024).toFixed(0)} KB，${Number(info.format.duration).toFixed(2)}s，${info.streams
    .map((stream) => `${stream.codec_type}:${stream.codec_name}`)
    .join(' / ')}`,
);
console.log(`产物保留在 ${workDir}`);
