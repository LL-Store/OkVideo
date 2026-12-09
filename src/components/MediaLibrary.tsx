/** 右侧素材库：媒体文件 + 内置纯色背景，拖到时间线即可使用。 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { MediaAsset, TransitionKind } from '@/types';
import { useAppStore } from '@/store';
import { createColorAsset } from '@/io/okvideo';
import { importBrowserMedia, importMediaDialog } from '@/io/actions';
import { isNative, cacheRoot, ensureDir, joinPath, mediaUrl } from '@/io/native';
import { splitAudioFromAsset } from '@/media/splitAudio';
import { measureLoudness } from '@/media/loudnessMedia';
import type { LoudnessReading } from '@/media/loudness';
import { readLoudness, setLoudness as persistLoudness } from '@/io/loudness';
import { proxyMedia } from '@/export/proxyMedia';
import { readProxyMap, setProxyEntry, type ProxyMap } from '@/io/proxyMap';
import { clearMediaCaches } from '@/io/cacheCleanup';
import { clearClipStripCache } from './TimelinePanel';
import { renderFrameStrip } from '@/media/frameStripMedia';
import { stripIntervalMs } from '@/media/frameStrip';
import { readFavorites, toggleFavorite } from '@/io/favorites';
import { readNotes, getNote, setNote } from '@/io/notes';
import {
  readGroups,
  readAssignments,
  addGroup,
  renameGroup,
  removeGroup,
  assignToGroup,
  moveGroup,
  collectDescendantIds,
  type Group,
} from '@/io/groups';
import { snapPixelTolerance, snapStart, trackJunctions, trackReferences } from '@/timeline/ops';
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
export function MediaLibrary() {
  const assets = useAppStore((state) => state.assets);
  const playhead = useAppStore((state) => state.playhead);
  const selectedTrackId = useAppStore((state) => state.selectedTrackId);
  const project = useAppStore((state) => state.project);
  const insertAssetClip = useAppStore((state) => state.insertAssetClip);
  const addPictureInPicture = useAppStore((state) => state.addPictureInPicture);
  const selectedAssetIds = useAppStore((state) => state.selectedAssetIds);
  const selectAssets = useAppStore((state) => state.selectAssets);
  const assetFilterKey = useAppStore((state) => state.assetFilterKey);
  const [tab, setTab] = useState<'media' | 'transition' | 'background'>('media');
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'video' | 'audio' | 'image'>('all');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'duration'>('recent');
  const [favOnly, setFavOnly] = useState(false);
  const [favPaths, setFavPaths] = useState<string[]>(() => readFavorites());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{
    payload: DragPayload;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  /** 拖拽归属刚完成时，抑制落点分组 chip 的一次筛选 click */
  const suppressGroupClick = useRef(false);
  const [ghost, setGhost] = useState<{ payload: DragPayload; x: number; y: number } | null>(null);
  const [hoverTrackId, setHoverTrackId] = useState<string | null>(null);
  const [hoverGroupId, setHoverGroupId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; asset: MediaAsset } | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [noteId, setNoteId] = useState<string | null>(null);
  const [noteValue, setNoteValue] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>(() => readNotes());
  const [loudness, setLoudness] = useState<Record<string, LoudnessReading>>(() => readLoudness());
  const [loudnessBusy, setLoudnessBusy] = useState<string | null>(null);
  const [proxyMap, setProxyMapState] = useState<ProxyMap>(() => readProxyMap());
  const [proxyBusy, setProxyBusy] = useState<string | null>(null);
  const [strips, setStrips] = useState<Record<string, string[]>>({});
  const [stripBusy, setStripBusy] = useState<string | null>(null);
  const [hoveredCard, setHoveredCard] = useState<string | null>(null);
  const [frameIndex, setFrameIndex] = useState<Record<string, number>>({});
  const [groups, setGroups] = useState<Group[]>(() => readGroups());
  const [assignments, setAssignments] = useState<Record<string, string>>(() => readAssignments());
  const [activeGroup, setActiveGroup] = useState<string>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const toggleCollapsed = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleFav = (path: string) => {
    toggleFavorite(path);
    setFavPaths(readFavorites());
  };

  const activeGroupSet = useMemo(() => {
    if (activeGroup === 'all' || activeGroup === 'ungrouped') return null;
    return collectDescendantIds(groups, activeGroup);
  }, [groups, activeGroup]);

  const visibleAssets = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const list = assets.filter((asset) => {
      if (kindFilter !== 'all' && asset.kind !== kindFilter) return false;
      if (favOnly && !favPaths.includes(asset.path)) return false;
      const gid = assignments[asset.path] ?? null;
      if (activeGroup === 'ungrouped' && gid) return false;
      if (activeGroupSet && (!gid || !activeGroupSet.has(gid))) return false;
      return !keyword || asset.name.toLowerCase().includes(keyword);
    });
    const sorted = [...list];
    if (sortBy === 'recent') sorted.reverse();
    else if (sortBy === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }));
    else sorted.sort((a, b) => b.duration - a.duration || a.name.localeCompare(b.name, 'zh-Hans-CN'));
    return sorted;
  }, [assets, kindFilter, query, sortBy, favOnly, favPaths, activeGroupSet, assignments]);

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
    setKindFilter('all');
    setQuery('');
    setFavOnly(false);
    setActiveGroup('all');
  }, [assetFilterKey]);

  useEffect(() => {
    if (assetFilterKey === 0) return;
    const target = useAppStore.getState().selectedAssetIds[0];
    if (!target) return;
    const raf = requestAnimationFrame(() => {
      document
        .querySelector(`[data-asset-id="${target}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [assetFilterKey]);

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
      const groupEl = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-group-id]');
      setHoverGroupId(groupEl ? (groupEl as HTMLElement).dataset.groupId ?? null : null);
    };

    const up = (event: PointerEvent) => {
      const drag = dragRef.current;
      dragRef.current = null;
      setGhost(null);
      setHoverTrackId(null);
      setHoverGroupId(null);
      if (!drag?.active) return;

      // 素材拖到分组 chip：归入 / 移出分组（优先级高于轨道落点）
      if (drag.payload.type === 'asset') {
        const groupEl = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-group-id]');
        if (groupEl) {
          const raw = (groupEl as HTMLElement).dataset.groupId ?? '';
          const groupId = raw === '__none__' ? null : raw || null;
          const asset = drag.payload.asset;
          assignToGroup(asset.path, groupId);
          refreshGroups();
          suppressGroupClick.current = true;
          window.setTimeout(() => {
            suppressGroupClick.current = false;
          }, 0);
          useAppStore.getState().setNotice(
            groupId ? `已将「${asset.name}」归入分组` : `已将「${asset.name}」移出分组`,
          );
          return;
        }
      }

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
      if (state.settings.snap) snapped = snapStart(time, 0, trackReferences(track), snapPixelTolerance(state.settings.snapStrength, state.settings.snapCustomPx) / state.zoom);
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

  const startRename = (asset: MediaAsset) => {
    setRenameId(asset.id);
    setRenameValue(asset.name);
  };

  const commitRename = () => {
    if (menu && renameId === menu.asset.id) {
      const name = renameValue.trim();
      if (name) useAppStore.getState().renameAsset(menu.asset.id, name);
    }
    setRenameId(null);
    setMenu(null);
  };

  const startNote = (asset: MediaAsset) => {
    setNoteId(asset.id);
    setNoteValue(getNote(asset.path));
  };

  const commitNote = () => {
    if (menu && noteId === menu.asset.id) {
      setNote(menu.asset.path, noteValue);
      setNotes(readNotes());
    }
    setNoteId(null);
    setMenu(null);
  };

  const refreshGroups = () => {
    setGroups(readGroups());
    setAssignments(readAssignments());
  };

  const GROUP_MIME = 'application/x-okvideo-group';

  /** 分组拖到目标分组（或 null 根级）：重挂父级，moveGroup 内部防环 */
  const groupDragOver = (event: React.DragEvent, targetId: string | null) => {
    if (!Array.from(event.dataTransfer.types).includes(GROUP_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setHoverGroupId(targetId ?? '__none__');
  };

  const groupDrop = (event: React.DragEvent, targetId: string | null) => {
    event.preventDefault();
    setHoverGroupId(null);
    const dragId = event.dataTransfer.getData(GROUP_MIME);
    if (!dragId) return;
    moveGroup(dragId, targetId);
    refreshGroups();
  };

  const createGroup = (parentId: string | null = null) => {
    const name = window.prompt(parentId ? '子分组名称' : '分组名称');
    if (name && name.trim()) {
      const group = addGroup(name, parentId);
      refreshGroups();
      setActiveGroup(group.id);
    }
  };

  const moveToGroup = (asset: MediaAsset, groupId: string | null) => {
    assignToGroup(asset.path, groupId);
    refreshGroups();
    setMenu(null);
  };

  const renameGroupById = (group: Group) => {
    const name = window.prompt('分组名称', group.name);
    if (name && name.trim()) {
      renameGroup(group.id, name.trim());
      refreshGroups();
    }
  };

  const deleteGroup = (group: Group) => {
    if (!window.confirm(`删除分组「${group.name}」？其下素材与子分组将一并移除。`)) return;
    removeGroup(group.id);
    if (activeGroup === group.id) setActiveGroup('all');
    refreshGroups();
  };

  /** 递归渲染分组树：按 parentId 缩进，支持折叠展开与子分组新建 */
  const renderBranch = (group: Group, depth: number) => {
    const children = groups.filter((g) => g.parentId === group.id);
    const isCollapsed = collapsed.has(group.id);
    return (
      <span key={group.id} className={styles.groupBranch} style={{ paddingLeft: depth * 14 }}>
        {children.length > 0 ? (
          <button
            type="button"
            className={styles.groupToggle}
            title={isCollapsed ? '展开子分组' : '折叠子分组'}
            onClick={() => toggleCollapsed(group.id)}
          >
            <Icon
              name="chevronDown"
              size={10}
              style={{ transform: isCollapsed ? 'rotate(-90deg)' : undefined }}
            />
          </button>
        ) : (
          <span className={styles.groupTogglePlaceholder} />
        )}
        <button
          type="button"
          data-group-id={group.id}
          draggable
          className={`${styles.groupChip} ${activeGroup === group.id ? styles.groupChipActive : ''} ${hoverGroupId === group.id ? styles.groupChipDrop : ''}`}
          title="单击筛选；双击重命名；拖拽分组到其他分组可调整层级"
          onClick={() => {
            if (suppressGroupClick.current) return;
            setActiveGroup(group.id);
          }}
          onDoubleClick={() => renameGroupById(group)}
          onDragStart={(event) => {
            event.dataTransfer.setData(GROUP_MIME, group.id);
            event.dataTransfer.effectAllowed = 'move';
          }}
          onDragOver={(event) => groupDragOver(event, group.id)}
          onDragLeave={() => setHoverGroupId(null)}
          onDrop={(event) => groupDrop(event, group.id)}
        >
          {group.name}
        </button>
        <button
          type="button"
          className={styles.groupChildAdd}
          title="新建子分组"
          onClick={() => createGroup(group.id)}
        >
          <Icon name="plus" size={10} />
        </button>
        <button
          type="button"
          className={styles.groupDel}
          title="删除分组"
          onClick={() => deleteGroup(group)}
        >
          <Icon name="close" size={10} />
        </button>
        {!isCollapsed && children.map((child) => renderBranch(child, depth + 1))}
      </span>
    );
  };

  const rootGroups = groups.filter((g) => g.parentId === null);

  /** 右键归属菜单：按层级缩进展示子分组 */
  const renderMenuBranch = (group: Group, depth: number, asset: MediaAsset) => {
    const children = groups.filter((g) => g.parentId === group.id);
    return (
      <span key={group.id}>
        <button
          type="button"
          className={styles.assetMenuItem}
          style={{ paddingLeft: 10 + depth * 14 }}
          onClick={() => moveToGroup(asset, group.id)}
        >
          {group.name}
        </button>
        {children.map((child) => renderMenuBranch(child, depth + 1, asset))}
      </span>
    );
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

  /** 素材右键：测量整段响度（积分 LUFS / 真峰值 / 响度范围） */
  const measureAssetLoudness = async (asset: MediaAsset) => {
    if (!isNative()) {
      useAppStore.getState().setNotice('浏览器预览模式不支持响度测量，请使用桌面版');
      return;
    }
    setMenu(null);
    setLoudnessBusy(asset.id);
    useAppStore.getState().setBusy('正在测量响度…');
    try {
      const reading = await measureLoudness(asset.path);
      if (!reading) {
        useAppStore.getState().setNotice('未能测量该素材响度');
        return;
      }
      persistLoudness(asset.path, reading);
      setLoudness((prev) => ({ ...prev, [asset.path]: reading }));
      useAppStore.getState().setNotice(
        `响度 ${reading.integrated.toFixed(1)} LUFS｜真峰值 ${reading.truePeak.toFixed(1)} dBTP｜范围 ${reading.lra.toFixed(1)} LU`,
      );
    } catch (error) {
      useAppStore.getState().setNotice(`响度测量失败：${(error as Error).message}`);
    } finally {
      setLoudnessBusy(null);
      useAppStore.getState().setBusy(null);
    }
  };

  /** 素材是否已有代理（按原片路径反查映射） */
  const hasProxy = (asset: MediaAsset): boolean => Object.values(proxyMap).includes(asset.path);

  /** 批量为视频素材生成低清代理落盘，并把成功条目写入回链映射 */
  const generateProxyBatch = async (list: MediaAsset[]) => {
    if (!isNative()) {
      useAppStore.getState().setNotice('浏览器预览模式不支持生成代理，请使用桌面版');
      return;
    }
    const targets = list.filter((asset) => asset.kind === 'video' && !hasProxy(asset));
    if (targets.length === 0) {
      useAppStore.getState().setNotice('暂无可生成代理的视频（已生成或非视频）');
      return;
    }
    setProxyBusy('__batch__');
    useAppStore.getState().setBusy(`正在生成代理（${targets.length}）…`);
    try {
      const proxyDir = joinPath(await cacheRoot(), 'proxy');
      await ensureDir(proxyDir);
      const report = await proxyMedia(
        targets.map((asset) => ({ path: asset.path, kind: asset.kind, hasAudio: asset.hasAudio })),
        proxyDir,
      );
      for (const item of report.items) {
        if (item.ok) setProxyEntry(item.proxyPath, item.source);
      }
      setProxyMapState(readProxyMap());
      const failed = report.items.filter((item) => !item.ok).length;
      if (failed === 0) {
        useAppStore.getState().setNotice(`已生成 ${report.okCount} 个代理`);
      } else {
        useAppStore.getState().setNotice(`代理完成：成功 ${report.okCount}，失败 ${failed}`);
      }
    } catch (error) {
      useAppStore.getState().setNotice(`代理生成失败：${(error as Error).message}`);
    } finally {
      setProxyBusy(null);
      useAppStore.getState().setBusy(null);
    }
  };

  /** 素材右键：为单个视频生成代理 */
  const generateProxy = (asset: MediaAsset) => {
    setMenu(null);
    void generateProxyBatch([asset]);
  };

  /** 悬停视频卡片：按需生成底部帧条缩略图序列，失败保留单帧缩略图 */
  /** 悬停卡片时按帧位轮播缩略图，模拟动态预览；离开或帧不足两帧时停止 */
  useEffect(() => {
    if (!hoveredCard) return;
    const frames = strips[hoveredCard];
    if (!frames || frames.length < 2) return;
    const asset = assets.find((item) => item.id === hoveredCard);
    const interval = stripIntervalMs(asset?.duration ?? 0, frames.length);
    const timer = window.setInterval(() => {
      setFrameIndex((prev) => {
        const cur = prev[hoveredCard] ?? 0;
        return { ...prev, [hoveredCard]: (cur + 1) % frames.length };
      });
    }, interval);
    return () => window.clearInterval(timer);
  }, [hoveredCard, strips, assets]);

  const ensureStrip = async (asset: MediaAsset) => {
    if (!isNative() || asset.kind !== 'video') return;
    if (strips[asset.id] || stripBusy === asset.id) return;
    setStripBusy(asset.id);
    try {
      const outDir = joinPath(await cacheRoot(), 'strips');
      await ensureDir(outDir);
      const report = await renderFrameStrip(asset.path, outDir, {
        duration: asset.duration,
        count: 6,
        width: 80,
      });
      const frames = report.frames.filter((frame) => frame.ok).map((frame) => mediaUrl(frame.output));
      if (frames.length > 0) setStrips((prev) => ({ ...prev, [asset.id]: frames }));
    } catch {
      // 帧条生成失败不影响卡片，保留单帧缩略图
    } finally {
      setStripBusy(null);
    }
  };

  /** 清理代理与帧条落盘缓存，重置内存侧缓存；不影响原素材与工程 */
  const clearCaches = async () => {
    if (!isNative()) {
      useAppStore.getState().setNotice('浏览器预览模式不支持清理缓存');
      return;
    }
    if (!window.confirm('将删除已生成的代理文件与帧条缩略图，原素材与工程不受影响。是否继续？')) return;
    setProxyBusy('__clear__');
    useAppStore.getState().setBusy('正在清理缓存…');
    try {
      await clearMediaCaches();
      setProxyMapState({});
      setStrips({});
      clearClipStripCache();
      useAppStore.getState().setNotice('代理与帧条缓存已清理');
    } catch (error) {
      useAppStore.getState().setNotice(`缓存清理失败：${(error as Error).message}`);
    } finally {
      setProxyBusy(null);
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
                className={`${styles.filter} ${styles.filterSelect}`}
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
                className={`${styles.filter} ${styles.filterSelect}`}
                value={sortBy}
                title="排序方式"
                onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
              >
                <option value="recent">最近导入</option>
                <option value="name">名称</option>
                <option value="duration">时长</option>
              </select>
              <button
                type="button"
                className={`${styles.filter} ${styles.filterBtn}`}
                title="仅显示收藏素材"
                onClick={() => setFavOnly((value) => !value)}
                style={favOnly ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
              >
                <Icon name="flag" size={12} /> 收藏
              </button>
              <button
                type="button"
                className={`${styles.filter} ${styles.filterBtn}`}
                title="为当前可见视频批量生成低清代理"
                disabled={proxyBusy !== null}
                onClick={() => void generateProxyBatch(visibleAssets)}
              >
                <Icon name="film" size={12} /> 生成代理
              </button>
              <button
                type="button"
                className={`${styles.filter} ${styles.filterBtn}`}
                title="清理已生成的代理文件与帧条缩略图"
                disabled={proxyBusy !== null}
                onClick={() => void clearCaches()}
              >
                <Icon name="trash" size={12} /> 清理缓存
              </button>
            </div>
          ) : null}
          <div className={styles.groupRow}>
            <button
              type="button"
              className={`${styles.groupChip} ${activeGroup === 'all' ? styles.groupChipActive : ''}`}
              onClick={() => setActiveGroup('all')}
            >
              全部
            </button>
            <button
              type="button"
              data-group-id="__none__"
              className={`${styles.groupChip} ${activeGroup === 'ungrouped' ? styles.groupChipActive : ''} ${hoverGroupId === '__none__' ? styles.groupChipDrop : ''}`}
              onClick={() => {
                if (suppressGroupClick.current) return;
                setActiveGroup('ungrouped');
              }}
              onDragOver={(event) => groupDragOver(event, null)}
              onDragLeave={() => setHoverGroupId(null)}
              onDrop={(event) => groupDrop(event, null)}
            >
              未分组
            </button>
            {rootGroups.map((group) => renderBranch(group, 0))}
            <button type="button" className={styles.groupAdd} onClick={() => createGroup(null)}>
              <Icon name="plus" size={11} /> 新建分组
            </button>
          </div>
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
                  data-asset-id={asset.id}
                  className={`${styles.card} ${
                    selectedAssetIds.includes(asset.id) ? styles.cardSelected : ''
                  }`}
                  onPointerDown={(event) => beginDrag(event, { type: 'asset', asset })}
                  onClick={() => selectAssets([asset.id])}
                  onDoubleClick={() => appendToTimeline(asset)}
                  onMouseEnter={() => {
                    setHoveredCard(asset.id);
                    void ensureStrip(asset);
                  }}
                  onMouseLeave={() => setHoveredCard(null)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setMenu({ x: event.clientX, y: event.clientY, asset });
                  }}
                  title={`${asset.name}\n双击添加到当前轨道，或拖到时间线轨道上；右键可添加为画中画、分离音频`}
                >
                  <div className={styles.thumb}>
                    {(() => {
                      const hoverFrames = hoveredCard === asset.id ? strips[asset.id] : undefined;
                      const previewFrame =
                        hoverFrames && hoverFrames.length > 0
                          ? hoverFrames[(frameIndex[asset.id] ?? 0) % hoverFrames.length]
                          : null;
                      const imgSrc = previewFrame ?? asset.thumb;
                      return imgSrc ? (
                        <img src={imgSrc} alt={asset.name} draggable={false} />
                      ) : (
                        <Icon name={KIND_ICON[asset.kind]} size={22} />
                      );
                    })()}
                    <span className={styles.kindBadge}>
                      <Icon name={KIND_ICON[asset.kind]} size={11} />
                    </span>
                    {strips[asset.id] ? (
                      <div className={styles.stripBar}>
                        {strips[asset.id].map((frameUrl, index) => (
                          <img
                            key={index}
                            src={frameUrl}
                            alt=""
                            draggable={false}
                            className={
                              hoveredCard === asset.id &&
                              (frameIndex[asset.id] ?? 0) % strips[asset.id].length === index
                                ? styles.stripFrameActive
                                : undefined
                            }
                          />
                        ))}
                      </div>
                    ) : null}
                    {asset.duration > 0 ? (
                      <span className={styles.durationBadge}>{formatDuration(asset.duration)}</span>
                    ) : null}
                    <button
                      type="button"
                      className={styles.favBadge}
                      title={favPaths.includes(asset.path) ? '取消收藏' : '收藏'}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleFav(asset.path);
                      }}
                      style={favPaths.includes(asset.path) ? { color: 'var(--accent)' } : undefined}
                    >
                      <Icon name="flag" size={11} />
                    </button>
                  </div>
                  <div className={styles.name}>{asset.name}</div>
                  {notes[asset.path] ? (
                    <div className={styles.noteLine} title={notes[asset.path]}>
                      {notes[asset.path]}
                    </div>
                  ) : null}
                  {hasProxy(asset) ? (
                    <div className={styles.noteLine} title="已生成低清代理">
                      代理就绪
                    </div>
                  ) : null}
                  {loudness[asset.path] ? (
                    <div className={styles.noteLine} title={`真峰值 ${loudness[asset.path].truePeak.toFixed(1)} dBTP｜范围 ${loudness[asset.path].lra.toFixed(1)} LU`}>
                      {loudness[asset.path].integrated.toFixed(1)} LUFS · {loudness[asset.path].truePeak.toFixed(1)} dBTP
                    </div>
                  ) : null}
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
                className={`${styles.transitionThumb} ${styles[`transition_${item.kind}`] ?? ''}`}
              >
                <span className={styles.transA} />
                <span className={styles.transB} />
                {item.kind === 'black' || item.kind === 'white' ? (
                  <span className={styles.transMask} />
                ) : null}
              </div>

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
          {renameId === menu.asset.id ? (
            <input
              autoFocus
              className={styles.assetRenameInput}
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              onBlur={commitRename}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitRename();
                else if (event.key === 'Escape') {
                  setRenameId(null);
                  setMenu(null);
                }
              }}
            />
          ) : noteId === menu.asset.id ? (
            <input
              autoFocus
              className={styles.assetRenameInput}
              value={noteValue}
              placeholder="填写备注…"
              onChange={(event) => setNoteValue(event.target.value)}
              onBlur={commitNote}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitNote();
                else if (event.key === 'Escape') {
                  setNoteId(null);
                  setMenu(null);
                }
              }}
            />
          ) : (
            <div className={styles.assetMenuTitle} title={menu.asset.name}>
              {menu.asset.name}
            </div>
          )}
          <button
            type="button"
            className={styles.assetMenuItem}
            onClick={() => startRename(menu.asset)}
          >
            重命名
          </button>
          <button
            type="button"
            className={styles.assetMenuItem}
            onClick={() => startNote(menu.asset)}
            title={notes[menu.asset.path] ?? ''}
          >
            {notes[menu.asset.path] ? `备注：${notes[menu.asset.path]}` : '添加备注'}
          </button>
          {groups.length > 0 ? (
            <>
              <div className={styles.assetMenuLabel}>移到分组</div>
              <button
                type="button"
                className={styles.assetMenuItem}
                onClick={() => moveToGroup(menu.asset, null)}
              >
                未分组
              </button>
              {rootGroups.map((group) => renderMenuBranch(group, 0, menu.asset))}
            </>
          ) : null}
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
          {(menu.asset.kind === 'audio' || (menu.asset.kind === 'video' && menu.asset.hasAudio)) ? (
            <button
              type="button"
              className={styles.assetMenuItem}
              disabled={loudnessBusy === menu.asset.id}
              onClick={() => void measureAssetLoudness(menu.asset)}
            >
              {loudness[menu.asset.path]
                ? `响度：${loudness[menu.asset.path].integrated.toFixed(1)} LUFS`
                : '测量响度'}
            </button>
          ) : null}
          {menu.asset.kind === 'video' ? (
            <button
              type="button"
              className={styles.assetMenuItem}
              disabled={proxyBusy !== null}
              onClick={() => void generateProxy(menu.asset)}
            >
              {hasProxy(menu.asset) ? '代理已生成' : '生成代理'}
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
              className={`${styles.ghostTransition} ${styles[`transition_${ghost.payload.kind}`] ?? ''}`}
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
