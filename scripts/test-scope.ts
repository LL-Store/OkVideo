/** 示波器统计函数（直方图 / 波形 / 矢量图）回归测试。 */

import {
  computeHistogram,
  computeParade,
  computeWaveform,
  computeVectorscope,
  lumaValue,
} from '../src/preview/scope.ts';

const W = 4;
const H = 4;

/** 构造 RGBA 数据：fill 为每像素 [r,g,b] */
function build(fill: Array<[number, number, number]>): Uint8ClampedArray {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    const [r, g, b] = fill[i % fill.length];
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return data;
}

// 1. 全白帧：直方图全部落在最高桶，亮度占比 1
const white = build([[255, 255, 255]]);
const whiteHist = computeHistogram(white, W, H, 256);
const last = 255;
if (whiteHist.luma[last] < 0.999) throw new Error('全白帧亮度应集中在最高桶');
if (whiteHist.r[last] < 0.999 || whiteHist.g[last] < 0.999 || whiteHist.b[last] < 0.999) {
  throw new Error('全白帧 RGB 应集中在最高桶');
}
const whiteWave = computeWaveform(white, W, H);
if (Math.abs(whiteWave[0] - 1) > 0.001) throw new Error('全白波形亮度应为 1');

// 2. 纯红帧：红桶最高，绿/蓝桶最低；亮度约 0.2126*255/255
const red = build([[255, 0, 0]]);
const redHist = computeHistogram(red, W, H, 256);
if (redHist.r[last] < 0.999) throw new Error('纯红帧红通道应集中在最高桶');
if (redHist.g[0] < 0.999 || redHist.b[0] < 0.999) throw new Error('纯红帧绿/蓝应集中在最低桶');
const expectedLuma = lumaValue(255, 0, 0) / 255;
const redWave = computeWaveform(red, W, H);
if (Math.abs(redWave[0] - expectedLuma) > 0.001) {
  throw new Error(`纯红波形亮度应为 ${expectedLuma}，实际 ${redWave[0]}`);
}

// 3. 矢量图：纯红应落在 Cr 为正（红端）、Cb 近中性；纯蓝落在 Cb 为正（蓝端）
const redVec = computeVectorscope(red, W, H, 32);
const redPoint = redVec[0];
if (!redPoint || redPoint.count !== W * H) throw new Error('纯红矢量图应聚合为单点');
if (redPoint.cr <= 0) throw new Error('纯红点应位于 Cr 红端（正值）');

const blue = build([[0, 0, 255]]);
const blueVec = computeVectorscope(blue, W, H, 32);
const bluePoint = blueVec[0];
if (!bluePoint || bluePoint.cb <= 0) throw new Error('纯蓝点应位于 Cb 蓝端（正值）');

// 4. 直方图各桶占比之和约为 1
const mixed = build([
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 255],
]);
const mixedHist = computeHistogram(mixed, W, H, 256);
const sum = mixedHist.luma.reduce((a, b) => a + b, 0);
if (Math.abs(sum - 1) > 0.001) throw new Error(`直方图占比之和应约为 1，实际 ${sum}`);

// 5. RGB Parade：纯红帧 R 通道为 1、G/B 为 0；全白帧三通道均为 1
const redParade = computeParade(red, W, H);
if (redParade.r.some((v) => Math.abs(v - 1) > 0.001)) throw new Error('纯红帧 Parade 红通道应为 1');
if (redParade.g.some((v) => v > 0.001) || redParade.b.some((v) => v > 0.001)) {
  throw new Error('纯红帧 Parade 绿/蓝通道应为 0');
}
const whiteParade = computeParade(white, W, H);
for (const channel of [whiteParade.r, whiteParade.g, whiteParade.b]) {
  if (channel.some((v) => Math.abs(v - 1) > 0.001)) throw new Error('全白帧 Parade 三通道均应为 1');
}

console.log('示波器统计自测通过');
