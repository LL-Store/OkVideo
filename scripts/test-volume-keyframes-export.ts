/**
 * 音量关键帧真实导出：正弦音 3 秒，0s 音量 0，2.5s 音量 1。
 * 导出 MP3 后比较开头与结尾的平均电平，确认音量真的随时间上升。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildExportArgs } from '../src/export/buildCommand.ts';
import { createClip, createProject } from '../src/constants.ts';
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
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'okvideo-volume-kf-'));
const source = path.join(workDir, 'tone.wav');
const output = path.join(workDir, 'out.mp3');

function run(args: string[], label: string): string {
  const result = spawnSync(ffmpeg, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error(result.stderr?.slice(-1500));
    throw new Error(`${label} 失败`);
  }
  return result.stderr ?? '';
}

function meanVolume(file: string, start: number, duration: number): number {
  const text = run(
    ['-y', '-ss', String(start), '-t', String(duration), '-i', file, '-af', 'volumedetect', '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null'],
    '电平检测',
  );
  const match = text.match(/mean_volume:\s*(-?\d+(?:\.\d+)?) dB/);
  assert.ok(match, '应输出 mean_volume');
  return Number(match[1]);
}

run(['-y', '-f', 'lavfi', '-i', 'sine=440:d=3', '-ar', '44100', source], '生成正弦音');

const project = createProject('volume-keyframe-test', 640, 360, 30);
const audioTrack = project.tracks.find((track) => track.type === 'audio')!;
const clip = createClip({
  kind: 'audio',
  name: 'tone.wav',
  source,
  sourceDuration: 3,
  duration: 3,
  start: 0,
  hasAudio: true,
});
clip.volume = 1;
clip.volumeKeyframes = [
  { time: 0, volume: 0 },
  { time: 2.5, volume: 1 },
];
addClip(audioTrack, clip, 0);

const plan = buildExportArgs({ project, format: 'mp3', width: 640, height: 360, fps: 30, outputPath: output });
run(plan.args, '导出 MP3');
assert.ok(fs.statSync(output).size > 1000, 'MP3 输出过小');

const early = meanVolume(output, 0.05, 0.4);
const late = meanVolume(output, 2.45, 0.4);
console.log(`开销电平 ${early} dB，结尾电平 ${late} dB`);
assert.ok(late - early > 15, `结尾应明显比开头响（差值 ${late - early} dB）`);
console.log(`音量关键帧真实导出通过：${fs.statSync(output).size} 字节；临时目录 ${workDir}`);
