/**
 * 时间线面板：标尺、轨道头、片段块与全部拖拽交互。
 *
 * 交互原则：拖拽过程中只更新本地预览偏移，松手时才调用 store 的编辑动作，
 * 这样一次拖动只产生一条撤销记录，拖动过程也不会因为每帧克隆工程而卡顿。
 */

import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Clip, Marker, Track } from '@/types';
import { useAppStore, collectReferences } from '@/store';
import { TRACK_TYPE_LABEL, MIN_CLIP_DURATION } from '@/constants';
import { boxesOverlap, clipDuration, projectDuration, snapPixelTolerance, snapStart, snapReference, snapToEdges, trackJunctions, trackReferences } from '@/timeline/ops';
import type { Box } from '@/timeline/ops';
import { TRANSITION_OPTIONS, clampTransitionDuration, transitionName } from '@/timeline/transitions';
import { formatTimecode } from '@/utils/time';
import { Icon } from './Icons';
import { loadWaveform } from '@/media/waveform';
import { replaceSelectedClip, freezeSelectedFrame, insertStillFrame } from '@/io/actions';
import styles from './TimelinePanel.module.css';

const MIN_STEP = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];

function pickStep(zoom: number): number {
  for (const step of MIN_STEP) {
    if (step * zoom >= 64) return step;
  }
  return MIN_STEP[MIN_STEP.length - 1];
}

const TRACK_ICON: Record<Track['type'], 'film' | 'layers' | 'text' | 'music'> = {
  video: 'film',
  overlay: 'layers',
  subtitle: 'text',
  audio: 'music',
};

/** 不同链接组的区分色：同一 linkId 稳定落到同一颜色，不同组尽量错开 */
const LINK_PALETTE = [
  '#2d8ceb',
  '#e8833a',
  '#3fa66a',
  '#9b6dd6',
  '#2bb3b3',
  '#d6608a',
  '#c9a227',
  '#6b8fd6',
];

function linkGroupColor(linkId: string): string {
  let hash = 0;
  for (let i = 0; i < linkId.length; i += 1) {
    hash = (hash * 31 + linkId.charCodeAt(i)) >>> 0;
  }
  return LINK_PALETTE[hash % LINK_PALETTE.length];
}

/** 右键菜单不超出视口：低轨道右键时向上翻，保证整张菜单可见 */
function clampMenuPosition(x: number, y: number, width: number, height: number) {
  const maxY = Math.max(8, window.innerHeight - Math.min(height, window.innerHeight - 16) - 8);
  return {
    x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(y, maxY)),
  };
}

interface DragState {
  mode: 'move' | 'trimStart' | 'trimEnd';
  clipId: string;
  startX: number;
  originStart: number;
  originDuration: number;
  originEnd: number;
  ripple: boolean;
  pointerId: number;
}

function Waveform({
  path,
  sourceDuration,
  inPoint,
  outPoint,
  width,
}: {
  path: string;
  sourceDuration: number;
  inPoint: number;
  outPoint: number;
  width: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      const peaks = await loadWaveform(path, sourceDuration || outPoint || 0);
      if (disposed || !peaks || !ref.current) return;
      const canvas = ref.current;
      // 画布按时间线宽度画，但**位图**像素宽度必须封顶：3 小时素材在默认缩放下有 44 万
      // CSS 像素宽，乘上 dpr 之后一张波形图要占上百兆内存，8G 机器上足够把进程顶到
      // 「内存不足」而闪退。位图按 8000 封顶，显示宽度仍然铺满片段，由 CSS 拉伸。
      const pixelWidth = Math.min(8000, Math.max(2, Math.round(width)));
      const height = 20;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(pixelWidth * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, pixelWidth, height);
      ctx.fillStyle = getComputedStyle(canvas).color;
      const total = Math.max(0.001, sourceDuration || outPoint || 1);
      const from = Math.max(0, Math.min(peaks.length - 1, Math.floor((inPoint / total) * peaks.length)));
      const to = Math.max(from + 1, Math.min(peaks.length, Math.ceil((outPoint / total) * peaks.length)));
      const center = height / 2;
      for (let x = 0; x < pixelWidth; x += 1) {
        const index = Math.min(to - 1, from + Math.floor((x / pixelWidth) * (to - from)));
        const amplitude = Math.max(1, peaks[index] * (height - 2));
        ctx.fillRect(x, center - amplitude / 2, 1, amplitude);
      }
    })();
    return () => {
      disposed = true;
    };
  }, [path, sourceDuration, inPoint, outPoint, width]);

  // 位图封顶后必须显式给 CSS 宽度，绝对定位 + 左右 2px 的组合对 canvas 会退化成
  // 用位图宽度显示，波形就只铺满片段开头那一小段。
  return (
    <canvas
      ref={ref}
      className={styles.waveform}
      style={{ width: `${Math.max(2, Math.round(width))}px`, height: 20 }}
    />
  );
}

interface RipplePreview {
  clipId: string;
  delta: number;
  originEnd: number;
}

function ClipView({
  clip,
  track,
  rippleShift,
  highlighted,
  onRipplePreview,
  onMenu,
}: {
  clip: Clip;
  track: Track;
  /** 波纹裁剪预览：后续相邻片段随动的时间偏移（秒），仅作用于预览位置 */
  rippleShift: number;
  /** 框选拖拽过程中被矩形命中的高亮反馈 */
  highlighted?: boolean;
  onRipplePreview: (info: RipplePreview | null) => void;
  onMenu: (event: React.MouseEvent, info: { canSplit: boolean; locked: boolean }) => void;
}) {
  const zoom = useAppStore((state) => state.zoom);
  const snap = useAppStore((state) => state.settings.snap);
  const snapStrength = useAppStore((state) => state.settings.snapStrength);
  const snapCustomPx = useAppStore((state) => state.settings.snapCustomPx);
  const selected = useAppStore((state) => state.selection.includes(clip.id));
  const [preview, setPreview] = useState<{ start: number; duration: number } | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const start = preview?.start ?? clip.start;
  const duration = preview?.duration ?? clipDuration(clip);
  const width = Math.max(6, duration * zoom);
  const linkColor = clip.linkId ? linkGroupColor(clip.linkId) : undefined;

  const clipClass =
    track.type === 'overlay'
      ? styles.clipOverlay
      : track.type === 'subtitle'
        ? styles.clipSubtitle
        : track.type === 'audio'
          ? styles.clipAudio
          : styles.clipVideo;

  const begin = (event: React.PointerEvent, mode: DragState['mode']) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    useAppStore.getState().selectClip(clip.id, event.shiftKey || event.ctrlKey || event.metaKey);
    if (track.locked) return;
    const originDuration = clipDuration(clip);
    dragRef.current = {
      mode,
      clipId: clip.id,
      startX: event.clientX,
      originStart: clip.start,
      originDuration,
      originEnd: clip.start + originDuration,
      ripple: event.altKey,
      pointerId: event.pointerId,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const move = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = (event.clientX - drag.startX) / zoom;
    const references = collectReferences(track, useAppStore.getState().playhead, clip.id);

    if (drag.mode === 'move') {
      let nextStart = Math.max(0, drag.originStart + delta);
      const tol = snapPixelTolerance(snapStrength, snapCustomPx) / zoom;
      if (snap) {
        nextStart = snapStart(nextStart, drag.originDuration, references, tol);
        const ref = snapReference(nextStart, drag.originDuration, references, tol);
        useAppStore.getState().setGuideTime(ref?.time ?? null, ref?.align ?? null);
      } else {
        useAppStore.getState().setGuideTime(null);
      }
      setPreview({ start: nextStart, duration: drag.originDuration });
      onRipplePreview(null);
      return;
    }

    if (drag.mode === 'trimStart') {
      let nextStart = Math.max(
        0,
        Math.min(drag.originStart + delta, drag.originStart + drag.originDuration - MIN_CLIP_DURATION),
      );
      const tol = snapPixelTolerance(snapStrength, snapCustomPx) / zoom;
      if (snap) {
        nextStart = snapStart(nextStart, 0, references, tol);
        const ref = snapReference(nextStart, 0, references, tol);
        useAppStore.getState().setGuideTime(ref?.time ?? null, 'start');
      } else {
        useAppStore.getState().setGuideTime(null);
      }
      setPreview({
        start: nextStart,
        duration: Math.max(MIN_CLIP_DURATION, drag.originStart + drag.originDuration - nextStart),
      });
      if (drag.ripple) {
        onRipplePreview({
          clipId: drag.clipId,
          delta: nextStart - drag.originStart,
          originEnd: drag.originEnd,
        });
      } else {
        onRipplePreview(null);
      }
      return;
    }

    let nextEnd = Math.max(drag.originStart + MIN_CLIP_DURATION, drag.originStart + drag.originDuration + delta);
    const tol = snapPixelTolerance(snapStrength, snapCustomPx) / zoom;
    if (snap) {
      nextEnd = snapStart(nextEnd, 0, references, tol);
      const ref = snapReference(nextEnd, 0, references, tol);
      useAppStore.getState().setGuideTime(ref?.time ?? null, 'end');
    } else {
      useAppStore.getState().setGuideTime(null);
    }
    setPreview({ start: drag.originStart, duration: Math.max(MIN_CLIP_DURATION, nextEnd - drag.originStart) });
    if (drag.ripple) {
      onRipplePreview({
        clipId: drag.clipId,
        delta: nextEnd - drag.originEnd,
        originEnd: drag.originEnd,
      });
    } else {
      onRipplePreview(null);
    }
  };

  const end = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    const draft = preview;
    setPreview(null);
    onRipplePreview(null);
    useAppStore.getState().setGuideTime(null);
    if (!draft) return;

    if (drag.mode === 'move') {
      useAppStore.getState().moveClipTo(clip.id, draft.start);
    } else if (drag.mode === 'trimStart') {
      useAppStore.getState().trimStartTo(clip.id, draft.start, drag.ripple);
    } else {
      useAppStore.getState().trimEndTo(clip.id, draft.start + draft.duration, drag.ripple);
    }
    (event.currentTarget as HTMLElement).releasePointerCapture(drag.pointerId);
  };

  return (
    <div
      data-clip-id={clip.id}
      className={[
        styles.clip,
        clipClass,
        selected ? styles.clipSelected : '',
        highlighted ? styles.clipRubberHit : '',
        clip.missing ? styles.clipMissing : '',
        track.locked ? styles.clipLocked : '',
        clip.groupId ? styles.clipGrouped : '',
        clip.linkId ? styles.clipLinked : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        left: (start + rippleShift) * zoom,
        width,
        ...(linkColor
          ? { borderColor: linkColor, boxShadow: `inset 0 1.5px 0 ${linkColor}` }
          : {}),
      }}
      onPointerDown={(event) => begin(event, 'move')}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => useAppStore.getState().openDialog('properties')}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        useAppStore.getState().selectClip(clip.id, false);
        onMenu(event, {
          canSplit: useAppStore.getState().playhead > clip.start + 0.12 && useAppStore.getState().playhead < start + duration - 0.12,
          locked: track.locked,
        });
      }}
      title={`${clip.name} · ${formatTimecode(duration)}`}
    >
      {clip.hasAudio && !clip.missing && (clip.kind === 'audio' || clip.kind === 'video') ? (
        <Waveform
          path={clip.source}
          sourceDuration={clip.sourceDuration}
          inPoint={clip.inPoint}
          outPoint={clip.outPoint}
          width={width}
        />
      ) : null}
      <span className={styles.clipLabel}>
        {clip.missing ? <Icon name="warn" size={11} /> : null}
        {clip.name}
      </span>
      <span className={styles.clipTime}>{formatTimecode(duration)}</span>
      {clip.linkId ? (
        <span
          className={styles.clipLinkBadge}
          style={linkColor ? { background: linkColor } : undefined}
          title="已建立视音频链接：选中、移动时与链接片段一起联动"
        >
          <Icon name="link" size={10} />
        </span>
      ) : null}
      <div
        className={`${styles.handle} ${styles.handleLeft}`}
        onPointerDown={(event) => begin(event, 'trimStart')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <div
        className={`${styles.handle} ${styles.handleRight}`}
        onPointerDown={(event) => begin(event, 'trimEnd')}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      />
    </div>
  );
}

interface JunctionDrag {
  side: 'left' | 'right';
  clipId: string;
  startX: number;
  originDur: number;
  pointerId: number;
}

/** 拼接点转场：竖线标记 + 左右手柄拖拽调整转场时长（松手才提交）。 */
function JunctionView({
  left,
  right,
  time,
  track,
  onMenu,
}: {
  left: Clip;
  right: Clip;
  time: number;
  track: Track;
  onMenu: (event: React.MouseEvent, clipId: string) => void;
}) {
  const zoom = useAppStore((state) => state.zoom);
  const transition = right.transition ?? null;
  const [previewDur, setPreviewDur] = useState<number | null>(null);
  const dragRef = useRef<JunctionDrag | null>(null);

  const dur = previewDur ?? transition?.duration ?? 0;
  const half = (dur / 2) * zoom;

  const begin = (event: ReactPointerEvent, side: 'left' | 'right') => {
    event.stopPropagation();
    if (event.button !== 0 || !transition || track.locked) return;
    dragRef.current = {
      side,
      clipId: right.id,
      startX: event.clientX,
      originDur: transition.duration,
      pointerId: event.pointerId,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const move = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = (event.clientX - drag.startX) / zoom;
    const raw = drag.side === 'left' ? drag.originDur - delta : drag.originDur + delta;
    setPreviewDur(clampTransitionDuration(left, right, raw));
  };

  const end = (event: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    const draft = previewDur;
    setPreviewDur(null);
    if (draft !== null) useAppStore.getState().setTransitionDuration(right.id, draft);
    (event.currentTarget as HTMLElement).releasePointerCapture(drag.pointerId);
  };

  return (
    <div
      className={`${styles.junction} ${transition ? styles.junctionActive : ''}`}
      style={{ left: time * zoom }}
      title={
        transition
          ? `转场：${transitionName(transition.kind)}（时长 ${dur.toFixed(1)}s，拖拽两侧手柄调整，右键可更换）`
          : '拼接点：右键设置转场，或从「转场」面板拖过来'
      }
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onMenu(event, right.id);
      }}
    >
      {transition && (
        <>
          <div className={styles.junctionBandLeft} style={{ left: -half, width: half }} />
          <div className={styles.junctionBandRight} style={{ left: 0, width: half }} />
          <div
            className={styles.junctionHandle}
            style={{ left: -half - 3 }}
            onPointerDown={(event) => begin(event, 'left')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          />
          <div
            className={styles.junctionHandle}
            style={{ left: half - 3 }}
            onPointerDown={(event) => begin(event, 'right')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          />
        </>
      )}
    </div>
  );
}

function Lane({ track, hits }: { track: Track; hits: Set<string> }) {
  const zoom = useAppStore((state) => state.zoom);
  const assets = useAppStore((state) => state.assets);
  const selectedTrackId = useAppStore((state) => state.selectedTrackId);
  const [dragOver, setDragOver] = useState(false);
  const [menu, setMenu] = useState<
    | {
        kind: 'junction';
        x: number;
        y: number;
        clipId: string;
      }
    | {
        kind: 'clip';
        x: number;
        y: number;
        clipId: string;
        clipName: string;
        canSplit: boolean;
        locked: boolean;
      }
    | null
  >(null);
  const [durationDraft, setDurationDraft] = useState<string | null>(null);
  const [ripplePreview, setRipplePreview] = useState<RipplePreview | null>(null);

  const junctions = track.type === 'video' || track.type === 'overlay' ? trackJunctions(track) : [];
  const menuClip =
    menu && menu.kind === 'junction' ? track.clips.find((clip) => clip.id === menu.clipId) : undefined;
  const menuTransition = menuClip?.transition;

  // 切换拼接点或时长被外部改动时，把输入框草稿同步成当前值
  useEffect(() => {
    if (menuTransition) setDurationDraft(menuTransition.duration.toFixed(1));
  }, [menu?.clipId, menuTransition?.duration]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    const closeOnContextMenu = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('contextmenu', closeOnContextMenu, true);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('contextmenu', closeOnContextMenu, true);
      window.removeEventListener('keydown', escape);
    };
  }, [menu]);

  /** 失焦或回车时提交自由时长；非法输入回退到当前值，不写入工程 */
  const commitDurationDraft = () => {
    if (!menu || menu.kind !== 'junction' || !menuTransition) return;
    const parsed = Number(durationDraft);
    if (durationDraft === null || durationDraft.trim() === '' || !Number.isFinite(parsed)) {
      setDurationDraft(menuTransition.duration.toFixed(1));
      return;
    }
    useAppStore.getState().setTransitionDuration(menu.clipId, parsed);
  };

  return (
    <div
      className={`${styles.lane} ${track.type === 'audio' ? styles.laneAudio : ''} ${
        selectedTrackId === track.id ? styles.laneSelected : ''
      } ${!track.enabled ? styles.laneDisabled : ''} ${dragOver ? styles.laneDragOver : ''}`}
      data-track-id={track.id}
      data-track-type={track.type}
      style={track.height ? ({ '--lane-h': `${track.height}px` } as React.CSSProperties) : undefined}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('application/x-okvideo-asset')) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragOver(false);
        const assetId = event.dataTransfer.getData('application/x-okvideo-asset');
        const asset = assets.find((item) => item.id === assetId);
        if (!asset) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const time = Math.max(0, (event.clientX - rect.left) / zoom);
        const snapped = useAppStore.getState().settings.snap
          ? snapStart(time, 0, trackReferences(track), snapPixelTolerance(useAppStore.getState().settings.snapStrength, useAppStore.getState().settings.snapCustomPx) / zoom)
          : time;
        useAppStore.getState().insertAssetClip(track.id, asset, snapped);
      }}
      onPointerDown={(event) => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const time = Math.max(0, (event.clientX - rect.left) / zoom);
        useAppStore.getState().setPlaying(false);
        useAppStore.getState().setPlayhead(time);
        useAppStore.getState().selectTrack(track.id);
        // 按住修饰键做并入式框选时，保留现有选择，不在这里清空
        if (!(event.shiftKey || event.ctrlKey || event.metaKey)) {
          useAppStore.getState().clearSelection();
        }
      }}
    >
      {[...track.clips]
        .sort((a, b) => a.start - b.start)
        .map((clip) => {
          const rippleShift =
            ripplePreview &&
            clip.id !== ripplePreview.clipId &&
            clip.start >= ripplePreview.originEnd - 1e-6
              ? ripplePreview.delta
              : 0;
          return (
            <ClipView
              key={clip.id}
              clip={clip}
              track={track}
              rippleShift={rippleShift}
              highlighted={hits.has(clip.id)}
              onRipplePreview={setRipplePreview}
              onMenu={(event, info) =>
                setMenu({
                  kind: 'clip',
                  ...clampMenuPosition(event.clientX, event.clientY, 236, 300),
                  clipId: clip.id,
                  clipName: clip.name,
                  canSplit: info.canSplit,
                  locked: info.locked,
                })
              }
            />
          );
        })}

      {junctions.map((junction) => (
        <JunctionView
          key={`${junction.left.id}-${junction.right.id}`}
          left={junction.left}
          right={junction.right}
          time={junction.time}
          track={track}
          onMenu={(event, clipId) => {
            event.preventDefault();
            event.stopPropagation();
            setMenu({
              kind: 'junction',
              ...clampMenuPosition(event.clientX, event.clientY, 250, 340),
              clipId,
            });
          }}
        />
      ))}

      {menu && menu.kind === 'junction' ? (
        <div
          className={styles.junctionMenu}
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className={styles.junctionMenuTitle}>拼接点转场</div>
          {TRANSITION_OPTIONS.map(({ kind, name }) => (
            <button
              key={kind}
              type="button"
              className={styles.junctionMenuItem}
              title={transitionName(kind)}
              onClick={() => {
                useAppStore.getState().setTransition(menu.clipId, kind);
                setMenu(null);
              }}
            >
              {name}
            </button>
          ))}
          {menuTransition ? (
            <>
              <div className={styles.menuDivider} />
              <div className={styles.junctionMenuTitle}>
                转场时长（当前 {menuTransition.duration.toFixed(1)}s）
              </div>
              <div className={styles.junctionMenuDurations}>
                {[0.3, 0.5, 0.8, 1.2].map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`${styles.junctionMenuDuration} ${
                      Math.abs(menuTransition.duration - value) < 0.01
                        ? styles.junctionMenuDurationActive
                        : ''
                    }`}
                    onClick={() => {
                      useAppStore.getState().setTransitionDuration(menu.clipId, value);
                      setDurationDraft(value.toFixed(1));
                    }}
                  >
                    {value}s
                  </button>
                ))}
              </div>
              <div className={styles.junctionMenuCustomDuration}>
                <input
                  type="number"
                  className={styles.junctionMenuDurationInput}
                  min={0.1}
                  max={3}
                  step={0.1}
                  value={durationDraft ?? ''}
                  onChange={(event) => setDurationDraft(event.target.value)}
                  onBlur={commitDurationDraft}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }}
                />
                <span className={styles.junctionMenuDurationUnit}>秒</span>
              </div>
            </>
          ) : null}
          <button
            type="button"
            className={`${styles.junctionMenuItem} ${styles.junctionMenuRemove}`}
            onClick={() => {
              useAppStore.getState().setTransition(menu.clipId, null);
              setMenu(null);
            }}
          >
            移除转场
          </button>
        </div>
      ) : null}

      {menu && menu.kind === 'clip' ? (
        <div
          className={styles.junctionMenu}
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className={styles.junctionMenuTitle} title={menu.clipName}>
            片段：{menu.clipName}
          </div>
          <button
            type="button"
            className={styles.junctionMenuItem}
            onClick={() => {
              useAppStore.getState().copySelected();
              setMenu(null);
            }}
          >
            复制片段
          </button>
          <button
            type="button"
            className={styles.junctionMenuItem}
            disabled={menu.locked}
            onClick={() => {
              useAppStore.getState().duplicateSelected();
              setMenu(null);
            }}
          >
            再制片段
          </button>
          <button
            type="button"
            className={styles.junctionMenuItem}
            disabled={menu.locked || !menu.canSplit}
            title={menu.canSplit ? '在播放头处切成两段' : '把播放头移到片段中间再分割'}
            onClick={() => {
              useAppStore.getState().splitSelected();
              setMenu(null);
            }}
          >
            在播放头处分割
          </button>
          {(() => {
            const target = track.clips.find((item) => item.id === menu.clipId);
            if (!target) return null;
            const ordered = [...track.clips].sort((a, b) => a.start - b.start);
            const idx = ordered.findIndex((c) => c.id === target.id);
            const prev = idx > 0 ? ordered[idx - 1] : undefined;
            const next = idx >= 0 && idx < ordered.length - 1 ? ordered[idx + 1] : undefined;
            const selfDur = clipDuration(target);
            // 对齐到前一个：开头贴上前一个素材结尾；前面没有素材时对齐到 0 点
            const alignPrev = prev ? prev.start + clipDuration(prev) : 0;
            // 对齐到后一个：结尾贴上下一个素材开头
            const alignNext = next ? next.start - selfDur : null;
            return (
              <>
                <button
                  type="button"
                  className={styles.junctionMenuItem}
                  disabled={menu.locked}
                  title={prev ? '开头对齐到上一个素材的结尾' : '前面没有其他素材，对齐到 0 点'}
                  onClick={() => {
                    useAppStore.getState().moveClipTo(target.id, alignPrev);
                    setMenu(null);
                  }}
                >
                  对齐到前一个
                </button>
                <button
                  type="button"
                  className={styles.junctionMenuItem}
                  disabled={menu.locked || next == null || alignNext == null}
                  title="结尾对齐到下一个素材的开头"
                  onClick={() => {
                    if (alignNext != null) useAppStore.getState().moveClipTo(target.id, alignNext);
                    setMenu(null);
                  }}
                >
                  对齐到后一个
                </button>
              </>
            );
          })()}
          {(() => {
            const target = track.clips.find((item) => item.id === menu.clipId);
            if (!target || target.kind === 'text' || target.kind === 'color') return null;
            return (
              <button
                type="button"
                className={styles.junctionMenuItem}
                disabled={menu.locked}
                onClick={() => {
                  void replaceSelectedClip();
                  setMenu(null);
                }}
              >
                替换素材…
              </button>
            );
          })()}
          {(() => {
            const target = track.clips.find((item) => item.id === menu.clipId);
            if (!target?.missing) return null;
            return (
              <button
                type="button"
                className={styles.junctionMenuItem}
                title="该片段素材已丢失，打开重新链接对话框选择新文件"
                onClick={() => {
                  useAppStore.getState().openDialog('relink');
                  setMenu(null);
                }}
              >
                重新链接素材…
              </button>
            );
          })()}
          {(() => {
            const target = track.clips.find((item) => item.id === menu.clipId);
            if (!target || target.kind !== 'video' || target.reverse) return null;
            return (
              <button
                type="button"
                className={styles.junctionMenuItem}
                disabled={menu.locked}
                title="把整段视频固定为当前这一帧的静帧"
                onClick={() => {
                  void freezeSelectedFrame();
                  setMenu(null);
                }}
              >
                定格当前帧
              </button>
            );
          })()}
          {(() => {
            const target = track.clips.find((item) => item.id === menu.clipId);
            if (!target || target.kind !== 'video' || target.reverse) return null;
            return (
              <button
                type="button"
                className={styles.junctionMenuItem}
                disabled={menu.locked}
                title="在播放头处切开，插入一段静帧并把原片向后撑开"
                onClick={() => {
                  void insertStillFrame();
                  setMenu(null);
                }}
              >
                插入静帧（撑开原片）
              </button>
            );
          })()}
          {(() => {
            const target = track.clips.find((item) => item.id === menu.clipId);
            if (!target || !target.linkId) return null;
            return (
              <button
                type="button"
                className={styles.junctionMenuItem}
                disabled={menu.locked}
                title="把该片段所属的视音频链接全部拆开"
                onClick={() => {
                  useAppStore.getState().unlinkSelection();
                  setMenu(null);
                }}
              >
                解除链接
              </button>
            );
          })()}
          {(() => {
            const target = track.clips.find((item) => item.id === menu.clipId);
            if (!target || track.type !== 'overlay' || (target.kind !== 'video' && target.kind !== 'image')) {
              return null;
            }
            const act = (dir: 'up' | 'down' | 'top' | 'bottom') => {
              useAppStore.getState().reorderClip(target.id, dir);
              setMenu(null);
            };
            return (
              <>
                <button type="button" className={styles.junctionMenuItem} disabled={menu.locked} onClick={() => act('up')}>上移一层</button>
                <button type="button" className={styles.junctionMenuItem} disabled={menu.locked} onClick={() => act('down')}>下移一层</button>
                <button type="button" className={styles.junctionMenuItem} disabled={menu.locked} onClick={() => act('top')}>置顶</button>
                <button type="button" className={styles.junctionMenuItem} disabled={menu.locked} onClick={() => act('bottom')}>置底</button>
              </>
            );
          })()}
          <button
            type="button"
            className={styles.junctionMenuItem}
            onClick={() => {
              useAppStore.getState().openDialog('properties');
              setMenu(null);
            }}
          >
            属性
          </button>
          <div className={styles.menuDivider} />
          <button
            type="button"
            className={styles.junctionMenuItem}
            disabled={menu.locked}
            title="删除片段，并把同轨后续片段左移补齐空隙"
            onClick={() => {
              useAppStore.getState().rippleDeleteSelected();
              setMenu(null);
            }}
          >
            波纹删除
          </button>
          <button
            type="button"
            className={`${styles.junctionMenuItem} ${styles.junctionMenuRemove}`}
            disabled={menu.locked}
            onClick={() => {
              useAppStore.getState().deleteSelected();
              setMenu(null);
            }}
          >
            删除片段
          </button>
          {menu.locked ? <div className={styles.menuHint}>轨道已锁定</div> : null}
        </div>
      ) : null}
    </div>
  );
}

function TrackHeader({ track, index, total }: { track: Track; index: number; total: number }) {
  const selected = useAppStore((state) => state.selectedTrackId === track.id);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    const closeOnContextMenu = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('contextmenu', closeOnContextMenu, true);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('contextmenu', closeOnContextMenu, true);
      window.removeEventListener('keydown', escape);
    };
  }, [menu]);

  const run = (action: () => void) => {
    action();
    setMenu(null);
  };

  return (
    <div
      className={`${styles.header} ${selected ? styles.headerActive : ''}`}
      style={track.height ? { height: `${track.height}px` } : undefined}
      onClick={() => useAppStore.getState().selectTrack(track.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        useAppStore.getState().selectTrack(track.id);
        setMenu(clampMenuPosition(event.clientX, event.clientY, 210, 340));
      }}
    >
      <span className={styles.headerIcon}>
        <Icon name={TRACK_ICON[track.type]} size={14} />
      </span>
      <span className={styles.headerName} title={track.name}>
        {index + 1}. {track.name || TRACK_TYPE_LABEL[track.type]}
      </span>
      <div className={styles.headerActions}>
        <button
          type="button"
          className={styles.headerButton}
          title={track.type === 'audio' ? '静音轨道' : '显示 / 隐藏轨道'}
          onClick={(event) => {
            event.stopPropagation();
            useAppStore.getState().toggleTrackEnabled(track.id);
          }}
        >
          <Icon name={track.enabled ? 'eye' : 'eyeOff'} size={13} />
        </button>
        <button
          type="button"
          className={styles.headerButton}
          title="锁定轨道"
          onClick={(event) => {
            event.stopPropagation();
            useAppStore.getState().toggleTrackLocked(track.id);
          }}
        >
          <Icon name={track.locked ? 'lock' : 'unlock'} size={13} />
        </button>
        <button
          type="button"
          className={styles.headerButton}
          title="删除轨道"
          onClick={(event) => {
            event.stopPropagation();
            const totalTracks = useAppStore.getState().project.tracks.length;
            if (totalTracks <= 1) {
              useAppStore.getState().setNotice('至少保留一条轨道');
              return;
            }
            useAppStore.getState().deleteTrack(track.id);
          }}
        >
          <Icon name="trash" size={13} />
        </button>
      </div>

      {menu
        ? createPortal(
            <div
              className={styles.junctionMenu}
              style={{ left: menu.x, top: menu.y }}
              onPointerDown={(event) => event.stopPropagation()}
              onContextMenu={(event) => event.preventDefault()}
            >
          <div className={styles.junctionMenuTitle} title={track.name}>
            轨道：{track.name || TRACK_TYPE_LABEL[track.type]}
          </div>
          <button
            type="button"
            className={styles.junctionMenuItem}
            disabled={index === 0}
            onClick={() => run(() => useAppStore.getState().moveTrack(track.id, -1))}
          >
            上移轨道
          </button>
          <button
            type="button"
            className={styles.junctionMenuItem}
            disabled={index >= total - 1}
            onClick={() => run(() => useAppStore.getState().moveTrack(track.id, 1))}
          >
            下移轨道
          </button>
          <button
            type="button"
            className={styles.junctionMenuItem}
            onClick={() => run(() => useAppStore.getState().duplicateTrack(track.id))}
          >
            复制轨道
          </button>
          <div className={styles.menuDivider} />
          <div className={styles.junctionMenuTitle}>轨道高度</div>
          {[
            [44, '紧凑 44px'],
            [52, '标准 52px'],
            [80, '加高 80px'],
            [112, '最高 112px'],
          ].map(([height, label]) => (
            <button
              key={height}
              type="button"
              className={`${styles.junctionMenuItem} ${
                (track.height ?? 52) === height ? styles.junctionMenuItemActive : ''
              }`}
              onClick={() => run(() => useAppStore.getState().setTrackHeight(track.id, height as number))}
            >
              {label}
            </button>
          ))}
          <div className={styles.menuDivider} />
          <button
            type="button"
            className={`${styles.junctionMenuItem} ${styles.junctionMenuRemove}`}
            disabled={total <= 1}
            onClick={() =>
              run(() => {
                if (total <= 1) return;
                useAppStore.getState().deleteTrack(track.id);
              })
            }
          >
            删除轨道
          </button>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

/** 播放头竖线与跟随滚动：独立订阅 playhead，避免整条时间线随播放重渲染 */
function PlayheadLine({
  zoom,
  canvasRef,
}: {
  zoom: number;
  canvasRef: React.RefObject<HTMLDivElement>;
}) {
  const playhead = useAppStore((state) => state.playhead);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const target = playhead * zoom;
    const viewport = canvas.parentElement;
    if (!viewport) return;
    if (target < viewport.scrollLeft || target > viewport.scrollLeft + viewport.clientWidth - 60) {
      viewport.scrollLeft = Math.max(0, target - viewport.clientWidth * 0.5);
    }
  }, [playhead, zoom, canvasRef]);
  return (
    <div className={styles.playhead} style={{ left: playhead * zoom }}>
      <div className={styles.playheadHead} />
    </div>
  );
}

/** 头部时间码：独立订阅 playhead，避免工具条随播放重渲染 */
function TimecodeBadge({ fps }: { fps: number }) {
  const playhead = useAppStore((state) => state.playhead);
  return <span className={styles.timecode}>{formatTimecode(playhead, fps)}</span>;
}

export function TimelinePanel() {
  const project = useAppStore((state) => state.project);
  const zoom = useAppStore((state) => state.zoom);
  const snap = useAppStore((state) => state.settings.snap);
  const guideTime = useAppStore((state) => state.guideTime);
  const guideAlign = useAppStore((state) => state.guideAlign);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewLeft, setViewLeft] = useState(0);
  const [showAdd, setShowAdd] = useState(false);
  const [viewWidth, setViewWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  // 标记点拖拽：记录起点与原始时间，超阈值才视为移动，避免点击跳转被误触发
  const markerDrag = useRef<{ id: string; startX: number; originTime: number; moved: boolean } | null>(
    null,
  );
  const [previewMarker, setPreviewMarker] = useState<{ id: string; time: number } | null>(null);

  const onMarkerDown = (event: ReactPointerEvent<HTMLButtonElement>, marker: Marker) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    markerDrag.current = { id: marker.id, startX: event.clientX, originTime: marker.time, moved: false };
  };

  const onMarkerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = markerDrag.current;
    if (!drag) return;
    const delta = (event.clientX - drag.startX) / zoom;
    if (Math.abs(delta) > 4 / zoom) drag.moved = true;
    if (drag.moved) {
      setPreviewMarker({ id: drag.id, time: Math.max(0, drag.originTime + delta) });
    }
  };

  const onMarkerUp = () => {
    const drag = markerDrag.current;
    if (drag?.moved && previewMarker) {
      useAppStore.getState().updateMarker(drag.id, { time: previewMarker.time });
    }
    setPreviewMarker(null);
  };
  // 框选：在轨道空白处拖出矩形，选中框内跨轨片段；Shift / Ctrl / Meta 并入现有选择
  const [rubber, setRubber] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    additive: boolean;
  } | null>(null);
  const rubberRef = useRef<typeof rubber>(null);
  const [rubberHits, setRubberHits] = useState<Set<string>>(new Set());
  const setRubberState = (value: typeof rubber) => {
    rubberRef.current = value;
    setRubber(value);
  };

  /** 收集与给定屏幕矩形相交的片段 id（DOM 命中，框选松手与实时高亮共用） */
  const collectRubberIds = (box: Box): string[] => {
    const ids: string[] = [];
    canvasRef.current?.querySelectorAll<HTMLElement>('[data-clip-id]').forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (boxesOverlap(box, { x0: rect.left, y0: rect.top, x1: rect.right, y1: rect.bottom })) {
        const clipId = el.dataset.clipId;
        if (clipId) ids.push(clipId);
      }
    });
    return ids;
  };

  const onRubberDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-clip-id], [data-marker], [data-ruler], button, input, a')) return;
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    setRubberState({ x0: event.clientX, y0: event.clientY, x1: event.clientX, y1: event.clientY, additive });
    setRubberHits(new Set());
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onRubberMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = rubberRef.current;
    if (!current) return;
    let x1 = event.clientX;
    const settings = useAppStore.getState().settings;
    if (settings.snap) {
      const edges: number[] = [];
      canvasRef.current?.querySelectorAll<HTMLElement>('[data-clip-id]').forEach((el) => {
        const rect = el.getBoundingClientRect();
        edges.push(rect.left, rect.right);
      });
      const tol = snapPixelTolerance(settings.snapStrength, settings.snapCustomPx);
      x1 = snapToEdges(event.clientX, edges, tol).value;
    }
    const next = { ...current, x1, y1: event.clientY };
    setRubberState(next);
    const box: Box = { x0: next.x0, y0: next.y0, x1: next.x1, y1: next.y1 };
    setRubberHits(new Set(collectRubberIds(box)));
  };

  const onRubberUp = () => {
    const current = rubberRef.current;
    setRubberState(null);
    setRubberHits(new Set());
    if (!current) return;
    const dx = Math.abs(current.x1 - current.x0);
    const dy = Math.abs(current.y1 - current.y0);
    if (dx < 4 && dy < 4) return; // 位移过小视为点击，交给背景点击逻辑
    const box: Box = { x0: current.x0, y0: current.y0, x1: current.x1, y1: current.y1 };
    const ids = collectRubberIds(box);
    useAppStore.getState().selectMany(ids, current.additive);
  };

  const duration = projectDuration(project);
  const step = pickStep(zoom);
  const width = Math.max(viewWidth || 900, duration * zoom + 24);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const measure = () => setViewWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // 刻度只画可视范围内的：3 小时素材按秒铺刻度是一万多个节点，
  // 既拖慢滚动，也会让系统无障碍树膨胀到几十万个元素（打开文件对话框时正是它在吃内存）。
  const ticks = useMemo(() => {
    const result: number[] = [];
    const totalIndex = Math.ceil(width / zoom / step);
    const first = Math.max(0, Math.floor(viewLeft / zoom / step) - 1);
    const visible = Math.ceil((viewWidth || 900) / zoom / step) + 3;
    const last = Math.min(totalIndex, first + visible);
    for (let index = first; index <= last; index += 1) result.push(index * step);
    return result;
  }, [width, zoom, step, viewLeft, viewWidth]);

  const scrub = (event: React.PointerEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const time = Math.max(0, (event.clientX - rect.left) / zoom);
    useAppStore.getState().setPlaying(false);
    useAppStore.getState().setPlayhead(time);
  };

  return (
    <section className={styles.panel}>
      <div className={styles.panelHead}>
        <div className={styles.panelTitle}>时间线</div>
        <div className={styles.panelMeta}>
          <TimecodeBadge fps={project.fps} />
          <span className={styles.panelDuration}>时长 {formatTimecode(duration, project.fps)}</span>
        </div>
        <div className={styles.panelTools}>
          <button
            type="button"
            className={`${styles.toggle} ${snap ? styles.toggleOn : ''}`}
            onClick={() => useAppStore.getState().setSetting('snap', !snap)}
            title="片段吸附"
          >
            <Icon name="snap" size={13} /> 吸附
          </button>
          <button
            type="button"
            className={styles.tool}
            onClick={() => useAppStore.getState().addMarker()}
            title="在播放头添加标记"
          >
            <Icon name="flag" size={14} />
          </button>
          <button
            type="button"
            className={styles.tool}
            onClick={() => {
              const viewport = scrollRef.current?.clientWidth ?? viewWidth;
              useAppStore.getState().fitTimeline(viewport);
              if (scrollRef.current) scrollRef.current.scrollLeft = 0;
            }}
            title="自适配：让全部内容正好铺满视口"
          >
            <Icon name="fit" size={14} />
          </button>
          <button type="button" className={styles.tool} onClick={() => useAppStore.getState().zoomOut()} title="缩小">
            <Icon name="zoomOut" size={14} />
          </button>
          <span className={styles.zoomLabel}>{Math.round(zoom)} px/s</span>
          <button type="button" className={styles.tool} onClick={() => useAppStore.getState().zoomIn()} title="放大">
            <Icon name="zoomIn" size={14} />
          </button>
        </div>
      </div>

      <div className={styles.body}>
        <div className={styles.headerCol}>
          <div className={styles.rulerSpacer} />
          <div className={styles.headerScroll}>
            <div style={{ transform: `translateY(${-scrollTop}px)` }}>
              {project.tracks.map((track, index) => (
                <TrackHeader key={track.id} track={track} index={index} total={project.tracks.length} />
              ))}
            </div>
          </div>
          <div className={styles.addTrackWrap}>
            <button type="button" className={styles.addTrack} onClick={() => setShowAdd((value) => !value)}>
              <Icon name="plus" size={12} /> 添加轨道
            </button>
            {showAdd ? (
              <div className={styles.addMenu}>
                {(['video', 'overlay', 'subtitle', 'audio'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    className={styles.addMenuItem}
                    onClick={() => {
                      setShowAdd(false);
                      useAppStore.getState().addTrack(type);
                    }}
                  >
                    <Icon name={TRACK_ICON[type]} size={12} /> {TRACK_TYPE_LABEL[type]}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <div
          className={styles.scroll}
          ref={scrollRef}
          data-timeline-scroll
          onScroll={(event) => {
            setScrollTop(event.currentTarget.scrollTop);
            setViewLeft(event.currentTarget.scrollLeft);
          }}
        >
          <div
            className={styles.canvas}
            ref={canvasRef}
            style={{ width }}
            onPointerDown={onRubberDown}
            onPointerMove={onRubberMove}
            onPointerUp={onRubberUp}
            onPointerCancel={onRubberUp}
          >
            <div
              data-ruler
              className={styles.ruler}
              onPointerDown={(event) => {
                scrub(event);
                (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                if (event.buttons === 1) scrub(event);
              }}
            >
              {ticks.map((tick) => (
                <div key={tick} className={styles.tick} style={{ left: tick * zoom }}>
                  <span className={styles.tickLabel}>{formatTimecode(tick, project.fps).slice(3)}</span>
                </div>
              ))}
              {(project.markers ?? []).map((marker) => (
                <button
                  key={marker.id}
                  type="button"
                  className={styles.marker}
                  style={{
                    left: (previewMarker?.id === marker.id ? previewMarker.time : marker.time) * zoom,
                    color: marker.color,
                  }}
                  title={`${marker.label} · ${formatTimecode(marker.time, project.fps)}（拖拽移动，双击改名，右键删除）`}
                  onPointerDown={(event) => onMarkerDown(event, marker)}
                  onPointerMove={onMarkerMove}
                  onPointerUp={onMarkerUp}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (markerDrag.current?.moved) return;
                    useAppStore.getState().setPlayhead(marker.time);
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    const next = window.prompt('标记名称', marker.label);
                    if (next) useAppStore.getState().updateMarker(marker.id, { label: next });
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    useAppStore.getState().removeMarker(marker.id);
                  }}
                >
                  <Icon name="flag" size={12} />
                </button>
              ))}
            </div>

            {project.tracks.map((track) => (
              <Lane key={track.id} track={track} hits={rubberHits} />
            ))}

            <PlayheadLine zoom={zoom} canvasRef={canvasRef} />

            {guideTime != null ? (
              <div
                className={`${styles.guideLine} ${guideAlign === 'end' ? styles.guideLineEnd : styles.guideLineStart}`}
                style={{ left: guideTime * zoom }}
              >
                <span className={styles.guideTag}>{guideAlign === 'end' ? '末尾对齐' : '起点对齐'}</span>
              </div>
            ) : null}

            {rubber ? (
              <div
                className={styles.rubberBox}
                style={{
                  left: Math.min(rubber.x0, rubber.x1),
                  top: Math.min(rubber.y0, rubber.y1),
                  width: Math.abs(rubber.x1 - rubber.x0),
                  height: Math.abs(rubber.y1 - rubber.y0),
                }}
              />
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
