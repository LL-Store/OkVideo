/**
 * 分段渲染自测：校验切段、切片与切片后的导出参数是否自洽。
 * `npm run test:segment`
 */

import assert from 'node:assert/strict';
import { buildExportArgs, sourceWindow } from '../src/export/buildCommand.ts';
import {
  MAX_INPUTS_PER_PASS,
  estimateInputs,
  planSegments,
  projectHasAudio,
  sliceProject,
} from '../src/export/segment.ts';
import { createClip, createProject } from '../src/constants.ts';
import { addClip, projectDuration } from '../src/timeline/ops.ts';

/** 造一个「素材很多」的工程：120 段 2 秒的视频 + 一条音乐轨 */
function buildHeavyProject() {
  const project = createProject('分段测试', 1280, 720, 30);
  const videoTrack = project.tracks.find((track) => track.type === 'video')!;
  const audioTrack = project.tracks.find((track) => track.type === 'audio')!;

  for (let index = 0; index < 120; index += 1) {
    const clip = createClip({
      kind: 'video',
      name: `片段 ${index}`,
      source: `C:/media/clip_${index % 7}.mp4`,
      sourceDuration: 20,
      duration: 2,
      start: index * 2,
      hasAudio: true,
    });
    // 每个片段的入点不同，模拟从长素材里截片段
    clip.inPoint = index % 5;
    clip.outPoint = clip.inPoint + 2;
    addClip(videoTrack, clip, index * 2);
  }

  const music = createClip({
    kind: 'audio',
    name: 'music',
    source: 'C:/media/music.mp3',
    sourceDuration: 400,
    duration: 240,
    start: 0,
    hasAudio: true,
  });
  music.outPoint = 240;
  addClip(audioTrack, music, 0);

  return project;
}

const heavy = buildHeavyProject();
const duration = projectDuration(heavy);
assert.equal(duration, 240, '时间线总长应为 240 秒');
assert.ok(estimateInputs(heavy) > MAX_INPUTS_PER_PASS, '这个工程应该触发分段');

const segments = planSegments(heavy);
assert.ok(segments.length > 1, '素材多时应切成多段');
assert.equal(segments[0].start, 0, '第一段从 0 开始');
assert.equal(segments[segments.length - 1].end, duration, '最后一段要覆盖到时间线末尾');

for (const segment of segments) {
  assert.ok(segment.end > segment.start, '段的结束必须大于开始');
}
// 段与段之间必须首尾相接，不能有空隙或重叠
for (let index = 1; index < segments.length; index += 1) {
  assert.ok(
    Math.abs(segments[index].start - segments[index - 1].end) < 1e-6,
    `第 ${index} 段与上一段没有首尾相接`,
  );
}

// 切片后，每段的输入数必须落回上限内
let covered = 0;
for (const [index, segment] of segments.entries()) {
  const sub = sliceProject(heavy, segment);
  const inputs = estimateInputs(sub);
  assert.ok(
    inputs <= MAX_INPUTS_PER_PASS,
    `第 ${index + 1} 段的输入数 ${inputs} 超过了上限 ${MAX_INPUTS_PER_PASS}`,
  );
  covered += segment.end - segment.start;

  // 切片后的片段必须都在窗口内，且入出点与时长自洽
  for (const track of sub.tracks) {
    for (const clip of track.clips) {
      assert.ok(clip.start >= -1e-6, '片段起点不能为负');
      assert.ok(
        clip.start + clip.duration <= segment.end - segment.start + 1e-6,
        '片段不能超出窗口',
      );
      if (clip.kind === 'video' || clip.kind === 'audio') {
        const expected = clip.duration * clip.speed;
        assert.ok(
          Math.abs(clip.outPoint - clip.inPoint - expected) < 1e-4,
          '切片后入出点跨度应等于时长',
        );
      }
    }
  }

  // 每段都要能正常生成参数（不抛错、且能补静音轨）
  const plan = buildExportArgs({
    project: sub,
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    outputPath: `C:/out/seg_${index}.mp4`,
    durationOverride: segment.end - segment.start,
    silenceAudio: projectHasAudio(heavy),
  });
  assert.ok(
    Math.abs(plan.duration - (segment.end - segment.start)) < 1e-6,
    '分段导出时长必须精确等于窗口长度',
  );
  const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.ok(graph.length > 0, '每段都要有滤镜图');
}

assert.ok(Math.abs(covered - duration) < 1e-4, '所有分段的时长之和应等于总时长');

// 片段少的小工程不分段，行为保持不变
const light = createProject('小工程', 640, 360, 30);
const lightTrack = light.tracks.find((track) => track.type === 'video')!;
addClip(
  lightTrack,
  createClip({
    kind: 'video',
    name: 'A',
    source: 'C:/media/a.mp4',
    sourceDuration: 5,
    duration: 5,
    start: 0,
  }),
  0,
);
const lightSegments = planSegments(light);
assert.equal(lightSegments.length, 1, '小工程不应分段');
assert.equal(lightSegments[0].end, 5);

// 输入侧定位：入点 5 秒的片段应生成 -ss 5，且 trim 坐标从 0 起算
{
  const clip = createClip({
    kind: 'video',
    name: 'B',
    source: 'C:/media/b.mp4',
    sourceDuration: 30,
    duration: 3,
    start: 0,
  });
  clip.inPoint = 5;
  clip.outPoint = 8;
  const window = sourceWindow(clip, 0);
  assert.ok(Math.abs(window.seek - 5) < 1e-6, '都应定位到入点');
  assert.ok(Math.abs(window.length - 3) < 1e-6, '只需读入点到出点这一段');

  const project = createProject('seek', 640, 360, 30);
  const track = project.tracks.find((item) => item.type === 'video')!;
  addClip(track, clip, 0);
  const plan = buildExportArgs({
    project,
    format: 'mp4',
    width: 640,
    height: 360,
    fps: 30,
    outputPath: 'C:/out/seek.mp4',
  });
  const args = plan.args.join(' ');
  assert.ok(args.includes('-ss 5'), '应带上输入侧 -ss');
  const graph = plan.args[plan.args.indexOf('-filter_complex') + 1];
  assert.ok(graph.includes('trim=start=0:end=3'), '输入侧已定位，trim 应从 0 开始');
}

// 窗头被切掉的片段，转场必须丢弃，避免在段首凭空淡入
{
  const project = createProject('cut', 640, 360, 30);
  const track = project.tracks.find((item) => item.type === 'video')!;
  const first = createClip({
    kind: 'video',
    name: 'A',
    source: 'C:/media/a.mp4',
    sourceDuration: 10,
    duration: 5,
    start: 0,
  });
  // B 的起点带一个叠化转场，切段时窗头正好落在 B 中间
  const second = createClip({
    kind: 'video',
    name: 'B',
    source: 'C:/media/a.mp4',
    sourceDuration: 20,
    duration: 10,
    start: 5,
  });
  second.transition = { kind: 'dissolve', duration: 0.8 };
  addClip(track, first, 0);
  addClip(track, second, 5);

  const sub = sliceProject(project, { start: 7, end: 15 });
  const clip = sub.tracks
    .find((item) => item.type === 'video')!
    .clips.find((item) => item.name === 'B')!;
  assert.ok(clip, '第二段应该被保留');
  assert.equal(clip.transition, undefined, '段首的转场必须丢弃');
  assert.ok(Math.abs(clip.start) < 1e-6, '片段起点应相对窗口归零');
  assert.ok(Math.abs(clip.inPoint - 2) < 1e-6, '入点应相应前移');
  assert.ok(Math.abs(clip.duration - 8) < 1e-6, '时长应只剩窗口内的部分');
}

console.log('分段渲染自测通过');