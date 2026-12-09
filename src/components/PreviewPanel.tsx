/**
 * 预览面板：按时间线把各轨道画面叠在舞台上（CSS 合成），并驱动媒体播放。
 *
 * 播放由 App 的 rAF 时钟推进 playhead；这里只负责把每个生效片段
 * 的 currentTime 对齐到 playhead，避免长时间播放产生漂移。
 */

import { useEffect, useRef, useState } from 'react';
import type { Clip, Project } from '@/types';
import { useAppStore } from '@/store';
import { projectDuration } from '@/timeline/ops';
import { previewFrameAt } from '@/timeline/transitions';
import { sampleKeyframes } from '@/timeline/keyframes';
import { sampleVolumeKeyframes } from '@/timeline/volumeKeyframes';
import { mediaUrl, isNative } from '@/io/native';
import { readProxyMap } from '@/io/proxyMap';
import { findProxyForSource } from '@/export/proxy';
import { buildCssColorFilter } from '@/media/cssFilter';
import { resolveText } from '@/media/textLayout';
import { installPreviewAudio, syncPreviewAudio } from '@/preview/audioGraph';
import { ScopePanel } from './ScopePanel';
import { formatTimecode } from '@/utils/time';
import { Icon } from './Icons';
import styles from './PreviewPanel.module.css';

/** 预览解码路径：命中已有代理且开关开启时挂低清代理；clip.source 始终存原片，导出仍回链原片。 */
function previewSource(source: string): string {
  if (!isNative() || !source) return source;
  if (!useAppStore.getState().settings.useProxy) return source;
  return findProxyForSource(source, readProxyMap()) ?? source;
}

interface StageSize {
  width: number;
  height: number;
}

interface LayerProps {
  clip: Clip;
  project: Project;
  playing: boolean;
  playhead: number;
  trackType: 'video' | 'overlay' | 'subtitle' | 'audio';
  /** 舞台像素 / 工程像素，用于把字号与偏移换算成屏幕尺寸 */
  scale: number;
  /** 转场产生的额外透明度 */
  alpha: number;
  shiftX?: number;
  shiftY?: number;
  /** 方向擦除遮罩：p 0→1 揭示进度 */
  mask?: { dir: 'left' | 'right' | 'top' | 'bottom'; p: number };
  /** 圆形遮罩半径 0..1（相对画面半对角线） */
  circle?: number;
  /** 矩形 / 开合遮罩四边收缩比例 0..1 */
  rect?: { top: number; right: number; bottom: number; left: number };
  /** 挤压转场单轴缩放比例 0..1 */
  squeeze?: { sx: number; sy: number };
  /** 模糊过渡初始强度（px，随进度消退） */
  blur?: number;
  /** 灰阶过渡灰度强度 1→0 */
  gray?: number;
  /** 对角 / 四角擦除 clip-path polygon 字符串 */
  poly?: string;
  /** 预览内直接拖拽产生的临时位移（工程像素） */
  dragX?: number;
  dragY?: number;
  /** 预览内拖拽缩放手柄产生的临时比例 */
  scaleOverride?: number;
  /** 轨道声像 -1…1 */
  trackPan: number;
  /** 轨道增益 / 静音 / 独奏 */
  trackVolume: number;
  trackMuted: boolean;
  soloMuted: boolean;
}

function syncElement(
  element: HTMLVideoElement | HTMLAudioElement | null,
  clip: Clip,
  playing: boolean,
  playhead: number,
  trackVolume: number,
  trackPan: number,
  trackMuted: boolean,
  soloMuted: boolean,
): void {
  if (!element) return;
  const target = Math.max(0, clip.inPoint + (playhead - clip.start) * clip.speed);
  if (Math.abs(element.currentTime - target) > 0.18) {
    try {
      element.currentTime = target;
    } catch {
      // 元数据还没加载好时忽略
    }
  }
  const level =
    trackMuted || soloMuted
      ? 0
      : sampleVolumeKeyframes(clip, playhead - clip.start) * trackVolume;
  const routed = syncPreviewAudio(element, clip, {
    level,
    pan: trackPan,
    playing,
  });
  // 接入 WebAudio 后音量由 gain 节点控制；否则回退到元素音量
  element.volume = routed ? 1 : Math.max(0, Math.min(1, level));
  element.muted = trackMuted || soloMuted;
  // 变速：预览的播放速率必须跟随片段速度，否则画面和播放头会越走越偏
  const rate = Math.max(0.25, Math.min(4, clip.speed || 1));
  if (Math.abs(element.playbackRate - rate) > 0.001) {
    try {
      element.playbackRate = rate;
    } catch {
      // 个别浏览器不支持该倍率时保持 1x
    }
  }
  if (playing) {
    void element.play().catch(() => {
      // 浏览器可能在用户未交互时拒绝播放，等下一次交互
    });
  } else {
    element.pause();
  }
}

function MediaLayer({
  clip,
  project,
  playing,
  playhead,
  trackType,
  scale,
  alpha,
  trackVolume,
  trackPan,
  trackMuted,
  soloMuted,
  shiftX = 0,
  shiftY = 0,
  mask,
  circle,
  rect,
  squeeze,
  blur,
  gray,
  poly,
  dragX = 0,
  dragY = 0,
  scaleOverride,
}: LayerProps) {  const ref = useRef<HTMLVideoElement | HTMLAudioElement>(null);

  const rotation = clip.transform.rotation ?? 0;
  const flipH = clip.transform.flipH === true;
  const flipV = clip.transform.flipV === true;
  const crop = clip.transform.crop;
  const frameTransform = sampleKeyframes(clip, Math.max(0, playhead - clip.start));
  const displayScale =
    scaleOverride ?? Math.max(0.01, Math.min(3, frameTransform.scale || 1));
  const cropped = crop && (crop.left > 0.001 || crop.right > 0.001 || crop.top > 0.001 || crop.bottom > 0.001);
  const squeezeSx = squeeze ? squeeze.sx : 1;
  const squeezeSy = squeeze ? squeeze.sy : 1;
  // 转场方向擦除遮罩：未揭示一侧按进度压入 inset，与裁剪 inset 取四边交集
  let maskTop = 0;
  let maskRight = 0;
  let maskBottom = 0;
  let maskLeft = 0;
  if (mask) {
    const hidden = (1 - Math.min(1, Math.max(0, mask.p))) * 100;
    if (mask.dir === 'left') maskRight = hidden;
    else if (mask.dir === 'right') maskLeft = hidden;
    else if (mask.dir === 'top') maskTop = hidden;
    else maskBottom = hidden;
  }
  const rectTop = rect ? rect.top * 50 : 0;
  const rectRight = rect ? rect.right * 50 : 0;
  const rectBottom = rect ? rect.bottom * 50 : 0;
  const rectLeft = rect ? rect.left * 50 : 0;
  const insetTop = Math.max(cropped ? crop.top * 100 : 0, maskTop, rectTop);
  const insetRight = Math.max(cropped ? crop.right * 100 : 0, maskRight, rectRight);
  const insetBottom = Math.max(cropped ? crop.bottom * 100 : 0, maskBottom, rectBottom);
  const insetLeft = Math.max(cropped ? crop.left * 100 : 0, maskLeft, rectLeft);
  const cropStyle =
    poly !== undefined
      ? { clipPath: poly }
      : circle !== undefined
        ? { clipPath: `circle(${Math.min(1, Math.max(0, circle)) * 50}% at 50% 50%)` }
        : cropped || mask || rect
          ? { clipPath: `inset(${insetTop}% ${insetRight}% ${insetBottom}% ${insetLeft}%)` }
          : {};
  const rotateFit =
    rotation === 90 || rotation === 270
      ? Math.min(1, project.width / project.height, project.height / project.width)
      : 1;
  const blurPx = Math.max(0, Math.min(20, clip.filter.blur ?? 0));
  const transitionBlur = Math.max(0, Math.min(20, blur ?? 0));
  const glow = Math.max(0, Math.min(100, clip.filter.glow ?? 0));
  const glowRadius = (glow / 100) * 16;
  const colorParts = buildCssColorFilter(clip.filter).parts;
  const totalBlur = Math.max(blurPx, transitionBlur);
  if (totalBlur > 0) colorParts.push(`blur(${totalBlur}px)`);
  const grayLevel = Math.max(0, Math.min(1, gray ?? 0));
  if (grayLevel > 0) colorParts.push(`grayscale(${grayLevel})`);
  if (glow > 0) {
    colorParts.push(`drop-shadow(0 0 ${glowRadius}px rgba(255,255,255,${(glow / 100) * 0.7}))`);
  }
  const colorFilter = colorParts.join(' ');

  useEffect(() => {
    syncElement(ref.current, clip, playing, playhead, trackVolume, trackPan, trackMuted, soloMuted);
  }, [clip, playing, playhead, trackVolume, trackPan, trackMuted, soloMuted]);

  if (clip.kind === 'text') {
    const text = clip.text;
    if (!text) return null;
    const r = resolveText(text, text.fontSize);
    const animation = text.animation ?? 'none';
    const raw = Math.min(1, Math.max(0, (playhead - clip.start) / 0.35));
    const eased = 1 - (1 - raw) * (1 - raw);
    const slideX =
      animation === 'slideLeft'
        ? -((1 - eased) * project.width * 0.08)
        : animation === 'slideRight'
          ? (1 - eased) * project.width * 0.08
          : 0;
    const slideY =
      animation === 'slideUp' ? (1 - eased) * 4 : animation === 'slideDown' ? -(1 - eased) * 4 : 0;
    const enterOpacity = animation === 'fade' ? eased : 1;
    const useGradient = Boolean(r.gradientFrom && r.gradientTo);
    const hasShadow = r.shadowBlur > 0 || r.shadowOffsetX !== 0 || r.shadowOffsetY !== 0;
    return (
      <div
        className={styles.textLayer}
        style={{
          top: `${(0.78 + (frameTransform.y + dragY) / project.height) * 100 + slideY}%`,
          left: '8%',
          width: '84%',
          transform: `translateY(-50%) translateX(${(frameTransform.x + dragX) * scale + slideX}px)`,
        }}
      >
        <div
          style={{
            display: 'inline-block',
            backgroundColor: r.bgColor || undefined,
            opacity: r.bgColor ? r.bgOpacity : undefined,
            padding: r.bgColor ? `${r.bgPaddingY * scale}px ${r.bgPaddingX * scale}px` : undefined,
            borderRadius: r.bgColor ? r.bgRadius * scale : undefined,
          }}
        >
          <div
            style={{
              fontFamily: text.fontFamily,
              fontWeight: text.bold ? 700 : 400,
              fontSize: `${text.fontSize * scale}px`,
              lineHeight: r.lineHeight,
              letterSpacing: `${r.letterSpacing * scale}px`,
              color: useGradient ? 'transparent' : text.color,
              textAlign: text.align,
              opacity: frameTransform.opacity * alpha * enterOpacity,
              WebkitTextStroke: text.outline ? `${r.outlineWidth * scale}px ${r.outlineColor}` : undefined,
              paintOrder: 'stroke fill',
              textShadow: hasShadow
                ? `${r.shadowOffsetX * scale}px ${r.shadowOffsetY * scale}px ${r.shadowBlur * scale}px ${r.shadowColor}`
                : 'none',
              backgroundImage: useGradient
                ? `linear-gradient(${r.gradientAngle}deg, ${r.gradientFrom}, ${r.gradientTo})`
                : undefined,
              WebkitBackgroundClip: useGradient ? 'text' : undefined,
              backgroundClip: useGradient ? 'text' : undefined,
              whiteSpace: 'pre-wrap',
            }}
          >
            {text.content}
          </div>
        </div>
      </div>
    );
  }

  if (clip.kind === 'color') {
    return (
      <div
        className={styles.fillLayer}
        style={{
          background: clip.color ?? '#000000',
          opacity: frameTransform.opacity * alpha,
          transform: `translate(${shiftX * 100}%, ${shiftY * 100}%)`,
        }}
      />
    );
  }

  if (clip.kind === 'audio') {
    return (
      <audio
        ref={ref as React.RefObject<HTMLAudioElement>}
        src={mediaUrl(clip.source)}
        preload="auto"
        className={styles.hidden}
      />
    );
  }

  // 调整图层自身不渲染实体画面，调色在导出时合并到下层片段
  if (clip.kind === 'adjust') {
    return null;
  }

  if (clip.kind === 'image') {
    return (
      <div className={styles.fillLayer}>
        <img
          src={mediaUrl(clip.source)}
          className={styles.media}
          style={{
            opacity: frameTransform.opacity * alpha,
            filter: colorFilter,
            transform: `translate(${shiftX * 100}%, ${shiftY * 100}%) translate(${
              ((frameTransform.x + dragX) / project.width) * 100
            }%, ${
              ((frameTransform.y + dragY) / project.height) * 100
            }%) rotate(${rotation}deg) scale(${displayScale * rotateFit}) scaleX(${
              (flipH ? -1 : 1) * squeezeSx
            }) scaleY(${(flipV ? -1 : 1) * squeezeSy})`,
            ...cropStyle,
          }}
          alt={clip.name}
          draggable={false}
        />
      </div>
    );
  }

  const overlay = trackType === 'overlay';
  return (
    <video
      ref={ref as React.RefObject<HTMLVideoElement>}
      src={mediaUrl(previewSource(clip.source))}
      className={overlay ? styles.overlayMedia : styles.media}
      style={{
        opacity: frameTransform.opacity * alpha,
        filter: colorFilter,
        mixBlendMode: clip.blend && clip.blend !== 'normal' ? clip.blend : 'normal',
        width: overlay ? `${displayScale * 100}%` : '100%',
        height: overlay ? `${displayScale * 100}%` : '100%',
        left: overlay ? `${50 + ((frameTransform.x + dragX) / project.width) * 100}%` : 0,
        top: overlay ? `${50 + ((frameTransform.y + dragY) / project.height) * 100}%` : 0,
        transform: `${overlay ? 'translate(-50%, -50%) ' : ''}translate(${shiftX * 100}%, ${shiftY * 100}%) ${
          overlay ? '' : `translate(${((frameTransform.x + dragX) / project.width) * 100}%, ${
            ((frameTransform.y + dragY) / project.height) * 100
          }%) `
        }rotate(${rotation}deg) scale(${(overlay ? rotateFit : displayScale * rotateFit)}) scaleX(${(flipH ? -1 : 1) * squeezeSx}) scaleY(${(flipV ? -1 : 1) * squeezeSy})`,
        transformOrigin: overlay ? 'center center' : '50% 50%',
        objectFit: 'contain',
        ...cropStyle,
      }}
      preload="auto"
      muted={false}
    />
  );
}

export function PreviewPanel() {
  const project = useAppStore((state) => state.project);
  const playhead = useAppStore((state) => state.playhead);
  const playing = useAppStore((state) => state.playing);
  const selection = useAppStore((state) => state.selection);
  const showSafeFrame = useAppStore((state) => state.settings.showSafeFrame);
  const showGrid = useAppStore((state) => state.settings.showGrid);
  const showScope = useAppStore((state) => state.settings.showScope);
  const togglePlay = useAppStore((state) => state.togglePlay);
  const setPlayhead = useAppStore((state) => state.setPlayhead);

  const hostRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<StageSize>({ width: 0, height: 0 });
  const [dragOffset, setDragOffset] = useState<{ clipId: string; dx: number; dy: number } | null>(null);
  const dragOffsetRef = useRef<{ clipId: string; dx: number; dy: number } | null>(null);
  const [resizeOffset, setResizeOffset] = useState<{
    clipId: string;
    scale: number;
    x: number;
    y: number;
  } | null>(null);
  const resizeOffsetRef = useRef<{
    clipId: string;
    scale: number;
    x: number;
    y: number;
  } | null>(null);
  const resizeRef = useRef<{
    clipId: string;
    startX: number;
    baseScale: number;
    baseX: number;
    baseY: number;
    left: number;
    top: number;
    width: number;
    height: number;
    projectWidth: number;
    projectHeight: number;
  } | null>(null);
  const dragRef = useRef<{
    clipId: string;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    rect: DOMRect;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    installPreviewAudio();
  }, []);

  // 预览画面拖拽：按下时只记录起点，移动时用本地偏移实时跟随，松开时才写入一次历史
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 3) return;
      drag.moved = true;
      const offset = {
        clipId: drag.clipId,
        dx: ((event.clientX - drag.startX) / drag.rect.width) * project.width,
        dy: ((event.clientY - drag.startY) / drag.rect.height) * project.height,
      };
      dragOffsetRef.current = offset;
      setDragOffset(offset);
    };
    const onUp = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (!drag) return;
      const offset = dragOffsetRef.current;
      dragOffsetRef.current = null;
      setDragOffset(null);
      if (!drag.moved) return;
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 250);
      if (!offset || offset.clipId !== drag.clipId) return;
      const state = useAppStore.getState();
      const clip = state.project.tracks.flatMap((track) => track.clips).find((item) => item.id === drag.clipId);
      if (!clip) return;
      if (Math.abs(offset.dx) < 0.5 && Math.abs(offset.dy) < 0.5) return;
      state.updateClip(drag.clipId, {
        transform: { ...clip.transform, x: drag.baseX + offset.dx, y: drag.baseY + offset.dy },
        keyframes: clip.keyframes?.map((point) => ({
          ...point,
          x: point.x + offset.dx,
          y: point.y + offset.dy,
        })),
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [project.width, project.height]);

  // 画中画缩放手柄：右下角拖动，左上角锚定；放大到画面边缘时自动停住，手柄始终可见
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const resize = resizeRef.current;
      if (!resize) return;
      const availableX = Math.max(0.05, (resize.width - resize.left - 4) / resize.width);
      const availableY = Math.max(0.05, (resize.height - resize.top - 4) / resize.height);
      const maxScale = Math.min(3, availableX, availableY);
      const next = Math.max(0.05, Math.min(maxScale, resize.baseScale + (event.clientX - resize.startX) / resize.width));
      const rounded = Number(next.toFixed(3));
      const centerX = resize.left + (resize.width * rounded) / 2;
      const centerY = resize.top + (resize.height * rounded) / 2;
      const x = Number(((centerX / resize.width - 0.5) * resize.projectWidth).toFixed(1));
      const y = Number(((centerY / resize.height - 0.5) * resize.projectHeight).toFixed(1));
      const value = { clipId: resize.clipId, scale: rounded, x, y };
      resizeOffsetRef.current = value;
      setResizeOffset(value);
    };
    const onUp = () => {
      const resize = resizeRef.current;
      resizeRef.current = null;
      const offset = resizeOffsetRef.current;
      resizeOffsetRef.current = null;
      setResizeOffset(null);
      if (!resize || !offset || offset.clipId !== resize.clipId) return;
      if (Math.abs(offset.scale - resize.baseScale) < 0.002) return;
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 250);
      const state = useAppStore.getState();
      const clip = state.project.tracks.flatMap((track) => track.clips).find((item) => item.id === resize.clipId);
      if (!clip) return;
      const ratio = offset.scale / Math.max(0.01, resize.baseScale);
      const dx = offset.x - resize.baseX;
      const dy = offset.y - resize.baseY;
      state.updateClip(resize.clipId, {
        transform: { ...clip.transform, scale: offset.scale, x: offset.x, y: offset.y },
        keyframes: clip.keyframes?.map((point) => ({
          ...point,
          x: Number((point.x + dx).toFixed(1)),
          y: Number((point.y + dy).toFixed(1)),
          scale: Number(Math.max(0.05, Math.min(5, point.scale * ratio)).toFixed(3)),
        })),
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [project.width, project.height]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const ratio = project.width / project.height;
    const measure = () => {
      const rect = host.getBoundingClientRect();
      const availableWidth = Math.max(120, rect.width - 32);
      const availableHeight = Math.max(80, rect.height - 32);
      let width = availableWidth;
      let height = width / ratio;
      if (height > availableHeight) {
        height = availableHeight;
        width = height * ratio;
      }
      setStage({ width: Math.round(width), height: Math.round(height) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [project.width, project.height]);

  const duration = projectDuration(project);
  const frame = previewFrameAt(project, playhead);
  const layers = frame.layers;
  const soloActive = project.tracks.some((track) => track.enabled && track.solo);
  const hasVisual = layers.some(
    (layer) => layer.clip.kind !== 'audio' && layer.clip.kind !== 'adjust' && layer.alpha > 0.01,
  );
  // 整个工程里一个画面片段都没有才算「空舞台」。不能用 hasVisual 判断，
  // 否则播放头落在片段之间的空隙时，舞台会在白底和黑底之间来回闪。
  const emptyProject = !project.tracks.some((track) =>
    track.clips.some((clip) => clip.kind !== 'audio' && clip.kind !== 'adjust'),
  );
  const missingCount = project.tracks.reduce(
    (sum, track) => sum + track.clips.filter((clip) => clip.missing).length,
    0,
  );

  const step = 1 / (project.fps || 30);

  const selectedPiP = [...layers]
    .reverse()
    .find(
      (layer) =>
        selection.includes(layer.clip.id) &&
        layer.track.type === 'overlay' &&
        (layer.clip.kind === 'video' || layer.clip.kind === 'image') &&
        layer.alpha > 0.01,
    );
  const pipTransform = selectedPiP
    ? sampleKeyframes(selectedPiP.clip, Math.max(0, playhead - selectedPiP.clip.start))
    : null;
  const pipScale =
    selectedPiP && resizeOffset?.clipId === selectedPiP.clip.id
      ? resizeOffset.scale
      : pipTransform
        ? Math.max(0.05, Math.min(3, pipTransform.scale || 1))
        : 1;
  const pipX =
    selectedPiP && resizeOffset?.clipId === selectedPiP.clip.id
      ? resizeOffset.x
      : pipTransform?.x ?? 0;
  const pipY =
    selectedPiP && resizeOffset?.clipId === selectedPiP.clip.id
      ? resizeOffset.y
      : pipTransform?.y ?? 0;

  const beginPiPResize = (event: React.PointerEvent<HTMLButtonElement>, clip: Clip) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const transform = sampleKeyframes(clip, Math.max(0, playhead - clip.start));
    if (playing) useAppStore.getState().setPlaying(false);
    const baseScale = Math.max(0.05, Math.min(3, transform.scale || 1));
    const boxWidth = stage.width * baseScale;
    const boxHeight = stage.height * baseScale;
    const left = stage.width * (0.5 + transform.x / project.width) - boxWidth / 2;
    const top = stage.height * (0.5 + transform.y / project.height) - boxHeight / 2;
    resizeRef.current = {
      clipId: clip.id,
      startX: event.clientX,
      baseScale,
      baseX: transform.x,
      baseY: transform.y,
      left,
      top,
      width: Math.max(1, stage.width),
      height: Math.max(1, stage.height),
      projectWidth: project.width,
      projectHeight: project.height,
    };
    resizeOffsetRef.current = { clipId: clip.id, scale: baseScale, x: transform.x, y: transform.y };
    setResizeOffset({ clipId: clip.id, scale: baseScale, x: transform.x, y: transform.y });
  };

  const beginPreviewDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || stage.width <= 0 || stage.height <= 0) return;
    const visual = layers.filter(
      (layer) =>
        layer.alpha > 0.01 &&
        !layer.clip.missing &&
        layer.clip.kind !== 'audio' &&
        layer.clip.kind !== 'color' &&
        layer.clip.kind !== 'adjust',
    );
    if (!visual.length) return;
    const state = useAppStore.getState();
    const selected = visual.find((layer) => state.selection.includes(layer.clip.id));
    const target = selected ?? visual[visual.length - 1];
    if (playing) state.setPlaying(false);
    if (state.selection.length !== 1 || state.selection[0] !== target.clip.id) {
      state.selectClip(target.clip.id);
    }
    const rect = event.currentTarget.getBoundingClientRect();
    dragRef.current = {
      clipId: target.clip.id,
      startX: event.clientX,
      startY: event.clientY,
      baseX: target.clip.transform.x,
      baseY: target.clip.transform.y,
      rect,
      moved: false,
    };
    dragOffsetRef.current = { clipId: target.clip.id, dx: 0, dy: 0 };
    event.preventDefault();
  };

  return (
    <section className={styles.panel}>
      <div className={styles.stageHost} ref={hostRef}>
        <div
          className={`${styles.stage} ${hasVisual ? styles.stageDraggable : ''} ${
            emptyProject ? styles.stageEmpty : ''
          } ${dragOffset ? styles.stageDragging : ''}`}
          style={{ width: stage.width, height: stage.height }}
          onPointerDown={beginPreviewDrag}
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              return;
            }
            if (!playing) togglePlay();
          }}
        >
          {layers.map(({ track, clip, alpha, shiftX, shiftY, mask, circle, rect, squeeze, blur, gray, poly }) => (
            <MediaLayer
              key={clip.id}
              clip={clip}
              project={project}
              playing={playing}
              playhead={playhead}
              trackType={track.type}
              scale={stage.width > 0 ? stage.width / project.width : 0.5}
              alpha={alpha}
              shiftX={shiftX}
              shiftY={shiftY}
              mask={mask}
              circle={circle}
              rect={rect}
              squeeze={squeeze}
              blur={blur}
              gray={gray}
              poly={poly}
              dragX={
                resizeOffset?.clipId === clip.id && pipTransform
                  ? resizeOffset.x - pipTransform.x
                  : dragOffset?.clipId === clip.id
                    ? dragOffset.dx
                    : 0
              }
              dragY={
                resizeOffset?.clipId === clip.id && pipTransform
                  ? resizeOffset.y - pipTransform.y
                  : dragOffset?.clipId === clip.id
                    ? dragOffset.dy
                    : 0
              }
              scaleOverride={resizeOffset?.clipId === clip.id ? resizeOffset.scale : undefined}
              trackVolume={track.volume ?? 1}
              trackPan={track.pan ?? 0}
              trackMuted={track.muted === true || (track.type === 'audio' && !track.enabled)}
              soloMuted={soloActive && !track.solo}
            />
          ))}
          {showGrid ? (
            <div className={styles.overlayGrid} aria-hidden>
              <span className={styles.gridV} style={{ left: '33.333%' }} />
              <span className={styles.gridV} style={{ left: '66.667%' }} />
              <span className={styles.gridH} style={{ top: '33.333%' }} />
              <span className={styles.gridH} style={{ top: '66.667%' }} />
            </div>
          ) : null}
          {showSafeFrame ? <div className={styles.safeFrame} aria-hidden /> : null}
          {frame.veil ? (
            <div
              className={styles.veil}
              style={{ background: frame.veil.color, opacity: frame.veil.alpha }}
            />
          ) : null}
          {selectedPiP && pipTransform ? (
            <div
              className={styles.pipBox}
              style={{
                left: stage.width * (0.5 + pipX / project.width) - (stage.width * pipScale) / 2,
                top: stage.height * (0.5 + pipY / project.height) - (stage.height * pipScale) / 2,
                width: stage.width * pipScale,
                height: stage.height * pipScale,
              }}
            >
              <button
                type="button"
                className={styles.pipHandle}
                title="拖动调整画中画大小"
                onPointerDown={(event) => beginPiPResize(event, selectedPiP.clip)}
                onClick={(event) => event.stopPropagation()}
              />
            </div>
          ) : null}
          {emptyProject ? (
            <div className={styles.empty}>
              <Icon name="film" size={30} />
              <span className={styles.emptyTitle}>把素材拖到下方轨道开始编辑</span>
              <span className={styles.emptyHint}>也可以双击素材库里的条目快速添加</span>
            </div>
          ) : null}
          {playing || !hasVisual ? null : (
            <div className={styles.playHint}>
              <Icon name="play" size={26} />
            </div>
          )}
        </div>

        <div className={styles.stageMeta}>
          <span>
            {project.width} × {project.height} · {project.fps} fps
          </span>
          {missingCount > 0 ? (
            <button
              type="button"
              className={styles.missing}
              title="点击重新链接缺失素材"
              onClick={() => useAppStore.getState().openDialog('relink')}
            >
              <Icon name="warn" size={12} /> {missingCount} 个片段缺少素材，点击重连
            </button>
          ) : null}
        </div>
      </div>

      {showScope ? <ScopePanel hostRef={hostRef} /> : null}

      <div className={styles.transport}>
        <button
          type="button"
          className={styles.transportButton}
          title="上一帧"
          onClick={() => {
            useAppStore.getState().setPlaying(false);
            setPlayhead(playhead - step);
          }}
        >
          <Icon name="skipBack" />
        </button>
        <button type="button" className={styles.playButton} title={playing ? '暂停' : '播放'} onClick={togglePlay}>
          <Icon name={playing ? 'pause' : 'play'} size={18} />
        </button>
        <button
          type="button"
          className={styles.transportButton}
          title="下一帧"
          onClick={() => {
            useAppStore.getState().setPlaying(false);
            setPlayhead(playhead + step);
          }}
        >
          <Icon name="skipForward" />
        </button>

        <span className={styles.timecode}>{formatTimecode(playhead, project.fps)}</span>
        <span className={styles.duration}>/ {formatTimecode(duration, project.fps)}</span>

        <button
          type="button"
          className={styles.transportButton}
          title="回到开头"
          onClick={() => {
            useAppStore.getState().setPlaying(false);
            setPlayhead(0);
          }}
        >
          <Icon name="skipBack" size={13} />
        </button>
        <button
          type="button"
          className={styles.transportButton}
          title="跳到结尾"
          onClick={() => {
            useAppStore.getState().setPlaying(false);
            setPlayhead(duration);
          }}
        >
          <Icon name="skipForward" size={13} />
        </button>
      </div>
    </section>
  );
}
