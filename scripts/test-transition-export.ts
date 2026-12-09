/**
 * 转场导出临时验证：生成两段不同颜色的视频，拼在一起并加「叠化」，
 * 用内置 ffmpeg 真跑一次，确认 filter_complex 里的 alpha fade 可用。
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
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'okvideo-transition-'));
const red = path.join(workDir, 'red.mp4');
const blue = path.join(workDir, 'blue.mp4');

function run(args: string[], label: string): void {
  const result = spawnSync(ffmpeg, args, { encoding: 'utf8' });
  if (result.status !== 0) {
    console.error(result.stderr?.slice(-1500));
    throw new Error(`${label} 失败`);
  }
}

/** 取某区域的平均色，用来确认滑动转场前后画面各占哪一半 */
function sampleRegion(
  file: string,
  time: number,
  x: number,
  y: number,
  w: number,
  h: number,
): [number, number, number] {
  const result = spawnSync(
    ffmpeg,
    [
      '-ss',
      String(time),
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      `crop=${w}:${h}:${x}:${y},scale=1:1`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    {},
  );
  const data = result.stdout;
  return [data[0], data[1], data[2]];
}

run(['-y', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', red], '生成红色素材');
run(['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', blue], '生成蓝色素材');

const project = createProject('transition-test', 640, 360, 30);
const track = project.tracks.find((item) => item.type === 'video')!;
const a = createClip({
  kind: 'video',
  name: 'red.mp4',
  source: red,
  sourceDuration: 2,
  duration: 2,
  start: 0,
  hasAudio: false,
});
addClip(track, a, 0);
const b = createClip({
  kind: 'video',
  name: 'blue.mp4',
  source: blue,
  sourceDuration: 2,
  duration: 2,
  start: 2,
  hasAudio: false,
});
b.transition = { kind: 'dissolve', duration: 0.6 };
addClip(track, b, 2);

for (const kind of [
  'dissolve',
  'black',
  'white',
  'slideLeft',
  'slideRight',
  'slideUp',
  'slideDown',
] as const) {
  b.transition = { kind, duration: 0.6 };
  const plan = buildExportArgs({
    project,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: path.join(workDir, `${kind}.mp4`),
  });
  run(plan.args, `${kind} 导出`);
  const output = path.join(workDir, `${kind}.mp4`);
  assert.ok(fs.statSync(output).size > 1000, `${kind} 输出过小`);
  console.log(`${kind} 导出通过（${fs.statSync(output).size} 字节）`);

  // 关键帧颜色：转场中点不应还是纯红或纯蓝
  if (kind === 'dissolve') {
    const color = sampleRegion(output, 2.0, 0, 0, 640, 360);
    console.log(`  叠化中点画面 ≈ rgb(${color.join(', ')})`);
    assert.ok(color[2] > 60 && color[0] > 60, '叠化中点应是红蓝混合');
  } else if (kind === 'black') {
    const color = sampleRegion(output, 2.0, 0, 0, 640, 360);
    console.log(`  黑场中点画面 ≈ rgb(${color.join(', ')})`);
    assert.ok(color[0] < 100 && color[1] < 100 && color[2] < 100, '黑场中点应接近黑色');
  } else if (kind === 'white') {
    const color = sampleRegion(output, 2.0, 0, 0, 640, 360);
    console.log(`  白场中点画面 ≈ rgb(${color.join(', ')})`);
    assert.ok(color[0] > 150 && color[1] > 150 && color[2] > 150, '白场中点应接近白色');
  } else {
    // 滑动转场进行到一半时，新画面应刚好占住一半，旧画面仍占另一半。
    // xfade slide 方向：slideleft 新轨从右滑入，slideright 从左滑入，
    // slideup 从下滑入，slidedown 从上滑入。
    const halves: Record<string, [[number, number, number, number], [number, number, number, number]]> = {
      slideLeft: [
        [320, 0, 320, 360],
        [0, 0, 320, 360],
      ],
      slideRight: [
        [0, 0, 320, 360],
        [320, 0, 320, 360],
      ],
      slideUp: [
        [0, 180, 640, 180],
        [0, 0, 640, 180],
      ],
      slideDown: [
        [0, 0, 640, 180],
        [0, 180, 640, 180],
      ],
    };
    const [newBox, oldBox] = halves[kind];
    const fresh = sampleRegion(output, 2.0, ...newBox);
    const old = sampleRegion(output, 2.0, ...oldBox);
    console.log(`  ${kind} 中点：新画面 ≈ rgb(${fresh.join(', ')})，旧画面 ≈ rgb(${old.join(', ')})`);
    assert.ok(fresh[2] > 80 && fresh[0] < 60, `${kind} 新画面应占住滑动方向的一半`);
    assert.ok(old[0] > 80 && old[2] < 60, `${kind} 旧画面应保持另一半不变`);
  }
}

console.log(`临时目录：${workDir}`);
