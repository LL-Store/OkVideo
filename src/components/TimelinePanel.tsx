/**
 * 时间线面板：标尺、轨道头、片段块与全部拖拽交互。
 *
 * 交互原则：拖拽过程中只更新本地预览偏移，松手时才调用 store 的编辑动作，
 * 这样一次拖动只产生一条撤销记录，拖动过程也不会因为每帧克隆工程而卡顿。
 */

import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Clip, Track } from '@/types';
import { useAppStore, collectReferences } from '@/store';
import { TRACK_TYPE_LABEL } from '@/constants';
import { clipDuration, projectDuration, snapStart, trackJunctions, trackReferences } from '@/timeline/ops';
import { TRANSITION_OPTIONS, transitionName } from '@/timeline/transitions';
import { formatTimecode } from '@/utils/time';
import { Icon } from './Icons';
import { loadWaveform } from '@/media/waveform';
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

/** 右键菜单不超出视口：低轨道右键时向上翻，保证整张菜单可见 */
function clampMenuPosition(x: number, y: number, width: number, height: number) {
  return {
    x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
  };
}

interface DragState {
  mode: 'move' | 'trimStart' | 'trimEnd';
  clipId: string;
  startX: number;
  originStart: number;
  originDuration: number;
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
      const peaks = await loadWaveform(path);
      if (disposed || !peaks || !ref.current) return;
      const canvas = ref.current;
      const pixelWidth = Math.max(2, Math.round(width));
      const height = 20;
      const dpr = window.devicePixelRatio || 1;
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

  return <canvas ref={ref} className={styles.waveform} style={{ width: '100%', height: 20 }} />;
}

function ClipView({
  clip,
  track,
  onMenu,
}: {
  clip: Clip;
  track: Track;
  onMenu: (event: React.MouseEvent, info: { canSplit: boolean; locked: boolean }) => void;
}) {
  const zoom = useAppStore((state) => state.zoom);
  const playhead = useAppStore((state) => state.playhead);
  const snap = useAppStore((state) => state.settings.snap);
  const selected = useAppStore((state) => state.selection.includes(clip.id));
  const [preview, setPreview] = useState<{ start: number; duration: number } | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const start = preview?.start ?? clip.start;
  const duration = preview?.duration ?? clipDuration(clip);
  const width = Math.max(6, duration * zoom);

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
    dragRef.current = {
      mode,
      clipId: clip.id,
      startX: event.clientX,
      originStart: clip.start,
      originDuration: clipDuration(clip),
      pointerId: event.pointerId,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const move = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = (event.clientX - drag.startX) / zoom;
    const references = collectReferences(track, playhead, clip.id);

    if (drag.mode === 'move') {
      let nextStart = Math.max(0, drag.originStart + delta);
      if (snap) nextStart = snapStart(nextStart, drag.originDuration, references, 8 / zoom);
      setPreview({ start: nextStart, duration: drag.originDuration });
      return;
    }

    if (drag.mode === 'trimStart') {
      let nextStart = Math.max(
        0,
        Math.min(drag.originStart + delta, drag.originStart + drag.originDuration - 0.1),
      );
      if (snap) nextStart = snapStart(nextStart, 0, references, 8 / zoom);
      setPreview({
        start: nextStart,
        duration: Math.max(0.1, drag.originStart + drag.originDuration - nextStart),
      });
      return;
    }

    let nextEnd = Math.max(drag.originStart + 0.1, drag.originStart + drag.originDuration + delta);
    if (snap) nextEnd = snapStart(nextEnd, 0, references, 8 / zoom);
    setPreview({ start: drag.originStart, duration: Math.max(0.1, nextEnd - drag.originStart) });
  };

  const end = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    const draft = preview;
    setPreview(null);
    if (!draft) return;

    if (drag.mode === 'move') {
      useAppStore.getState().moveClipTo(clip.id, draft.start);
    } else if (drag.mode === 'trimStart') {
      useAppStore.getState().trimStartTo(clip.id, draft.start);
    } else {
      useAppStore.getState().trimEndTo(clip.id, draft.start + draft.duration);
    }
    (event.currentTarget as HTMLElement).releasePointerCapture(drag.pointerId);
  };

  return (
    <div
      className={[
        styles.clip,
        clipClass,
        selected ? styles.clipSelected : '',
        clip.missing ? styles.clipMissing : '',
        track.locked ? styles.clipLocked : '',
        clip.groupId ? styles.clipGrouped : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ left: start * zoom, width }}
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
          canSplit: playhead > clip.start + 0.12 && playhead < start + duration - 0.12,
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

function Lane({ track }: { track: Track }) {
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

  const junctions = track.type === 'video' || track.type === 'overlay' ? trackJunctions(track) : [];
  const menuClip =
    menu && menu.kind === 'junction' ? track.clips.find((clip) => clip.id === menu.clipId) : undefined;
  const menuTransition = menuClip?.transition;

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
          ? snapStart(time, 0, trackReferences(track), 8 / zoom)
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
        useAppStore.getState().clearSelection();
      }}
    >
      {[...track.clips]
        .sort((a, b) => a.start - b.start)
        .map((clip) => (
          <ClipView
            key={clip.id}
            clip={clip}
            track={track}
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
        ))}

      {junctions.map((junction) => (
        <div
          key={`${junction.left.id}-${junction.right.id}`}
          className={`${styles.junction} ${junction.right.transition ? styles.junctionActive : ''}`}
          style={{ left: junction.time * zoom }}
          title={
            junction.right.transition
              ? `转场：${transitionName(junction.right.transition.kind)}（右键可更换）`
              : '拼接点：右键设置转场，或从「转场」面板拖过来'
          }
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setMenu({
              kind: 'junction',
              ...clampMenuPosition(event.clientX, event.clientY, 250, 430),
              clipId: junction.right.id,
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
                    }}
                  >
                    {value}s
                  </button>
                ))}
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
        setMenu(clampMenuPosition(event.clientX, event.clientY, 210, 360));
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

export function TimelinePanel() {
  const project = useAppStore((state) => state.project);
  const zoom = useAppStore((state) => state.zoom);
  const playhead = useAppStore((state) => state.playhead);
  const snap = useAppStore((state) => state.settings.snap);
  const [scrollTop, setScrollTop] = useState(0);
  const [showAdd, setShowAdd] = useState(false);
  const [viewWidth, setViewWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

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

  const ticks = useMemo(() => {
    const result: number[] = [];
    const total = Math.ceil(width / zoom / step);
    for (let index = 0; index <= total; index += 1) result.push(index * step);
    return result;
  }, [width, zoom, step]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const target = playhead * zoom;
    const viewport = canvas.parentElement;
    if (!viewport) return;
    if (target < viewport.scrollLeft || target > viewport.scrollLeft + viewport.clientWidth - 60) {
      viewport.scrollLeft = Math.max(0, target - viewport.clientWidth * 0.5);
    }
  }, [playhead, zoom]);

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
          <span className={styles.timecode}>{formatTimecode(playhead, project.fps)}</span>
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
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        >
          <div className={styles.canvas} ref={canvasRef} style={{ width }}>
            <div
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
                  style={{ left: marker.time * zoom, color: marker.color }}
                  title={`${marker.label} · ${formatTimecode(marker.time, project.fps)}（双击改名，右键删除）`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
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
              <Lane key={track.id} track={track} />
            ))}

            <div className={styles.playhead} style={{ left: playhead * zoom }}>
              <div className={styles.playheadHead} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
