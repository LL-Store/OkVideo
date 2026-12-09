/**
 * 示波器面板：从预览舞台内首个已加载的视频 / 图像元素取一帧，
 * 绘制直方图、亮度波形与矢量图。
 *
 * 取帧为近似：多图层 CSS 合成无法逐元素还原，这里统计主素材帧；
 * 若 canvas 被本地素材污染（getImageData 抛错），面板显示为空状态。
 */

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import {
  computeHistogram,
  computeParade,
  computeWaveform,
  computeVectorscope,
} from '@/preview/scope';
import styles from './ScopePanel.module.css';

const RED = '#ff5f56';
const GREEN = '#27c93f';
const BLUE = '#3793ff';
const GRAY = '#c8c8c8';
const GRID = 'rgba(128,128,128,0.25)';

interface ScopePanelProps {
  hostRef: RefObject<HTMLDivElement | null>;
}

function pickSource(host: HTMLDivElement): HTMLVideoElement | HTMLImageElement | null {
  const videos = Array.from(host.querySelectorAll('video'));
  for (const video of videos) {
    if (video.videoWidth > 0 && video.readyState >= 2) return video;
  }
  const images = Array.from(host.querySelectorAll('img'));
  for (const image of images) {
    if (image.naturalWidth > 0) return image;
  }
  return null;
}

function readFrame(source: HTMLVideoElement | HTMLImageElement): ImageData | null {
  const width = 160;
  const height = 90;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    ctx.drawImage(source, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  } catch {
    return null;
  }
}

function drawHistogram(canvas: HTMLCanvasElement, hist: ReturnType<typeof computeHistogram>) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = GRID;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  const series: Array<[number[], string]> = [
    [hist.r, RED],
    [hist.g, GREEN],
    [hist.b, BLUE],
    [hist.luma, GRAY],
  ];
  for (const [data, color] of series) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    const n = data.length;
    for (let i = 0; i < n; i += 1) {
      const x = (i / (n - 1)) * w;
      const y = h - Math.min(1, data[i]) * h;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function drawWaveform(canvas: HTMLCanvasElement, wave: number[]) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = GRID;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  ctx.fillStyle = GRAY;
  const cols = wave.length;
  for (let i = 0; i < cols; i += 1) {
    const x = (i / Math.max(1, cols - 1)) * w;
    const y = h - Math.min(1, wave[i]) * h;
    ctx.fillRect(x, y, 1, Math.max(1, h - y));
  }
}

function drawParade(canvas: HTMLCanvasElement, parade: ReturnType<typeof computeParade>) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = GRID;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  const channels: Array<[number[], string]> = [
    [parade.r, RED],
    [parade.g, GREEN],
    [parade.b, BLUE],
  ];
  const cols = parade.r.length;
  for (const [values, color] of channels) {
    ctx.fillStyle = color;
    for (let i = 0; i < cols; i += 1) {
      const x = (i / Math.max(1, cols - 1)) * w;
      const y = h - Math.min(1, values[i]) * h;
      ctx.fillRect(x, y, 1, Math.max(1, h - y));
    }
  }
}

function drawVectorscope(canvas: HTMLCanvasElement, points: ReturnType<typeof computeVectorscope>) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) / 2 - 4;

  ctx.strokeStyle = GRID;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - radius, cy);
  ctx.lineTo(cx + radius, cy);
  ctx.moveTo(cx, cy - radius);
  ctx.lineTo(cx, cy + radius);
  ctx.stroke();

  const max = points.reduce((acc, p) => Math.max(acc, p.count), 1);
  for (const point of points) {
    const x = cx + point.cb * radius;
    const y = cy - point.cr * radius;
    const alpha = 0.25 + 0.75 * (point.count / max);
    ctx.fillStyle = `rgba(230,230,230,${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function ScopePanel({ hostRef }: ScopePanelProps) {
  const histRef = useRef<HTMLCanvasElement>(null);
  const waveRef = useRef<HTMLCanvasElement>(null);
  const vectorRef = useRef<HTMLCanvasElement>(null);
  const paradeRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const source = pickSource(host);
    if (!source) return;
    const frame = readFrame(source);
    if (!frame) return;
    const { data, width, height } = frame;

    if (histRef.current) {
      drawHistogram(histRef.current, computeHistogram(data, width, height));
    }
    if (waveRef.current) {
      drawWaveform(waveRef.current, computeWaveform(data, width, height));
    }
    if (vectorRef.current) {
      drawVectorscope(vectorRef.current, computeVectorscope(data, width, height));
    }
    if (paradeRef.current) {
      drawParade(paradeRef.current, computeParade(data, width, height));
    }
  });

  return (
    <div className={styles.scope}>
      <div className={styles.meter}>
        <span className={styles.title}>直方图</span>
        <canvas ref={histRef} width={180} height={56} className={styles.canvas} />
      </div>
      <div className={styles.meter}>
        <span className={styles.title}>波形</span>
        <canvas ref={waveRef} width={180} height={56} className={styles.canvas} />
      </div>
      <div className={styles.meter}>
        <span className={styles.title}>矢量图</span>
        <canvas ref={vectorRef} width={72} height={56} className={styles.canvas} />
      </div>
      <div className={styles.meter}>
        <span className={styles.title}>RGB Parade</span>
        <canvas ref={paradeRef} width={180} height={56} className={styles.canvas} />
      </div>
    </div>
  );
}
