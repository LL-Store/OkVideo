/**
 * 变速真实导出验证：用内置 ffmpeg 渲染 2x 与 0.5x 片段，检查成片时长。
 *
 *   npm run ffmpeg:fetch
 *   npm run test:speed:real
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
const ffprobe = path.join(toolDir, `ffprobe${exe}`);

if (!fs.existsSync(ffmpeg) || !fs.existsSync(ffprobe)) {
  console.error(`找不到内置 ffmpeg：${toolDir}\n请先运行 npm run ffmpeg:fetch`);
  process.exit(1);
}

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'okvideo-speed-'));
console.log(`临时目录：${workDir}`);

function run(args: string[], label: string): void {
  const result = spawnSync(ffmpeg, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error(result.stderr?.slice(-2000));
    throw new Error(`${label} 失败（退出码 ${result.status}）`);
  }
}

function probe(file: string): { duration: number; codecs: string[] } {
  const result = spawnSync(
    ffprobe,
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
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
    format: { duration: string };
    streams: { codec_type: string; codec_name: string }[];
  };
  return {
    duration: Number(data.format.duration),
    codecs: data.streams.map((stream) => `${stream.codec_type}:${stream.codec_name}`),
  };
}

/** 生成一段带音轨的测试视频 */
function makeSource(name: string, seconds: number): string {
  const file = path.join(workDir, name);
  run(
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `testsrc=size=320x180:rate=30:duration=${seconds}`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${seconds}`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      file,
    ],
    `生成 ${name}`,
  );
  return file;
}

function exportSpeed(source: string, speed: number, sourceSeconds: number, expected: number): string {
  const project = createProject(`变速 ${speed}x`, 640, 360, 30);
  const videoTrack = project.tracks.find((track) => track.type === 'video')!;
  const clip = createClip({
    kind: 'video',
    name: '测试视频',
    source,
    sourceDuration: sourceSeconds,
    duration: sourceSeconds / speed,
    start: 0,
    hasAudio: true,
  });
  clip.speed = speed;
  clip.outPoint = sourceSeconds;
  addClip(videoTrack, clip, 0);

  // 再拼一段纯色，覆盖“变速片段 + 后接片段 + 叠化”的组合
  const color = createClip({ kind: 'color', name: '尾场', color: '#203040', duration: 1, start: 0 });
  color.transition = { kind: 'dissolve', duration: 0.4 };
  addClip(videoTrack, color, clip.duration);

  const out = path.join(workDir, `speed-${speed}.mp4`);
  const plan = buildExportArgs({
    project,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: out,
  });
  run(plan.args, `${speed}x 导出`);

  const info = probe(out);
  assert.ok(fs.statSync(out).size > 10000, `${speed}x 产物体积异常`);
  assert.ok(
    Math.abs(info.duration - expected) < 0.35,
    `${speed}x 时长应约 ${expected}s，实际 ${info.duration}`,
  );
  assert.ok(info.codecs.some((codec) => codec.startsWith('audio:')), `${speed}x 应保留音轨`);
  console.log(`${speed}x 通过：${info.duration.toFixed(2)}s，${info.codecs.join(' / ')}`);
  return out;
}

const fastSource = makeSource('source-4s.mp4', 4);
exportSpeed(fastSource, 2, 4, 3); // 2s 画面 + 1s 尾场

const slowSource = makeSource('source-2s.mp4', 2);
exportSpeed(slowSource, 0.5, 2, 5); // 4s 画面 + 1s 尾场

console.log(`\n变速导出验证通过，产物保留在 ${workDir}`);
