/**
 * 示波器纯统计函数：从一帧 RGBA 像素数据计算直方图 / 波形 / 矢量图数据。
 *
 * 本模块不依赖 DOM 与 Tauri，便于在 Node 下做参数自测；绘制由 React 组件完成。
 * 输入为 Canvas `getImageData().data`（RGBA，每像素 4 字节）。
 */

export interface Histogram {
  /** 红通道 0..1 占比，长度 bins */
  r: number[];
  g: number[];
  b: number[];
  /** 亮度（Rec.709 加权）0..1 占比，长度 bins */
  luma: number[];
}

export interface VectorPoint {
  /** 色度坐标 Cb'，-1（蓝）…1（黄） */
  cb: number;
  /** 色度坐标 Cr'，-1（绿）…1（红） */
  cr: number;
  /** 该网格内像素数（未归一化） */
  count: number;
}

/** Rec.709 亮度 0..255 */
export function lumaValue(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 计算 RGB 与亮度直方图；bins 为桶数（默认 256），返回占比 0..1 */
export function computeHistogram(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  bins = 256,
): Histogram {
  const r = new Array<number>(bins).fill(0);
  const g = new Array<number>(bins).fill(0);
  const b = new Array<number>(bins).fill(0);
  const luma = new Array<number>(bins).fill(0);
  const pixelCount = Math.max(1, width * height);

  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    const R = data[o];
    const G = data[o + 1];
    const B = data[o + 2];
    const li = Math.min(bins - 1, Math.floor((lumaValue(R, G, B) / 255) * bins));
    const ri = Math.min(bins - 1, Math.floor((R / 255) * bins));
    const gi = Math.min(bins - 1, Math.floor((G / 255) * bins));
    const bi = Math.min(bins - 1, Math.floor((B / 255) * bins));
    r[ri] += 1;
    g[gi] += 1;
    b[bi] += 1;
    luma[li] += 1;
  }

  const normalize = (arr: number[]) => arr.map((v) => v / pixelCount);
  return { r: normalize(r), g: normalize(g), b: normalize(b), luma: normalize(luma) };
}

/**
 * 亮度波形：返回每一列（x）的平均亮度 0..1 数组，长度等于 width。
 * 绘制时按列画竖向亮度分布，纵轴为亮度。
 */export function computeWaveform(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): number[] {
  const sums = new Array<number>(width).fill(0);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      sums[x] += lumaValue(data[o], data[o + 1], data[o + 2]) / 255;
    }
  }
  const rows = Math.max(1, height);
  return sums.map((sum) => sum / rows);
}

/** RGB Parade：每一列 R / G / B 三通道各自的平均值 0..1，长度等于 width */
export interface ParadeChannels {
  r: number[];
  g: number[];
  b: number[];
}

export function computeParade(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): ParadeChannels {
  const r = new Array<number>(width).fill(0);
  const g = new Array<number>(width).fill(0);
  const b = new Array<number>(width).fill(0);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      r[x] += data[o] / 255;
      g[x] += data[o + 1] / 255;
      b[x] += data[o + 2] / 255;
    }
  }

  const rows = Math.max(1, height);
  return {
    r: r.map((sum) => sum / rows),
    g: g.map((sum) => sum / rows),
    b: b.map((sum) => sum / rows),
  };
}

/**
 * 矢量图：BT.601 YCbCr 色度 (Cb, Cr) 散点聚合到 bands×bands 网格。
 * 返回非空网格点；count 为该网格像素数，供绘制点大小 / 透明度。
 */
export function computeVectorscope(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  bands = 32,
): VectorPoint[] {
  const grid = new Map<string, number>();
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    const R = data[o] / 255;
    const G = data[o + 1] / 255;
    const B = data[o + 2] / 255;
    // BT.601 色度偏移（0.5 为中性）
    const cb = 0.5 - 0.168736 * R - 0.331264 * G + 0.5 * B;
    const cr = 0.5 + 0.5 * R - 0.418688 * G - 0.081312 * B;
    const cbN = Math.max(-1, Math.min(1, (cb - 0.5) * 2));
    const crN = Math.max(-1, Math.min(1, (cr - 0.5) * 2));
    const gx = Math.max(0, Math.min(bands - 1, Math.floor(((cbN + 1) / 2) * bands)));
    const gy = Math.max(0, Math.min(bands - 1, Math.floor(((crN + 1) / 2) * bands)));
    const key = `${gx}:${gy}`;
    grid.set(key, (grid.get(key) ?? 0) + 1);
  }
  const points: VectorPoint[] = [];
  for (const [key, count] of grid) {
    const [gx, gy] = key.split(':').map(Number);
    const cb = (gx / (bands - 1)) * 2 - 1;
    const cr = (gy / (bands - 1)) * 2 - 1;
    points.push({ cb, cr, count });
  }
  return points;
}
