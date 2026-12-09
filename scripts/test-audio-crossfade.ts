/**
 * 拼接点音频交叉淡化真实导出：两段 4 秒视频各裁剪到 3 秒（留 1 秒余量），
 * 加 0.8 秒叠化后导出，确认 ffmpeg 能完整执行音频延展 + 淡出/淡入。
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
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'okvideo-crossfade-'));
const first = path.join(workDir, 'first.mp4');
const second = path.join(workDir, 'second.mp4');
const output = path.join(workDir, 'out.mp4');

function run(args: string[], label: string): void {
  const result = spawnSync(ffmpeg, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error(result.stderr?.slice(-1500));
    throw new Error(`${label} 失败`);
  }
}

run(
  [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=4',
    '-f', 'lavfi', '-i', 'sine=440:d=4',
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', first,
  ],
  '生成第一段',
);
run(
  [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=4',
    '-f', 'lavfi', '-i', 'sine=880:d=4',
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', second,
  ],
  '生成第二段',
);

const project = createProject('audio-crossfade', 320, 180, 30);
const track = project.tracks.find((item) => item.type === 'video')!;
const a = createClip({
  kind: 'video', name: 'first', source: first, sourceDuration: 4, duration: 3, start: 0, hasAudio: true,
});
a.outPoint = 3;
const b = createClip({
  kind: 'video', name: 'second', source: second, sourceDuration: 4, duration: 3, start: 3, hasAudio: true,
});
b.outPoint = 3;
b.transition = { kind: 'dissolve', duration: 0.8 };
addClip(track, a, 0);
addClip(track, b, 3);

const plan = buildExportArgs({
  project,
  format: 'mp4',
  width: 320,
  height: 180,
  fps: 30,
  outputPath: output,
});
run(plan.args, '导出交叉淡化视频');
assert.ok(fs.statSync(output).size > 1000, '输出文件过小');
const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
assert.ok(graph.includes('acrossfade=d=0.8'), '配对音频应走 acrossfade 串联');
console.log(`音频交叉淡化真实导出通过：${fs.statSync(output).size} 字节；临时目录 ${workDir}`);
