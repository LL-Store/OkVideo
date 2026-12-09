/**
 * 时间线算法自测：直接跑 `npm run test:timeline`。
 * 只依赖纯函数，不需要浏览器环境。
 */

import assert from 'node:assert/strict';
import {
  addClip,
  activeClipAt,
  applySubtitleTimings,
  clipDuration,
  clipEnd,
  moveClip,
  projectDuration,
  rippleDeleteClip,
  rippleTrimEnd,
  rippleTrimStart,
  setClipSpeed,
  splitClip,
  splitInsertStillFrame,
  trimClipEnd,
  trimClipStart,
  zOrder,
  sortByZIndex,
  boxesOverlap,
  packSubtitles,
  snapPixelTolerance,
  isMediaClip,
  findClip,
  previousAdjacentClip,
  trackJunctions,
  trackDuration,
  deleteClip,
  duplicateClip,
  addTrack,
  removeTrack,
  trackReferences,
  snapStart,
  snapReference,
  collectLinkMembers,
  collectSourceClipIds,
  isReplaceCompatible,
  applyClipSource,
  shiftTracksAfterCut,
  snapToEdges,
  clampSnapPx,
  findMainVideoTrack,
  selectBatchReplaceable,
} from '../src/timeline/ops.ts';
import type { MediaAsset } from '../src/types.ts';
import { createClip, createProject, clampStillDuration } from '../src/constants.ts';
import { easedRatio, keyframeExpression, sampleKeyframes, normalizeKeyframes, hasTransformKeyframes } from '../src/timeline/keyframes.ts';
import { sampleVolumeKeyframes, volumeKeyframeExpression } from '../src/timeline/volumeKeyframes.ts';

function videoTrack(project: ReturnType<typeof createProject>) {
  const track = project.tracks.find((item) => item.type === 'video');
  if (!track) throw new Error('缺少视频轨');
  return track;
}

// 1. 放入片段：默认追加到空位
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 10, duration: 10, start: 0 });
  addClip(track, a, 0);
  assert.equal(a.start, 0);
  assert.equal(clipEnd(a), 10);
  assert.equal(projectDuration(project), 10);

  const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 5, duration: 5, start: 3 });
  addClip(track, b, 3); // 与 A 重叠，应被推到 A 之后
  assert.equal(b.start, 10, '重叠片段应落到最近的空位');
  assert.equal(projectDuration(project), 15);
}

// 2. 移动到空档：夹在相邻片段之间
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 4, duration: 4, start: 0 });
  const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 4, duration: 4, start: 10 });
  addClip(track, a, 0);
  addClip(track, b, 10);
  // 往中间挪，不能压到 A 或 B
  const start = moveClip(track, b.id, 3);
  assert.ok(start >= 4, '不应与 A 重叠');
  assert.ok(start + 4 <= 10, '不应与 B 原位置重叠');
}

// 3. 分割：左右两段首尾相接，素材入出点连续
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 10, duration: 10, start: 0 });
  addClip(track, a, 0);
  const right = splitClip(track, a.id, 4);
  assert.ok(right, '应能切开');
  assert.equal(clipDuration(a), 4);
  assert.equal(right.start, 4);
  assert.equal(right.inPoint, 4);
  assert.equal(right.outPoint, 10);
  assert.equal(clipEnd(right), 10);
  assert.equal(activeClipAt(track, 4.01)?.id, right.id);
}

// 4. 拖左边缘：起点移动、入点跟着走、右边缘不变
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 10, duration: 10, start: 0 });
  addClip(track, a, 0);
  const end = clipEnd(a);
  trimClipStart(track, a.id, 2);
  assert.equal(a.start, 2);
  assert.equal(clipDuration(a), end - 2);
  assert.equal(a.inPoint, 2);
  assert.equal(a.outPoint, 10);
}

// 5. 拖右边缘：不能超过素材时长
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 6, duration: 4, start: 0 });
  addClip(track, a, 0);
  trimClipEnd(track, a.id, 100);
  assert.ok(clipDuration(a) <= 6.0001, '右边缘受素材时长限制');
}

// 6. 纯色片段可以自由拉长（不受素材限制）
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const color = createClip({ kind: 'color', name: '黑场', color: '#000000', duration: 2, start: 0 });
  addClip(track, color, 0);
  trimClipEnd(track, color.id, 12);
  assert.equal(clipDuration(color), 12);
}

// 7. 波纹裁剪右边缘：拉长当前片段，后续片段整体被推开
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 12, duration: 5, start: 0 });
  const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 12, duration: 4, start: 5 });
  const c = createClip({ kind: 'video', name: 'C', source: 'c.mp4', sourceDuration: 12, duration: 3, start: 9 });
  addClip(track, a, 0);
  addClip(track, b, 5);
  addClip(track, c, 9);
  rippleTrimEnd(track, a.id, 7);
  assert.equal(clipEnd(a), 7, 'A 拉长到 7s');
  assert.equal(b.start, 7, 'B 被推后到 7s');
  assert.equal(clipDuration(b), 4, 'B 时长保留');
  assert.equal(c.start, 11, 'C 随 B 一起后移 2s');
}

// 8. 波纹裁剪右边缘：缩短当前片段，后续片段前移填补空隙
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 12, duration: 5, start: 0 });
  const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 12, duration: 4, start: 5 });
  const c = createClip({ kind: 'video', name: 'C', source: 'c.mp4', sourceDuration: 12, duration: 3, start: 9 });
  addClip(track, a, 0);
  addClip(track, b, 5);
  addClip(track, c, 9);
  rippleTrimEnd(track, a.id, 3);
  assert.equal(clipEnd(a), 3, 'A 缩短到 3s');
  assert.equal(b.start, 3, 'B 前移到 3s');
  assert.equal(c.start, 7, 'C 随 B 一起前移 2s');
}

// 9. 波纹裁剪左边缘：起点后移，后续片段整体前移
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 12, duration: 5, start: 0 });
  const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 12, duration: 4, start: 5 });
  const c = createClip({ kind: 'video', name: 'C', source: 'c.mp4', sourceDuration: 12, duration: 3, start: 9 });
  addClip(track, a, 0);
  addClip(track, b, 5);
  addClip(track, c, 9);
  rippleTrimStart(track, b.id, 7);
  assert.equal(b.start, 7, 'B 起点后移到 7s');
  assert.equal(clipDuration(b), 2, 'B 时长缩短为 2s');
  assert.equal(c.start, 11, 'C 随 B 整体后移 2s');
}

// 7. 字幕片段切分后两段都能命中原时刻
{
  const project = createProject('测试', 1920, 1080, 30);
  const subtitle = project.tracks.find((track) => track.type === 'subtitle')!;
  const text = createClip({
    kind: 'text',
    name: '字幕',
    duration: 8,
    start: 0,
    text: { content: '你好', fontFamily: 'Arial', fontSize: 40, color: '#fff', bold: false, outline: true, align: 'center' },
  });
  addClip(subtitle, text, 0);
  const right = splitClip(subtitle, text.id, 3);
  assert.ok(right);
  assert.equal(clipDuration(text), 3);
  assert.equal(clipDuration(right), 5);
  assert.equal(activeClipAt(subtitle, 3.5)?.id, right.id);
}

// 8. 变速：保持素材入出点，按倍率换算时间线时长；放慢撞到后一个片段时截短
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 10, duration: 10, start: 0 });
  const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 2, duration: 2, start: 14 });
  addClip(track, a, 0);
  addClip(track, b, 14);
  const fast = setClipSpeed(track, a.id, 2);
  assert.equal(fast.speed, 2);
  assert.equal(a.inPoint, 0);
  assert.equal(a.outPoint, 10);
  assert.equal(clipDuration(a), 5);
  assert.equal(track.clips.find((clip) => clip.id === b.id)?.start, 14, '后一个片段不应被移动');

  const slow = setClipSpeed(track, a.id, 0.5);
  assert.equal(slow.speed, 0.5);
  assert.ok(slow.truncated, '0.5x 需要 20s，应被后面的空档截短');
  assert.equal(a.outPoint, 7, '可用时间线空间 14s × 0.5 = 7s 素材');
  assert.equal(clipDuration(a), 14);
}

// 9. 波纹删除：删掉中间片段，后面的同轨片段整体左移，空档被补齐
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 4, duration: 4, start: 0 });
  const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 3, duration: 3, start: 6 });
  const c = createClip({ kind: 'video', name: 'C', source: 'c.mp4', sourceDuration: 2, duration: 2, start: 12 });
  addClip(track, a, 0);
  addClip(track, b, 6);
  addClip(track, c, 12);

  assert.equal(rippleDeleteClip(track, b.id), true);
  assert.equal(track.clips.length, 2);
  assert.equal(track.clips.find((clip) => clip.id === a.id)?.start, 0, '前面的片段不动');
  assert.equal(track.clips.find((clip) => clip.id === c.id)?.start, 9, '后面的片段应左移 3s');
  assert.equal(projectDuration(project), 11, '总时长应减少被删片段时长');

  assert.equal(rippleDeleteClip(track, 'missing-clip'), false, '不存在的片段返回 false');
  track.locked = true;
  assert.equal(rippleDeleteClip(track, track.clips[0].id), false, '锁定轨道返回 false');
}

// 10. 关键帧：首尾保持、线性插值、导出表达式
{
  const clip = createClip({ kind: 'video', name: 'K', source: 'k.mp4', sourceDuration: 4, duration: 4, start: 0 });
  clip.keyframes = [
    { time: 1, x: 100, y: 0, scale: 1, opacity: 1 },
    { time: 3, x: 300, y: 40, scale: 2, opacity: 0.2 },
  ];
  assert.equal(sampleKeyframes(clip, 0).x, 100, '首帧之前保持第一个关键帧');
  assert.equal(sampleKeyframes(clip, 2).x, 200, '中间应线性插值');
  assert.equal(sampleKeyframes(clip, 2).scale, 1.5);
  assert.equal(sampleKeyframes(clip, 2).opacity, 0.6);
  assert.equal(sampleKeyframes(clip, 9).x, 300, '末帧之后保持最后一个关键帧');
  const expr = keyframeExpression(clip.keyframes, 'x', 't');
  assert.ok(expr.includes('if(lt(t,1)'), '表达式应包含首段判断');
  assert.ok(expr.includes('if(lt(t,3)'), '表达式应包含分段判断');
}

// 11. 音量关键帧：首尾保持、线性插值与导出表达式
{
  const clip = createClip({ kind: 'audio', name: 'V', source: 'v.mp3', sourceDuration: 4, duration: 4, start: 0 });
  clip.volumeKeyframes = [
    { time: 0, volume: 0 },
    { time: 2, volume: 1 },
  ];
  assert.equal(sampleVolumeKeyframes(clip, 0), 0, '开头应为静音');
  assert.equal(sampleVolumeKeyframes(clip, 1), 0.5, '中点应线性插值');
  assert.equal(sampleVolumeKeyframes(clip, 3), 1, '末尾之后保持最后一个值');
  const expr = volumeKeyframeExpression(clip.volumeKeyframes, 't');
  assert.ok(expr?.includes('if(lt(t,0)'), '音量表达式应包含首段判断');
  assert.ok(expr?.includes('if(lt(t,2)'), '音量表达式应包含分段判断');
}

// 12. 字幕时间批量修改：重叠时顺延、超长时截短，不移动其他字幕
{
  const project = createProject('测试', 1920, 1080, 30);
  const subtitle = project.tracks.find((track) => track.type === 'subtitle')!;
  const a = createClip({
    kind: 'text',
    name: 'A',
    duration: 2,
    start: 0,
    text: { content: '第一句', fontFamily: 'Arial', fontSize: 40, color: '#fff', bold: false, outline: true, align: 'center' },
  });
  const b = createClip({
    kind: 'text',
    name: 'B',
    duration: 2,
    start: 3,
    text: { content: '第二句', fontFamily: 'Arial', fontSize: 40, color: '#fff', bold: false, outline: true, align: 'center' },
  });
  const c = createClip({
    kind: 'text',
    name: 'C',
    duration: 1,
    start: 6,
    text: { content: '第三句', fontFamily: 'Arial', fontSize: 40, color: '#fff', bold: false, outline: true, align: 'center' },
  });
  addClip(subtitle, a, 0);
  addClip(subtitle, b, 3);
  addClip(subtitle, c, 6);

  const adjusted = applySubtitleTimings(subtitle, [{ id: b.id, start: 1, duration: 6 }]);
  assert.equal(b.start, 2, '与前一条重叠时应顺延到它的末尾');
  assert.equal(b.duration, 4, '顺延后到后一条只有 4s，应截短');
  assert.equal(a.start, 0, '前一条字幕不应被移动');
  assert.equal(c.start, 6, '后一条字幕不应被移动');
  assert.ok(adjusted >= 2, '应报告起点顺延和时长截短');
}

// 13. 叠放层级排序：缺省 0，按 zIndex 稳定排序，同层级保持原序
{
  const make = (name: string, z?: number) => {
    const clip = createClip({ kind: 'video', name, duration: 2, start: 0 });
    if (z !== undefined) clip.zIndex = z;
    return clip;
  };
  const a = make('A', 2);
  const b = make('B');
  const c = make('C', -1);
  const d = make('D', 2);
  const sorted = sortByZIndex([a, b, c, d]);
  assert.deepEqual(sorted.map((x) => x.name), ['C', 'B', 'A', 'D'], '按 zIndex 升序，同层级保持原序');
  assert.equal(zOrder(b), 0, '缺省层级为 0');
}

// 14. 框选矩形相交：方向无序、部分重叠命中、相切不命中、分离不命中
{
  const box = { x0: 10, y0: 20, x1: 60, y1: 80 };
  // 完全包含
  assert.ok(boxesOverlap(box, { x0: 20, y0: 30, x1: 40, y1: 50 }), '内含应命中');
  // 起点终点反序也应判定
  assert.ok(boxesOverlap({ x0: 60, y0: 80, x1: 10, y1: 20 }, { x1: 40, y1: 50, x0: 20, y0: 30 }), '反序矩形应命中');
  // 边缘相切不算相交
  assert.equal(boxesOverlap(box, { x0: 60, y0: 30, x1: 80, y1: 50 }), false, '右边界相切不命中');
  assert.equal(boxesOverlap(box, { x0: 30, y0: 80, x1: 50, y1: 90 }), false, '下边界相切不命中');
  // 横向 / 纵向分离
  assert.equal(boxesOverlap(box, { x0: 70, y0: 30, x1: 90, y1: 50 }), false, '横向分离不命中');
  assert.equal(boxesOverlap(box, { x0: 30, y0: 90, x1: 50, y1: 100 }), false, '纵向分离不命中');
  // 仅一角压入
  assert.ok(boxesOverlap(box, { x0: 50, y0: 70, x1: 70, y1: 90 }), '一角压入应命中');
}

// 15. 缓动进度映射：线性恒等、二次缓入 / 缓出、对称缓入缓出、越界钳制
{
  assert.equal(easedRatio(0.5, 'linear'), 0.5, '线性保持原进度');
  assert.equal(easedRatio(0, 'easeIn'), 0, '缓入起点为 0');
  assert.equal(easedRatio(1, 'easeIn'), 1, '缓入终点为 1');
  assert.equal(easedRatio(0.5, 'easeIn'), 0.25, '缓入中点为 r²');
  assert.equal(easedRatio(0.5, 'easeOut'), 0.75, '缓出中点为 1-(1-r)²');
  assert.equal(easedRatio(0.25, 'easeInOut'), 0.125, '缓入缓出前半段 2r²');
  assert.equal(easedRatio(0.5, 'easeInOut'), 0.5, '缓入缓出中点对称');
  assert.equal(easedRatio(-1, 'easeIn'), 0, '负进度钳到 0');
  assert.equal(easedRatio(2, 'easeOut'), 1, '超界进度钳到 1');
}

// 16. 一键整理字幕：消除硬重叠，保留各自时长，条间留小间隙
{
  const project = createProject('测试', 1920, 1080, 30);
  const subtitle = project.tracks.find((track) => track.type === 'subtitle')!;
  const text = { content: '字', fontFamily: 'Arial', fontSize: 40, color: '#fff', bold: false, outline: true, align: 'center' as const };
  const a = createClip({ kind: 'text', name: 'A', duration: 2, start: 0, text });
  const b = createClip({ kind: 'text', name: 'B', duration: 2, start: 1, text });
  const c = createClip({ kind: 'text', name: 'C', duration: 1, start: 2.5, text });
  addClip(subtitle, a, 0);
  addClip(subtitle, b, 1);
  addClip(subtitle, c, 2.5);

  const adjusted = packSubtitles(subtitle, 0.05);
  assert.equal(a.start, 0, '首条不动');
  assert.equal(b.start, 2.05, '重叠的第二条顺延到首条末尾加间隙');
  assert.equal(b.duration, 2, '第二条时长保留');
  assert.ok(Math.abs(c.start - 4.1) < 1e-6, '第三条顺延到第二条末尾加间隙');
  assert.equal(c.duration, 1, '第三条时长保留');
  assert.equal(adjusted, 2, '应报告两条被推后');
}

// 17. 吸附灵敏度档位：映射吸附窗口像素阈值，非法值回退中档
{
  assert.equal(snapPixelTolerance('low'), 5, '低档位吸附窗口 5px');
  assert.equal(snapPixelTolerance('medium'), 8, '中档吸附窗口 8px');
  assert.equal(snapPixelTolerance('high'), 12, '高档位吸附窗口 12px');
  assert.equal(snapPixelTolerance(undefined), 8, '未指定档位回退中档 8px');
}

// 18. 画面关键帧归一化与存在判定
{
  assert.deepEqual(normalizeKeyframes(undefined, 5), []);
  assert.deepEqual(normalizeKeyframes([], 5), []);

  const norm = normalizeKeyframes(
    [
      { time: 6, x: 1, y: 2, scale: 9, opacity: 3, easing: 'easeIn' },
      { time: 2, x: 0, y: 0, scale: 1, opacity: 0.5 },
      { time: 2, x: 0.5, y: 0.1, scale: 1.2, opacity: 0.6, easing: 'linear' },
    ],
    5,
  );
  assert.deepEqual(norm.map((k) => k.time), [2, 5], '时间钳位到时长并排序');
  assert.equal(norm[0].scale, 1.2, '同点后者覆盖');
  assert.equal(norm[0].opacity, 0.6);
  assert.equal(norm[0].easing, 'linear', '非法缓动归一为 linear');
  assert.equal(norm[1].scale, 5, '缩放钳到上限 5');
  assert.equal(norm[1].opacity, 1, '不透明钳到上限 1');

  const plain = createClip({ kind: 'video', name: 'x', duration: 2, start: 0 });
  assert.equal(hasTransformKeyframes(plain), false);
  assert.equal(
    hasTransformKeyframes({ ...plain, keyframes: [{ time: 0, x: 0, y: 0, scale: 1, opacity: 1 }] }),
    true,
  );
}

// 19. ops 剩余纯函数：类型判定、邻接、删除/复制、轨道增删、吸附参考
{
  const p = createProject('自测', 1920, 1080, 30);
  const tr = p.tracks.find((t) => t.type === 'video')!;
  const x = createClip({ kind: 'video', name: 'X', source: 'x.mp4', sourceDuration: 5, duration: 5, start: 0 });
  const y = createClip({ kind: 'video', name: 'Y', source: 'y.mp4', sourceDuration: 5, duration: 5, start: 5 });
  const z = createClip({ kind: 'video', name: 'Z', source: 'z.mp4', sourceDuration: 3, duration: 3, start: 12 });
  tr.clips.push(x, y, z);

  assert.equal(isMediaClip(x), true);
  assert.equal(isMediaClip(createClip({ kind: 'text', name: 'T', duration: 2, start: 0 })), false);

  assert.equal(findClip(p, y.id)?.clip.id, y.id);
  assert.equal(findClip(p, 'nope'), null);

  assert.equal(previousAdjacentClip(tr, y)?.id, x.id);
  assert.equal(previousAdjacentClip(tr, z), null);
  assert.equal(previousAdjacentClip(tr, x), null);

  const junctions = trackJunctions(tr);
  assert.equal(junctions.length, 1);
  assert.equal(junctions[0].time, 5);

  assert.equal(trackDuration(tr), 15);

  assert.equal(deleteClip(tr, z.id), true);
  assert.equal(deleteClip(tr, 'nope'), false);
  assert.equal(tr.clips.length, 2);

  const copy = duplicateClip(tr, x.id);
  assert.ok(copy);
  assert.notEqual(copy.id, x.id);
  assert.equal(copy.name, 'X 副本');
  assert.equal(copy.transition, undefined);

  const beforeTracks = p.tracks.length;
  const added = addTrack(p, 'audio');
  assert.equal(p.tracks.length, beforeTracks + 1);
  assert.equal(removeTrack(p, added.id), true);
  assert.equal(removeTrack(p, 'nope'), false);

  const refs = trackReferences(tr, x.id);
  assert.ok(refs.includes(0));
  assert.ok(refs.includes(5));

  assert.equal(snapStart(4.9, 2, [0, 5, 10], 0.2), 5);

  // 吸附命中参考点：起点对齐 5（align start）；末尾对齐（reference-duration）也归到参考点 5（align end）；远离则 null
  assert.deepEqual(snapReference(4.9, 2, [0, 5, 10], 0.2), { time: 5, align: 'start' });
  assert.deepEqual(snapReference(3.1, 2, [0, 5, 10], 0.2), { time: 5, align: 'end' });
  assert.equal(snapReference(2.5, 2, [0, 5, 10], 0.2), null);
}

// 插入式静帧撑开：切口切开、插入静帧、后半段与后续片段后移
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 10, duration: 10, start: 0 });
  const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 4, duration: 4, start: 14 });
  addClip(track, a, 0);
  addClip(track, b, 14);

  const still = splitInsertStillFrame(track, a.id, 4, 1, { source: 'freeze.png', name: 'A 定格' });
  assert.ok(still, '应插入静帧');
  assert.equal(still.kind, 'image');
  assert.equal(still.start, 4);
  assert.equal(clipDuration(still), 1);

  // 左半段保留在原位，出点切到 4
  assert.equal(clipDuration(a), 4);
  assert.equal(a.outPoint, 4);

  // 后半段后移 1s，素材入出点连续
  const right = track.clips.find((item) => item.id !== a.id && item.id !== still!.id && item.kind === 'video' && item.source === 'a.mp4');
  assert.ok(right, '应存在切开的后半段');
  assert.equal(right.start, 5);
  assert.equal(clipDuration(right), 6);
  assert.equal(right.inPoint, 4);
  assert.equal(right.outPoint, 10);

  // 同轨后续片段整体后移撑开的时长
  assert.equal(b.start, 15);

  // 顺序：左半段 → 静帧 → 后半段 → B
  const ordered = track.clips.map((item) => item.id);
  assert.deepEqual(ordered, [a.id, still.id, right.id, b.id]);
}

// 切口贴边 / 锁定轨道：拒绝插入，片段保持原样
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 10, duration: 10, start: 0 });
  addClip(track, a, 0);
  assert.equal(splitInsertStillFrame(track, a.id, 0.05, 1, { source: 'x.png', name: 'x' }), null);
  assert.equal(track.clips.length, 1);

  track.locked = true;
  assert.equal(splitInsertStillFrame(track, a.id, 4, 1, { source: 'x.png', name: 'x' }), null);
  assert.equal(track.clips.length, 1);
}

// 链接成员展开：连带同一 linkId 全部成员，未链接只取自身，去重保序
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 5, duration: 5, start: 0 });
  const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 5, duration: 5, start: 5 });
  const c = createClip({ kind: 'video', name: 'C', source: 'c.mp4', sourceDuration: 5, duration: 5, start: 10 });
  a.linkId = 'link-1';
  b.linkId = 'link-1';
  addClip(track, a, 0);
  addClip(track, b, 5);
  addClip(track, c, 10);

  assert.deepEqual(collectLinkMembers(project, [a.id]).sort(), [a.id, b.id].sort());
  assert.deepEqual(collectLinkMembers(project, [b.id]).sort(), [a.id, b.id].sort());
  assert.deepEqual(collectLinkMembers(project, [a.id, c.id]).sort(), [a.id, b.id, c.id].sort());
  // 重复传入同组成员不产生重复 id
  assert.deepEqual(collectLinkMembers(project, [a.id, b.id]).sort(), [a.id, b.id].sort());
  // 未链接片段只返回自身
  assert.deepEqual(collectLinkMembers(project, [c.id]), [c.id]);
  // 不存在的 id 不报错，回退自身
  assert.deepEqual(collectLinkMembers(project, ['missing']), ['missing']);
}

// 静帧时长钳位：区间 [0.1, 10]s，非法/非有限回退默认 1s
{
  assert.equal(clampStillDuration(1.5), 1.5);
  assert.equal(clampStillDuration(0.02), 0.1);
  assert.equal(clampStillDuration(20), 10);
  assert.equal(clampStillDuration(0), 0.1);
  assert.equal(clampStillDuration(-3), 0.1);
  assert.equal(clampStillDuration(NaN), 1);
  assert.equal(clampStillDuration(Number.POSITIVE_INFINITY), 1);
}

// 吸附窗口钳位：自定义值区间 [2, 30]px，非法回退 8，取整；档位映射与自定义档取值
{
  assert.equal(clampSnapPx(8), 8);
  assert.equal(clampSnapPx(1), 2);
  assert.equal(clampSnapPx(99), 30);
  assert.equal(clampSnapPx(NaN), 8);
  assert.equal(clampSnapPx('5'), 5);
  assert.equal(clampSnapPx(7.6), 8);
  assert.equal(snapPixelTolerance('custom', 20), 20);
  assert.equal(snapPixelTolerance('custom', 1), 2);
  assert.equal(snapPixelTolerance('custom', 99), 30);
}

// 同素材联动替换：按旧源收集 id（不区分大小写、排除字幕/纯色）；类型兼容判定；换源主体
{
  const project = createProject('测试', 1920, 1080, 30);
  const track = videoTrack(project);
  const a1 = createClip({ kind: 'video', name: 'A1', source: 'old.mp4', sourceDuration: 10, duration: 2, start: 0 });
  const a2 = createClip({ kind: 'video', name: 'A2', source: 'OLD.MP4', sourceDuration: 10, duration: 2, start: 4 });
  const b = createClip({ kind: 'video', name: 'B', source: 'other.mp4', sourceDuration: 10, duration: 2, start: 8 });
  const v = createClip({ kind: 'audio', name: 'V', source: 'old.mp3', sourceDuration: 4, duration: 2, start: 12 });
  const t = createClip({ kind: 'text', name: 'T', source: 'old.mp4', duration: 2, start: 16 });
  for (const clip of [a1, a2, b, v, t]) addClip(track, clip, clip.start);

  const same = collectSourceClipIds(project, 'old.mp4');
  assert.deepEqual(same, [a1.id, a2.id]);

  const asset = (kind: MediaAsset['kind'], path: string, duration: number): MediaAsset => ({
    id: path, name: path, path, kind, duration, width: 1920, height: 1080, hasAudio: kind !== 'image', thumb: null,
  });
  const videoAsset = asset('video', 'new.mp4', 8);
  const audioAsset = asset('audio', 'new.mp3', 8);

  assert.equal(isReplaceCompatible(a1, videoAsset), true);
  assert.equal(isReplaceCompatible(v, videoAsset), false);
  assert.equal(isReplaceCompatible(a1, audioAsset), false);
  assert.equal(isReplaceCompatible(t, videoAsset), false);

  const ok = applyClipSource(a1, videoAsset);
  assert.equal(ok, true);
  assert.equal(a1.source, 'new.mp4');
  assert.equal(a1.missing, false);
  assert.equal(a1.kind, 'video');
  assert.ok(a1.outPoint >= 0.1);

  const beforeSource = v.source;
  assert.equal(applyClipSource(v, videoAsset), false);
  assert.equal(v.source, beforeSource);
}

// 静帧跨轨波纹：切口之后其余未锁定轨片段整体后移；相交片段不切碎、锁定轨不动、目标轨排除
{
  const project = createProject('测试', 1920, 1080, 30);
  const main = videoTrack(project);
  const other = addTrack(project, 'video');
  const locked = addTrack(project, 'video');
  locked.locked = true;

  const c1 = createClip({ kind: 'video', name: 'M1', source: 'a.mp4', sourceDuration: 10, duration: 4, start: 0 });
  main.clips.push(c1);
  const after = createClip({ kind: 'video', name: 'O-after', source: 'b.mp4', sourceDuration: 10, duration: 2, start: 6 });
  const cross = createClip({ kind: 'video', name: 'O-cross', source: 'c.mp4', sourceDuration: 10, duration: 4, start: 1 });
  other.clips.push(after, cross);
  const lockClip = createClip({ kind: 'video', name: 'L', source: 'e.mp4', sourceDuration: 10, duration: 2, start: 6 });
  locked.clips.push(lockClip);

  const moved = shiftTracksAfterCut(project, 2, 1, main.id);
  assert.equal(moved, 1);
  assert.equal(after.start, 7);
  assert.equal(cross.start, 1);
  assert.equal(lockClip.start, 6);
  assert.equal(c1.start, 0);
}

// 框选活动边吸附：窗口内贴最近片段边缘，窗口外保持原值，非法边缘跳过
{
  const edges = [100, 200, NaN];
  assert.deepEqual(snapToEdges(104, edges, 8), { value: 100, hit: 100 });
  assert.deepEqual(snapToEdges(196, edges, 8), { value: 200, hit: 200 });
  assert.deepEqual(snapToEdges(150, edges, 8), { value: 150, hit: null });
  assert.deepEqual(snapToEdges(104, [], 8), { value: 104, hit: null });
}

// 主视频轨选取：优先未锁定 video 轨，其次任意 video 轨，无则 null
{
  const p1 = createProject('主轨', 1920, 1080, 30);
  assert.equal(findMainVideoTrack(p1)?.type, 'video');

  const p2 = createProject('锁定优先', 1920, 1080, 30);
  const locked = p2.tracks.find((t) => t.type === 'video')!;
  locked.locked = true;
  const free = addTrack(p2, 'video');
  assert.equal(findMainVideoTrack(p2)?.id, free.id);

  const p3 = createProject('仅锁定', 1920, 1080, 30);
  const only = p3.tracks.find((t) => t.type === 'video')!;
  only.locked = true;
  assert.equal(findMainVideoTrack(p3)?.id, only.id);

  const p4 = createProject('无视频轨', 1920, 1080, 30);
  p4.tracks = p4.tracks.filter((t) => t.type !== 'video');
  assert.equal(findMainVideoTrack(p4), null);
}

// 批量换源：只保留可替换媒体片段，排除字幕 / 纯色，保序去重
{
  const project = createProject('批量换源', 1920, 1080, 30);
  const track = videoTrack(project);
  const v = createClip({ kind: 'video', name: 'V', source: 'v.mp4', sourceDuration: 5, duration: 5, start: 0 });
  const img = createClip({ kind: 'image', name: 'I', source: 'i.png', sourceDuration: 5, duration: 5, start: 5 });
  const au = createClip({ kind: 'audio', name: 'A', source: 'a.mp3', sourceDuration: 5, duration: 5, start: 10 });
  const txt = createClip({ kind: 'text', name: 'T', duration: 2, start: 12 });
  const col = createClip({ kind: 'color', name: 'C', duration: 2, start: 14 });
  track.clips.push(v, img, au, txt, col);

  const picked = selectBatchReplaceable(project, [v.id, img.id, au.id, txt.id, col.id, v.id]);
  assert.deepEqual(picked.map((c) => c.id), [v.id, img.id, au.id]);
  assert.deepEqual(selectBatchReplaceable(project, []), []);
}

console.log('时间线算法自测通过（24 组用例）');
