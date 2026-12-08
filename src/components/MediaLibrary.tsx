/** 右侧素材库：媒体文件 + 内置纯色背景，拖到时间线即可使用。 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { MediaAsset, TransitionKind } from '@/types';
import { useAppStore } from '@/store';
import { createColorAsset } from '@/io/okvideo';
import { importBrowserMedia, importMediaDialog } from '@/io/actions';
import { isNative } from '@/io/native';
import { splitAudioFromAsset } from '@/media/splitAudio';
import { snapStart, trackJunctions, trackReferences } from '@/timeline/ops';
import { TRANSITION_OPTIONS } from '@/timeline/transitions';
import { formatDuration } from '@/utils/time';
import { Icon } from './Icons';
import styles from './MediaLibrary.module.css';

const BACKGROUNDS = [
  { color: '#000000', name: '黑色' },
  { color: '#ffffff', name: '白色' },
  { color: '#1f1f1f', name: '深灰' },
  { color: '#2d8ceb', name: '科技蓝' },
  { color: '#e05c4b', name: '暖红' },
  { color: '#3fa86a', name: '草绿' },
  { color: '#ffb347', name: '琥珀' },
  { color: '#6c56a8', name: '紫罗兰' },
  { color: '#2c8677', name: '青碧' },
  { color: '#7a4b2a', name: '咖啡' },
];

const KIND_ICON: Record<MediaAsset['kind'], 'film' | 'music' | 'image' | 'layers'> = {
  video: 'film',
  audio: 'music',
  image: 'image',
  color: 'layers',
};

type DragPayload =
  | { type: 'asset'; asset: MediaAsset }
  | { type: 'transition'; kind: TransitionKind; name: string };

/** 转场卡片的示意底图：直接内联，避免 CSS Modules 类名映射带来的差异 */
const TRANSITION_PREVIEW: Record<TransitionKind, string> = {
  dissolve:
    'linear-gradient(135deg, #4b7bd8 0%, #2c4f95 46%, #7b4bd8 54%, #4b2c95 100%)',
  black:
    'linear-gradient(90deg, #3d6fae 0%, #141414 40%, #141414 60%, #a2603c 100%)',
  white:
    'linear-gradient(90deg, #2f5c9c 0%, #f4f4f4 28%, #ffffff 50%, #f4f4f4 72%, #8a4b2f 100%)',
  slideLeft:
    'linear-gradient(90deg, #18233c 0%, #18233c 34%, #4b7bd8 34%, #7b4bd8 100%)',
  slideRight:
    'linear-gradient(90deg, #7b4bd8 0%, #4b7bd8 66%, #18233c 66%, #18233c 100%)',
  slideUp:
    'linear-gradient(180deg, #18233c 0%, #18233c 34%, #4b7bd8 34%, #7b4bd8 100%)',
  slideDown:
    'linear-gradient(180deg, #7b4bd8 0%, #4b7bd8 66%, #18233c 66%, #18233c 100%)',
};

export function MediaLibrary() {
  const assets = useAppStore((state) => state.assets);
  const playhead = useAppStore((state) => state.playhead);
  const selectedTrackId = useAppStore((state) => state.selectedTrackId);
  const project = useAppStore((state) => state.project);
  const insertAssetClip = useAppStore((state) => state.insertAssetClip);
  const addPictureInPicture = useAppStore((state) => state.addPictureInPicture);
  const [tab, setTab] = useState<'media' | 'transition' | 'background'>('media');
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'video' | 'audio' | 'image'>('all');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'duration'>('recent');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{
    payload: DragPayload;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const [ghost, setGhost] = useState<{ payload: DragPayload; x: number; y: number } | null>(null);
  const [hoverTrackId, setHoverTrackId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; asset: MediaAsset } | null>(null);

  const visibleAssets = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const list = assets.filter((asset) => {
      if (kindFilter !== 'all' && asset.kind !== kindFilter) return false;
      return !keyword || asset.name.toLowerCase().includes(keyword);
    });
    const sorted = [...list];
    if (sortBy === 'recent') sorted.reverse();
    else if (sortBy === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }));
    else sorted.sort((a, b) => b.duration - a.duration || a.name.localeCompare(b.name, 'zh-Hans-CN'));
    return sorted;
  }, [assets, kindFilter, query, sortBy]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', escape);
    };
  }, [menu]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
        drag.active = true;
      }
      event.preventDefault();
      setGhost({ payload: drag.payload, x: event.clientX, y: event.clientY });
      const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-track-id]');
      setHoverTrackId(lane ? (lane as HTMLElement).dataset.trackId ?? null : null);
    };

    const up = (event: PointerEvent) => {
      const drag = dragRef.current;
      dragRef.current = null;
      setGhost(null);
      setHoverTrackId(null);
      if (!drag?.active) return;

      const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-track-id]');
      if (!lane) return;
      const trackId = (lane as HTMLElement).dataset.trackId;
      if (!trackId) return;

      const rect = lane.getBoundingClientRect();
      const state = useAppStore.getState();
      const time = Math.max(0, (event.clientX - rect.left) / state.zoom);
      const track = state.project.tracks.find((item) => item.id === trackId);
      if (!track) return;

      if (drag.payload.type === 'transition') {
        if (track.type !== 'video' && track.type !== 'overlay') {
          state.setNotice('转场只能放在视频轨的片段拼接处');
          return;
        }
        // 落点换算成像素，吸附到最近的拼接点（18px 以内）
        const tolerance = 18 / state.zoom;
        const target = trackJunctions(track).reduce<{ id: string; distance: number } | null>(
          (best, junction) => {
            const distance = Math.abs(junction.time - time);
            if (distance > tolerance) return best;
            return !best || distance < best.distance ? { id: junction.right.id, distance } : best;
          },
          null,
        );
        if (!target) {
          state.setNotice('把转场拖到两个相连视频的拼接点上');
          return;
        }
        state.setTransition(target.id, drag.payload.kind);
        return;
      }

      let snapped = time;
      if (state.settings.snap) snapped = snapStart(time, 0, trackReferences(track), 8 / state.zoom);
      state.insertAssetClip(trackId, drag.payload.asset, snapped);
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  const beginDrag = (event: React.PointerEvent, payload: DragPayload) => {
    if (event.button !== 0) return;
    dragRef.current = {
      payload,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
    };
  };

  const appendToTimeline = (asset: MediaAsset) => {
    const trackId =
      selectedTrackId ??
      project.tracks.find((track) => (asset.kind === 'audio' ? track.type === 'audio' : track.type === 'video'))
        ?.id;
    if (!trackId) {
      useAppStore.getState().setNotice('先选一条轨道');
      return;
    }
    insertAssetClip(trackId, asset, playhead);
  };

  /** 素材右键：把已导入视频的声音抽成独立音频素材 */
  const splitAssetAudio = async (asset: MediaAsset) => {
    if (asset.kind !== 'video' || !asset.hasAudio) return;
    const state = useAppStore.getState();
    state.setBusy('正在分离音频…');
    try {
      const { audioAsset, failure } = await splitAudioFromAsset(asset);
      if (!audioAsset) {
        state.setNotice(failure ?? '没有分离出音频');
        return;
      }
      const current = useAppStore.getState().assets;
      const updated = current.map((item) =>
        item.id === asset.id ? { ...item, hasAudio: false } : item,
      );
      useAppStore.getState().setAssets([...updated, audioAsset]);
      // 时间线上已经用到的同一视频同步静音，避免声音重复
      useAppStore.getState().markSourceSilent(asset.path);
      state.setNotice(`已分离音频：${audioAsset.name}，视频已静音`);
    } catch (error) {
      state.setNotice(`分离音频失败：${(error as Error).message}`);
    } finally {
      useAppStore.getState().setBusy(null);
    }
  };

  return (
    <aside className={styles.dock}>
      <div className={styles.head}>
        <div className={styles.tabs}>
          <button
            type="button"
            className={`${styles.tab} ${tab === 'media' ? styles.tabActive : ''}`}
            onClick={() => setTab('media')}
          >
            媒体
          </button>
          <button
            type="button"
            className={`${styles.tab} ${tab === 'transition' ? styles.tabActive : ''}`}
            onClick={() => setTab('transition')}
          >
            转场
          </button>
          <button
            type="button"
            className={`${styles.tab} ${tab === 'background' ? styles.tabActive : ''}`}
            onClick={() => setTab('background')}
          >
            背景
          </button>
        </div>
        <button
          type="button"
          className={styles.importButton}
          onClick={() => {
            if (isNative()) void importMediaDialog();
            else fileInputRef.current?.click();
          }}
        >
          <Icon name="import" size={14} /> 导入
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/*,audio/*,image/*"
          className={styles.fileInput}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            if (files.length) void importBrowserMedia(files);
            event.target.value = '';
          }}
        />
      </div>

      {tab === 'media' ? (
        <>
          {assets.length > 0 ? (
            <div className={styles.tools}>
              <input
                type="search"
                className={styles.search}
                placeholder="搜索素材"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <select
                className={styles.filter}
                value={kindFilter}
                title="按类型筛选"
                onChange={(event) => setKindFilter(event.target.value as typeof kindFilter)}
              >
                <option value="all">全部</option>
                <option value="video">视频</option>
                <option value="audio">音频</option>
                <option value="image">图片</option>
              </select>
              <select
                className={styles.filter}
                value={sortBy}
                title="排序方式"
                onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
              >
                <option value="recent">最近导入</option>
                <option value="name">名称</option>
                <option value="duration">时长</option>
              </select>
            </div>
          ) : null}
          <div className={styles.grid}>
            {assets.length === 0 ? (
              <div className={styles.empty}>
                <Icon name="film" size={22} />
                <p>还没有素材</p>
                <span>点击「导入」添加视频、音频或图片，也可以直接拖文件进来</span>
              </div>
            ) : visibleAssets.length === 0 ? (
              <div className={styles.empty}>
                <Icon name="film" size={22} />
                <p>没有匹配的素材</p>
                <span>换个关键词，或清空类型筛选后再试</span>
                <button
                  type="button"
                  className={styles.clearFilter}
                  onClick={() => {
                    setQuery('');
                    setKindFilter('all');
                  }}
                >
                  清空筛选
                </button>
              </div>
            ) : (
              visibleAssets.map((asset) => (
                <div
                  key={asset.id}
                  className={styles.card}
                  onPointerDown={(event) => beginDrag(event, { type: 'asset', asset })}
                  onDoubleClick={() => appendToTimeline(asset)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setMenu({ x: event.clientX, y: event.clientY, asset });
                  }}
                  title={`${asset.name}\n双击添加到当前轨道，或拖到时间线轨道上；右键可添加为画中画、分离音频`}
                >
                  <div className={styles.thumb}>
                    {asset.thumb ? (
                      <img src={asset.thumb} alt={asset.name} draggable={false} />
                    ) : (
                      <Icon name={KIND_ICON[asset.kind]} size={22} />
                    )}
                    <span className={styles.kindBadge}>
                      <Icon name={KIND_ICON[asset.kind]} size={11} />
                    </span>
                    {asset.duration > 0 ? (
                      <span className={styles.durationBadge}>{formatDuration(asset.duration)}</span>
                    ) : null}
                  </div>
                  <div className={styles.name}>{asset.name}</div>
                </div>
              ))
            )}
          </div>
        </>
      ) : tab === 'transition' ? (
        <div className={styles.grid}>
          {TRANSITION_OPTIONS.map((item) => (
            <div
              key={item.kind}
              className={styles.card}
              onPointerDown={(event) =>
                beginDrag(event, { type: 'transition', kind: item.kind, name: item.name })
              }
              title={`${item.name}：${item.hint}\n拖到视频轨上两个相邻片段的拼接点`}
            >
              <div
                className={styles.transitionThumb}
                style={{ background: TRANSITION_PREVIEW[item.kind] }}
              />

              <div className={styles.name}>{item.name}</div>
              <div className={styles.transitionHint}>{item.hint}</div>
            </div>
          ))}
          <div className={styles.transitionTip}>
            把转场拖到两个相连片段的拼接点上；也可以在拼接点右键选择，新的会覆盖旧的。
          </div>
        </div>
      ) : (
        <div className={styles.grid}>
          {BACKGROUNDS.map((item) => {
            const asset = createColorAsset(item.color, item.name);
            return (
              <div
                key={item.color}
                className={styles.card}
                onPointerDown={(event) => beginDrag(event, { type: 'asset', asset })}
                onDoubleClick={() => appendToTimeline(asset)}
                title={`${item.name} · 双击添加到当前轨道，或拖到时间线轨道上`}
              >
                <div className={styles.swatch} style={{ background: item.color }} />
                <div className={styles.name}>{item.name}</div>
              </div>
            );
          })}
        </div>
      )}

      <div className={styles.foot}>
        {tab === 'media' && assets.length > 0
          ? `显示 ${visibleAssets.length} / ${assets.length} 个素材。`
          : ''}
        右键视频 / 图片可「添加为画中画」。素材只记录路径；保存工程时可勾选「包含素材」打包带走。
      </div>

      {menu ? (
        <div
          className={styles.assetMenu}
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className={styles.assetMenuTitle} title={menu.asset.name}>
            {menu.asset.name}
          </div>
          <button
            type="button"
            className={styles.assetMenuItem}
            onClick={() => {
              appendToTimeline(menu.asset);
              setMenu(null);
            }}
          >
            添加到时间线
          </button>
          {menu.asset.kind === 'video' || menu.asset.kind === 'image' ? (
            <button
              type="button"
              className={styles.assetMenuItem}
              onClick={() => {
                addPictureInPicture(menu.asset, playhead);
                setMenu(null);
              }}
            >
              添加为画中画
            </button>
          ) : null}
          {menu.asset.kind === 'video' && menu.asset.hasAudio ? (
            <button
              type="button"
              className={styles.assetMenuItem}
              onClick={() => {
                const asset = menu.asset;
                setMenu(null);
                void splitAssetAudio(asset);
              }}
            >
              分离音视频
            </button>
          ) : null}
          <button
            type="button"
            className={styles.assetMenuItem}
            onClick={() => {
              const asset = menu.asset;
              setMenu(null);
              useAppStore.getState().removeAsset(asset.id);
              useAppStore.getState().setNotice(`已从素材库移除「${asset.name}」`);
            }}
          >
            从素材库移除
          </button>
          {menu.asset.kind === 'video' && !menu.asset.hasAudio ? (
            <div className={styles.assetMenuNote}>该视频已无音轨（可能已分离过）</div>
          ) : null}
        </div>
      ) : null}

      {ghost ? (
        <div className={styles.dragGhost} style={{ left: ghost.x, top: ghost.y }}>
          {ghost.payload.type === 'asset' ? (
            ghost.payload.asset.thumb ? (
              <img src={ghost.payload.asset.thumb} alt="" />
            ) : (
              <Icon name={KIND_ICON[ghost.payload.asset.kind]} size={18} />
            )
          ) : (
            <span
              className={styles.ghostTransition}
              style={{ background: TRANSITION_PREVIEW[ghost.payload.kind] }}
            />
          )}
          <span>{ghost.payload.type === 'asset' ? ghost.payload.asset.name : ghost.payload.name}</span>
          <em>
            {ghost.payload.type === 'transition'
              ? hoverTrackId
                ? '松手放到拼接点'
                : '拖到视频拼接处'
              : hoverTrackId
                ? '松手放入轨道'
                : '拖到轨道上松手'}
          </em>
        </div>
      ) : null}
    </aside>
  );
}
