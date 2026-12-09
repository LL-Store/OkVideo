/** 转场纯函数自测：类型映射、接受条件、预览帧图层派生。 */

import assert from 'node:assert/strict';
import { createClip, createProject } from '../src/constants.ts';
import {
  isSlideTransition,
  transitionName,
  canAcceptTransition,
  previewFrameAt,
  clampTransitionDuration,
  wipeMask,
  circleRadius,
  rectMask,
  pushShift,
  squeezeScale,
  zoomScale,
  blurFade,
  diagMask,
  diagPolygon,
  fadeAlpha,
  grayscaleFade,
} from '../src/timeline/transitions.ts';

// 1. 滑动类判定与名称映射
assert.equal(isSlideTransition('slideLeft'), true);
assert.equal(isSlideTransition('slideUp'), true);
assert.equal(isSlideTransition('dissolve'), false);
assert.equal(isSlideTransition('black'), false);
assert.equal(transitionName('dissolve'), '叠化');
assert.equal(transitionName('slideRight'), '右滑入');
assert.equal(transitionName('unknown' as never), '转场');

// 2. 构造两条相邻视频片段，B 带叠化转场
const project = createProject('测试', 1920, 1080, 30);
const track = project.tracks.find((item) => item.type === 'video')!;
const a = createClip({ kind: 'video', name: 'A', source: 'a.mp4', sourceDuration: 5, duration: 5, start: 0 });
const b = createClip({ kind: 'video', name: 'B', source: 'b.mp4', sourceDuration: 5, duration: 5, start: 5 });
b.transition = { kind: 'dissolve', duration: 1 };
track.clips.push(a, b);

// 3. 无转场时刻：仅当前片段一层
const before = previewFrameAt(project, 2);
assert.equal(before.layers.length, 1);
assert.equal(before.layers[0].clip.id, a.id);
assert.equal(before.layers[0].alpha, 1);

// 4. 叠化中段：前后两层，后一层按进度渐显
const mid = previewFrameAt(project, 5.5);
assert.equal(mid.layers.length, 2);
const left = mid.layers.find((l) => l.clip.id === a.id)!;
const right = mid.layers.find((l) => l.clip.id === b.id)!;
assert.equal(left.alpha, 1);
assert.ok(Math.abs(right.alpha - 0.5) < 1e-6);

// 5. 接受条件：视频轨相邻片段可接受；文字片段 / 非视频叠加轨不可
assert.equal(canAcceptTransition(track, b), true);
const text = createClip({ kind: 'text', name: 'T', duration: 2, start: 0 });
assert.equal(canAcceptTransition(track, text), false);
const audioTrack = project.tracks.find((item) => item.type === 'audio')!;
assert.equal(canAcceptTransition(audioTrack, b), false);

// 6. 转场时长钳位：上下限 0.1/3.0，且不超过左右片段时长；非法值回退默认
assert.equal(clampTransitionDuration(a, b, 0.6), 0.6);
assert.equal(clampTransitionDuration(a, b, 9), 3);
assert.equal(clampTransitionDuration(a, b, 0.02), 0.1);
assert.equal(clampTransitionDuration(a, b, NaN), 0.6);
const shortLeft = createClip({ kind: 'video', name: 'L', source: 'l.mp4', sourceDuration: 1, duration: 0.4, start: 0 });
const shortRight = createClip({ kind: 'video', name: 'R', source: 'r.mp4', sourceDuration: 1, duration: 0.3, start: 0.4 });
assert.equal(clampTransitionDuration(shortLeft, b, 2), 0.4);
assert.equal(clampTransitionDuration(a, shortRight, 2), 0.3);
assert.equal(clampTransitionDuration(null, b, 2), 2);

// 7. 四向擦除遮罩方向映射与进度钳位；其余类型返回 null
assert.deepEqual(wipeMask('wipeLeft', 0.5), { dir: 'left', p: 0.5 });
assert.deepEqual(wipeMask('wipeRight', 0.5), { dir: 'right', p: 0.5 });
assert.deepEqual(wipeMask('wipeUp', 0.5), { dir: 'top', p: 0.5 });
assert.deepEqual(wipeMask('wipeDown', 0.5), { dir: 'bottom', p: 0.5 });
assert.deepEqual(wipeMask('wipeLeft', -1), { dir: 'left', p: 0 });
assert.deepEqual(wipeMask('wipeLeft', 2), { dir: 'left', p: 1 });
assert.equal(wipeMask('diagTL', 0.5), null);
assert.equal(wipeMask('dissolve', 0.5), null);

// 8. 擦除中段：新画面层挂方向遮罩、保持不透明；旧画面层无遮罩
const wipeProject = createProject('擦除', 1920, 1080, 30);
const wipeTrack = wipeProject.tracks.find((item) => item.type === 'video')!;
const w1 = createClip({ kind: 'video', name: 'W1', source: 'w1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const w2 = createClip({ kind: 'video', name: 'W2', source: 'w2.mp4', sourceDuration: 5, duration: 5, start: 5 });
w2.transition = { kind: 'wipeLeft', duration: 1 };
wipeTrack.clips.push(w1, w2);
const wipeMid = previewFrameAt(wipeProject, 5.5);
const wipeRight = wipeMid.layers.find((l) => l.clip.id === w2.id)!;
const wipeLeft = wipeMid.layers.find((l) => l.clip.id === w1.id)!;
assert.equal(wipeRight.alpha, 1);
assert.deepEqual(wipeRight.mask, { dir: 'left', p: 0.5 });
assert.equal(wipeLeft.mask, undefined);

// 9. 圆形转场：半径随进度展开并钳位；非圆形返回 null；预览帧新画面层挂圆半径、保持不透明
assert.equal(circleRadius('circleCrop', 0.5), 0.5);
assert.equal(circleRadius('circleOpen', -1), 0);
assert.equal(circleRadius('circleClose', 2), 1);
assert.equal(circleRadius('radial', 0.4), 0.4);
assert.equal(circleRadius('dissolve', 0.5), null);

const circleProject = createProject('圆形', 1920, 1080, 30);
const circleTrack = circleProject.tracks.find((item) => item.type === 'video')!;
const c1 = createClip({ kind: 'video', name: 'C1', source: 'c1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const c2 = createClip({ kind: 'video', name: 'C2', source: 'c2.mp4', sourceDuration: 5, duration: 5, start: 5 });
c2.transition = { kind: 'circleCrop', duration: 1 };
circleTrack.clips.push(c1, c2);
const circleMid = previewFrameAt(circleProject, 5.5);
const circleRight = circleMid.layers.find((l) => l.clip.id === c2.id)!;
assert.equal(circleRight.alpha, 1);
assert.equal(circleRight.circle, 0.5);
assert.equal(circleRight.mask, undefined);

// 10. 矩形 / 竖横向开合：四边收缩比例映射；非对应类型返回 null
assert.deepEqual(rectMask('rectCrop', 0.5), { top: 0.5, right: 0.5, bottom: 0.5, left: 0.5 });
assert.deepEqual(rectMask('vertOpen', 0.5), { top: 0.5, right: 0, bottom: 0.5, left: 0 });
assert.deepEqual(rectMask('vertClose', 0.5), { top: 0.5, right: 0, bottom: 0.5, left: 0 });
assert.deepEqual(rectMask('horzOpen', 0.5), { top: 0, right: 0.5, bottom: 0, left: 0.5 });
assert.deepEqual(rectMask('horzClose', 0.5), { top: 0, right: 0.5, bottom: 0, left: 0.5 });
assert.deepEqual(rectMask('rectCrop', 0), { top: 1, right: 1, bottom: 1, left: 1 });
assert.equal(rectMask('dissolve', 0.5), null);

const rectProject = createProject('矩形', 1920, 1080, 30);
const rectTrack = rectProject.tracks.find((item) => item.type === 'video')!;
const r1 = createClip({ kind: 'video', name: 'R1', source: 'r1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const r2 = createClip({ kind: 'video', name: 'R2', source: 'r2.mp4', sourceDuration: 5, duration: 5, start: 5 });
r2.transition = { kind: 'horzOpen', duration: 1 };
rectTrack.clips.push(r1, r2);
const rectMid = previewFrameAt(rectProject, 5.5);
const rectRight = rectMid.layers.find((l) => l.clip.id === r2.id)!;
assert.equal(rectRight.alpha, 1);
assert.deepEqual(rectRight.rect, { top: 0, right: 0.5, bottom: 0, left: 0.5 });

// 11. 覆盖 / 揭示八向位移：覆盖挂新画面层、揭示挂旧画面层；其余类型返回 null
assert.deepEqual(pushShift('coverLeft', 0.5), { side: 'right', shiftX: -0.5, shiftY: 0 });
assert.deepEqual(pushShift('coverDown', 0.5), { side: 'right', shiftX: 0, shiftY: 0.5 });
assert.deepEqual(pushShift('revealRight', 0.5), { side: 'left', shiftX: 0.5, shiftY: 0 });
assert.deepEqual(pushShift('revealUp', 0.5), { side: 'left', shiftX: 0, shiftY: -0.5 });
assert.deepEqual(pushShift('coverLeft', 0), { side: 'right', shiftX: -1, shiftY: 0 });
assert.equal(pushShift('dissolve', 0.5), null);

const coverProject = createProject('覆盖', 1920, 1080, 30);
const coverTrack = coverProject.tracks.find((item) => item.type === 'video')!;
const v1 = createClip({ kind: 'video', name: 'V1', source: 'v1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const v2 = createClip({ kind: 'video', name: 'V2', source: 'v2.mp4', sourceDuration: 5, duration: 5, start: 5 });
v2.transition = { kind: 'coverLeft', duration: 1 };
coverTrack.clips.push(v1, v2);
const coverMid = previewFrameAt(coverProject, 5.5);
const coverRight = coverMid.layers.find((l) => l.clip.id === v2.id)!;
assert.equal(coverRight.alpha, 1);
assert.equal(coverRight.shiftX, -0.5);

const revealProject = createProject('揭示', 1920, 1080, 30);
const revealTrack = revealProject.tracks.find((item) => item.type === 'video')!;
const u1 = createClip({ kind: 'video', name: 'U1', source: 'u1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const u2 = createClip({ kind: 'video', name: 'U2', source: 'u2.mp4', sourceDuration: 5, duration: 5, start: 5 });
u2.transition = { kind: 'revealRight', duration: 1 };
revealTrack.clips.push(u1, u2);
const revealMid = previewFrameAt(revealProject, 5.5);
const revealLeft = revealMid.layers.find((l) => l.clip.id === u1.id)!;
assert.equal(revealLeft.shiftX, 0.5);

// 12. 窗口四向：单边矩形展开遮罩；切片四向：位移近似推入
assert.deepEqual(rectMask('hlWind', 0.5), { top: 0, right: 0, bottom: 0, left: 0.5 });
assert.deepEqual(rectMask('hrWind', 0.5), { top: 0, right: 0.5, bottom: 0, left: 0 });
assert.deepEqual(rectMask('vuWind', 0.5), { top: 0, right: 0, bottom: 0.5, left: 0 });
assert.deepEqual(rectMask('vdWind', 0.5), { top: 0.5, right: 0, bottom: 0, left: 0 });
assert.deepEqual(pushShift('hlSlice', 0.5), { side: 'right', shiftX: -0.5, shiftY: 0 });
assert.deepEqual(pushShift('hrSlice', 0.5), { side: 'right', shiftX: 0.5, shiftY: 0 });
assert.deepEqual(pushShift('vuSlice', 0.5), { side: 'right', shiftX: 0, shiftY: -0.5 });
assert.deepEqual(pushShift('vdSlice', 0.5), { side: 'right', shiftX: 0, shiftY: 0.5 });

const windProject = createProject('窗口', 1920, 1080, 30);
const windTrack = windProject.tracks.find((item) => item.type === 'video')!;
const nd1 = createClip({ kind: 'video', name: 'W1', source: 'w1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const nd2 = createClip({ kind: 'video', name: 'W2', source: 'w2.mp4', sourceDuration: 5, duration: 5, start: 5 });
nd2.transition = { kind: 'hlWind', duration: 1 };
windTrack.clips.push(nd1, nd2);
const windMid = previewFrameAt(windProject, 5.5);
const windRight = windMid.layers.find((l) => l.clip.id === nd2.id)!;
assert.equal(windRight.alpha, 1);
assert.deepEqual(windRight.rect, { top: 0, right: 0, bottom: 0, left: 0.5 });

const sliceProject = createProject('切片', 1920, 1080, 30);
const sliceTrack = sliceProject.tracks.find((item) => item.type === 'video')!;
const sl1 = createClip({ kind: 'video', name: 'S1', source: 's1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const sl2 = createClip({ kind: 'video', name: 'S2', source: 's2.mp4', sourceDuration: 5, duration: 5, start: 5 });
sl2.transition = { kind: 'hrSlice', duration: 1 };
sliceTrack.clips.push(sl1, sl2);
const sliceMid = previewFrameAt(sliceProject, 5.5);
const sliceRight = sliceMid.layers.find((l) => l.clip.id === sl2.id)!;
assert.equal(sliceRight.alpha, 1);
assert.equal(sliceRight.shiftX, 0.5);

const radialProject = createProject('径向', 1920, 1080, 30);
const radialTrack = radialProject.tracks.find((item) => item.type === 'video')!;
const rd1 = createClip({ kind: 'video', name: 'R1', source: 'r1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const rd2 = createClip({ kind: 'video', name: 'R2', source: 'r2.mp4', sourceDuration: 5, duration: 5, start: 5 });
rd2.transition = { kind: 'radial', duration: 1 };
radialTrack.clips.push(rd1, rd2);
const radialMid = previewFrameAt(radialProject, 5.5);
const radialRight = radialMid.layers.find((l) => l.clip.id === rd2.id)!;
assert.equal(radialRight.alpha, 1);
assert.equal(radialRight.circle, 0.5);

// 13. 挤压转场：单轴缩放随进度展开
assert.deepEqual(squeezeScale('squeezeH', 0.5), { sx: 0.5, sy: 1 });
assert.deepEqual(squeezeScale('squeezeV', 0.5), { sx: 1, sy: 0.5 });
assert.equal(squeezeScale('dissolve', 0.5), null);

const sqProject = createProject('挤压', 1920, 1080, 30);
const sqTrack = sqProject.tracks.find((item) => item.type === 'video')!;
const q1 = createClip({ kind: 'video', name: 'Q1', source: 'q1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const q2 = createClip({ kind: 'video', name: 'Q2', source: 'q2.mp4', sourceDuration: 5, duration: 5, start: 5 });
q2.transition = { kind: 'squeezeH', duration: 1 };
sqTrack.clips.push(q1, q2);
const sqMid = previewFrameAt(sqProject, 5.5);
const sqRight = sqMid.layers.find((l) => l.clip.id === q2.id)!;
assert.equal(sqRight.alpha, 1);
assert.deepEqual(sqRight.squeeze, { sx: 0.5, sy: 1 });

// 14. 缩放推入：整体从 0.4 放到 1
assert.deepEqual(zoomScale('zoomIn', 0), { sx: 0.4, sy: 0.4 });
assert.deepEqual(zoomScale('zoomIn', 0.5), { sx: 0.7, sy: 0.7 });
assert.deepEqual(zoomScale('zoomIn', 1), { sx: 1, sy: 1 });
assert.equal(zoomScale('dissolve', 0.5), null);

const zmProject = createProject('缩放', 1920, 1080, 30);
const zmTrack = zmProject.tracks.find((item) => item.type === 'video')!;
const z1 = createClip({ kind: 'video', name: 'Z1', source: 'z1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const z2 = createClip({ kind: 'video', name: 'Z2', source: 'z2.mp4', sourceDuration: 5, duration: 5, start: 5 });
z2.transition = { kind: 'zoomIn', duration: 1 };
zmTrack.clips.push(z1, z2);
const zmMid = previewFrameAt(zmProject, 5.5);
const zmRight = zmMid.layers.find((l) => l.clip.id === z2.id)!;
assert.equal(zmRight.alpha, 1);
assert.deepEqual(zmRight.squeeze, { sx: 0.7, sy: 0.7 });

// 15. 模糊过渡：初始模糊随进度消退
assert.equal(blurFade('blurTransition', 0), 8);
assert.equal(blurFade('blurTransition', 0.5), 4);
assert.equal(blurFade('blurTransition', 1), 0);
assert.equal(blurFade('dissolve', 0.5), null);

const bfProject = createProject('模糊', 1920, 1080, 30);
const bfTrack = bfProject.tracks.find((item) => item.type === 'video')!;
const b1 = createClip({ kind: 'video', name: 'B1', source: 'b1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const b2 = createClip({ kind: 'video', name: 'B2', source: 'b2.mp4', sourceDuration: 5, duration: 5, start: 5 });
b2.transition = { kind: 'blurTransition', duration: 1 };
bfTrack.clips.push(b1, b2);
const bfMid = previewFrameAt(bfProject, 5.5);
const bfRight = bfMid.layers.find((l) => l.clip.id === b2.id)!;
assert.equal(bfRight.alpha, 1);
assert.equal(bfRight.blur, 4);

// 16. 对角 / 四角擦除：角向映射与 polygon 字符串
assert.deepEqual(diagMask('diagTL', 0.5), { corner: 'tl', p: 0.5 });
assert.deepEqual(diagMask('wipeBR', 0.5), { corner: 'br', p: 0.5 });
assert.deepEqual(diagMask('diagTR', 0.5), { corner: 'tr', p: 0.5 });
assert.deepEqual(diagMask('wipeBL', 0.5), { corner: 'bl', p: 0.5 });
assert.equal(diagMask('dissolve', 0.5), null);
assert.equal(
  diagPolygon('diagTL', 0.5),
  'polygon(0% 0%, 50% 0%, 100% 100%, 0% 50%)',
);
assert.equal(
  diagPolygon('wipeBR', 0.5),
  'polygon(100% 100%, 100% 50%, 0% 0%, 50% 100%)',
);
assert.equal(diagPolygon('dissolve', 0.5), null);

const dgProject = createProject('对角', 1920, 1080, 30);
const dgTrack = dgProject.tracks.find((item) => item.type === 'video')!;
const d1 = createClip({ kind: 'video', name: 'D1', source: 'd1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const d2 = createClip({ kind: 'video', name: 'D2', source: 'd2.mp4', sourceDuration: 5, duration: 5, start: 5 });
d2.transition = { kind: 'diagTL', duration: 1 };
dgTrack.clips.push(d1, d2);
const dgMid = previewFrameAt(dgProject, 5.5);
const dgRight = dgMid.layers.find((l) => l.clip.id === d2.id)!;
assert.equal(dgRight.alpha, 1);
assert.equal(dgRight.poly, 'polygon(0% 0%, 50% 0%, 100% 100%, 0% 50%)');

// 17. 快 / 慢淡入缓动曲线
assert.equal(fadeAlpha('fadeFast', 0.5), 0.75);
assert.equal(fadeAlpha('fadeSlow', 0.5), 0.25);
assert.equal(fadeAlpha('dissolve', 0.5), 0.5);
assert.equal(fadeAlpha('fadeFast', 0), 0);
assert.equal(fadeAlpha('fadeSlow', 1), 1);

const fsProject = createProject('快慢淡入', 1920, 1080, 30);
const fsTrack = fsProject.tracks.find((item) => item.type === 'video')!;
const f1 = createClip({ kind: 'video', name: 'F1', source: 'f1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const f2 = createClip({ kind: 'video', name: 'F2', source: 'f2.mp4', sourceDuration: 5, duration: 5, start: 5 });
f2.transition = { kind: 'fadeSlow', duration: 1 };
fsTrack.clips.push(f1, f2);
const fsMid = previewFrameAt(fsProject, 5.5);
const fsRight = fsMid.layers.find((l) => l.clip.id === f2.id)!;
assert.equal(fsRight.alpha, 0.25);

// 18. 灰阶过渡：灰度随进度消退
assert.equal(grayscaleFade('fadeGrays', 0), 1);
assert.equal(grayscaleFade('fadeGrays', 0.5), 0.5);
assert.equal(grayscaleFade('fadeGrays', 1), 0);
assert.equal(grayscaleFade('dissolve', 0.5), null);

const gyProject = createProject('灰阶', 1920, 1080, 30);
const gyTrack = gyProject.tracks.find((item) => item.type === 'video')!;
const g1 = createClip({ kind: 'video', name: 'G1', source: 'g1.mp4', sourceDuration: 5, duration: 5, start: 0 });
const g2 = createClip({ kind: 'video', name: 'G2', source: 'g2.mp4', sourceDuration: 5, duration: 5, start: 5 });
g2.transition = { kind: 'fadeGrays', duration: 1 };
gyTrack.clips.push(g1, g2);
const gyMid = previewFrameAt(gyProject, 5.5);
const gyRight = gyMid.layers.find((l) => l.clip.id === g2.id)!;
assert.equal(gyRight.alpha, 1);
assert.equal(gyRight.gray, 0.5);

console.log('transitions tests passed: kind map, accept guard, preview frame layers, duration clamp');
