/**
 * 全局 store：工程数据、历史栈、时间轴视图状态与设置。
 *
 * 所有会改变工程的操作都走 `mutate()`：先克隆当前工程，改完一次性提交，
 * 并把旧快照压进历史栈，撤销 / 重做因此不会和交互代码耦合。
 */

import { create } from 'zustand';
import type {
  AutosaveSnapshot,
  Clip,
  LoadedProject,
  Marker,
  MediaAsset,
  NewProjectInput,
  Project,
  ProjectSettingsInput,
  Settings,
  Track,
  TrackType,
  TransitionKind,
} from '@/types';
import {
  DEFAULT_IMAGE_DURATION,
  DEFAULT_TEXT_DURATION,
  MIN_CLIP_DURATION,
  createClip,
  createId,
  createProject,
  createTrack,
  defaultText,
} from '@/constants';
import {
  addClip as insertClip,
  addTrack as insertTrack,
  applySubtitleTimings,
  clipDuration,
  clipEnd,
  deleteClip as removeClip,
  rippleDeleteClip,
  duplicateClip,
  findClip,
  projectDuration,
  removeTrack,
  setClipSpeed,
  splitClip,
  trackReferences,
  trimClipEnd,
  trimClipStart,
  moveClip,
} from '@/timeline/ops';
import { DEFAULT_TRANSITION_DURATION, canAcceptTransition, transitionName } from '@/timeline/transitions';
import { clearAutosave, writeAutosave } from '@/io/autosave';

const SETTINGS_KEY = 'okvideo:settings';
const HISTORY_LIMIT = 80;
const AUTOSAVE_DELAY = 900;

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
let autosaveIndex = 0;

function cancelAutosaveTimer(): void {
  if (autosaveTimer !== null) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
  autosaveIndex += 1;
}

export type DialogName =
  | 'new'
  | 'project'
  | 'save'
  | 'export'
  | 'mixer'
  | 'properties'
  | 'subtitles'
  | 'settings'
  | 'shortcuts'
  | 'about'
  | 'splitAudio'
  | 'relink'
  | 'recover'
  | null;

const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  snap: true,
  askSplitAudio: true,
  autosave: true,
};

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      theme:
        parsed.theme === 'light' || parsed.theme === 'system' || parsed.theme === 'dark'
          ? parsed.theme
          : 'dark',
      snap: parsed.snap !== false,
      askSplitAudio: parsed.askSplitAudio !== false,
      autosave: parsed.autosave !== false,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // 存储不可用时忽略：设置只在本次会话生效
  }
}

/** 系统主题解析：把「跟随系统」折算成 dark / light */
export function resolveTheme(mode: Settings['theme']): 'dark' | 'light' {
  if (mode === 'system') {
    return typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
  return mode;
}

export function applyTheme(mode: Settings['theme']): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = resolveTheme(mode);
}

interface AppState {
  project: Project;
  filePath: string | null;
  packMedia: boolean;
  playhead: number;
  playing: boolean;
  zoom: number;
  selection: string[];
  selectedTrackId: string | null;
  assets: MediaAsset[];
  settings: Settings;
  past: Project[];
  future: Project[];
  clipboard: Clip[];
  dialog: DialogName;
  notice: string | null;
  busy: string | null;
  /** 待确认「是否分离音频」的视频素材 */
  splitAudioCandidates: MediaAsset[];
  /** 启动时发现、等待用户决定是否恢复的自动保存快照 */
  recovery: AutosaveSnapshot | null;

  setLoadedProject: (loaded: LoadedProject) => void;
  newProject: (input: NewProjectInput) => void;
  updateProjectSettings: (input: ProjectSettingsInput) => void;
  markSaved: (filePath: string, packMedia: boolean) => void;

  setPlayhead: (time: number) => void;
  setPlaying: (playing: boolean) => void;
  togglePlay: () => void;
  setZoom: (zoom: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  /** 自适配：让有内容的时间线正好铺满视口宽度 */
  fitTimeline: (viewportWidth: number) => void;

  selectClip: (clipId: string, additive?: boolean) => void;
  selectTrack: (trackId: string) => void;
  clearSelection: () => void;

  setAssets: (assets: MediaAsset[]) => void;
  addAsset: (asset: MediaAsset) => void;
  removeAsset: (assetId: string) => void;

  addTrack: (type: TrackType) => void;
  moveTrack: (trackId: string, direction: -1 | 1) => void;
  duplicateTrack: (trackId: string) => void;
  setTrackHeight: (trackId: string, height: number) => void;
  deleteTrack: (trackId: string) => void;
  toggleTrackEnabled: (trackId: string) => void;
  toggleTrackLocked: (trackId: string) => void;
  updateTrack: (trackId: string, patch: Partial<Track>) => void;
  updateTracks: (patches: Array<{ trackId: string; patch: Partial<Track> }>) => void;

  insertAssetClip: (trackId: string, asset: MediaAsset, start: number) => void;
  addPictureInPicture: (asset: MediaAsset, start: number) => void;
  insertTextClip: (trackId: string, start: number) => void;
  /** 批量导入字幕（SRT / 手工拆分），统一进同一次撤销 */
  addSubtitleCues: (cues: Array<{ start: number; end: number; text: string }>) => void;
  moveClipTo: (clipId: string, desiredStart: number) => void;
  trimStartTo: (clipId: string, newStart: number) => void;
  trimEndTo: (clipId: string, newEnd: number) => void;
  splitAtPlayhead: () => void;
  splitSelected: () => void;
  deleteSelected: () => void;
  /** 把当前多选片段编成一组：一起选中、一起移动、一起删除 */
  groupSelection: () => void;
  /** 解除当前选中片段所在的编组 */
  ungroupSelection: () => void;
  /** 波纹删除：删除选中片段并把同轨后续片段左移补齐 */
  rippleDeleteSelected: () => void;
  addMarker: (label?: string) => void;
  updateMarker: (markerId: string, patch: Partial<Marker>) => void;
  removeMarker: (markerId: string) => void;
  duplicateSelected: () => void;
  copySelected: () => void;
  pasteAtPlayhead: () => void;

  updateClip: (clipId: string, patch: Partial<Clip>) => void;
  updateClipText: (clipId: string, patch: Partial<NonNullable<Clip['text']>>) => void;
  /** 更新字幕内容，同时同步时间线上的片段名称 */
  updateSubtitleContent: (clipId: string, content: string) => void;
  /** 批量保存字幕的文字、起点和时长（一次写入撤销记录），返回被自动错开或截短的条数 */
  updateSubtitleItems: (
    updates: Array<{ id: string; content: string; start: number; duration: number }>,
  ) => number;
  /** 把一套字幕样式应用到指定字幕片段；不传 ids 时应用到所有字幕 */
  applySubtitleStyle: (patch: Partial<NonNullable<Clip['text']>>, clipIds?: string[]) => void;
  /** 设置 / 移除某个拼接处的转场；传 null 表示移除 */
  setTransition: (clipId: string, kind: TransitionKind | null) => void;
  /** 修改已有转场的时长（秒） */
  setTransitionDuration: (clipId: string, duration: number) => void;
  /** 把使用某个源文件的片段统一标记为无音轨（分离音轨后调用） */
  markSourceSilent: (source: string) => void;
  /** 把若干缺失片段重新指向新素材 */
  relinkClips: (clipIds: string[], asset: MediaAsset) => void;

  setRecovery: (snapshot: AutosaveSnapshot | null) => void;
  recoverAutosave: () => void;
  discardAutosave: () => void;
  /** 立即写入自动保存（退出前调用，避免丢掉最后不到 1 秒的编辑） */
  flushAutosave: () => void;

  undo: () => void;
  redo: () => void;

  setTheme: (theme: Settings['theme']) => void;
  setSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  openDialog: (dialog: DialogName) => void;
  closeDialog: () => void;
  setSplitAudioCandidates: (assets: MediaAsset[]) => void;
  setNotice: (notice: string | null) => void;
  setBusy: (busy: string | null) => void;
}

export const useAppStore = create<AppState>((set, get) => {
  /** 延迟写入自动保存，避免拖动片段时每一步都落盘 */
  const scheduleAutosave = () => {
    if (!get().settings.autosave) return;
    cancelAutosaveTimer();
    const index = autosaveIndex;
    autosaveTimer = setTimeout(() => {
      autosaveTimer = null;
      if (index !== autosaveIndex) return;
      const state = get();
      if (!state.settings.autosave) return;
      if (!state.project.modified) {
        clearAutosave();
        return;
      }
      writeAutosave({
        savedAt: Date.now(),
        filePath: state.filePath,
        packMedia: state.packMedia,
        project: structuredClone(state.project),
      });
    }, AUTOSAVE_DELAY);
  };

  /** 提交一个新的工程快照，并压入历史栈 */
  const commit = (next: Project) => {
    const past = [...get().past, get().project].slice(-HISTORY_LIMIT);
    set({ project: { ...next, modified: true }, past, future: [] });
    scheduleAutosave();
  };

  /** 复制当前工程 → 交给 fn 修改 → 提交 */
  const mutate = (fn: (project: Project) => void) => {
    const draft: Project = structuredClone(get().project);
    fn(draft);
    commit(draft);
  };

  /** 找到片段所在轨道并执行一个操作 */
  const withClip = (clipId: string, fn: (track: Track, clip: Clip) => void) => {
    mutate((project) => {
      const found = findClip(project, clipId);
      if (found) fn(found.track, found.clip);
    });
  };

  const ensureSelection = () => {
    const { selection } = get();
    return selection;
  };

  /** 同一编组的全部片段 id；不在组内时只返回自己 */
  const groupIdsOf = (project: Project, clipId: string): string[] => {
    const found = findClip(project, clipId);
    if (!found?.clip.groupId) return [clipId];
    const ids: string[] = [];
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.groupId === found.clip.groupId) ids.push(clip.id);
      }
    }
    return ids.length ? ids : [clipId];
  };

  return {
    project: createProject('未命名工程', 1920, 1080, 30),
    filePath: null,
    packMedia: false,
    playhead: 0,
    playing: false,
    zoom: 40,
    selection: [],
    selectedTrackId: null,
    assets: [],
    settings: loadSettings(),
    past: [],
    future: [],
    clipboard: [],
    dialog: null,
    notice: null,
    busy: null,
    splitAudioCandidates: [],
    recovery: null,

    setLoadedProject: (loaded) => {
      cancelAutosaveTimer();
      clearAutosave();
      set({
        project: loaded.project,
        filePath: loaded.filePath,
        packMedia: loaded.packMedia,
        playhead: 0,
        playing: false,
        selection: [],
        selectedTrackId: loaded.project.tracks[0]?.id ?? null,
        past: [],
        future: [],
        recovery: null,
      });
    },

    newProject: (input) => {
      cancelAutosaveTimer();
      clearAutosave();
      set({
        project: createProject(
          input.name.trim() || '未命名工程',
          input.width,
          input.height,
          input.fps,
        ),
        filePath: null,
        packMedia: false,
        playhead: 0,
        playing: false,
        selection: [],
        selectedTrackId: null,
        past: [],
        future: [],
        assets: [],
        recovery: null,
      });
    },

    updateProjectSettings: (input) =>
      mutate((project) => {
        project.name = input.name.trim() || project.name || '未命名工程';
        project.width = Math.max(2, Math.round(input.width / 2) * 2);
        project.height = Math.max(2, Math.round(input.height / 2) * 2);
        project.fps = Math.max(1, Math.min(120, Math.round(input.fps)));
      }),

    markSaved: (filePath, packMedia) => {
      cancelAutosaveTimer();
      clearAutosave();
      set((state) => ({
        filePath,
        packMedia,
        project: { ...state.project, modified: false },
      }));
    },

    setPlayhead: (time) =>
      set({ playhead: Math.max(0, Math.min(time, projectDuration(get().project))) }),

    setPlaying: (playing) => set({ playing }),

    togglePlay: () => {
      const { playing, playhead } = get();
      const duration = projectDuration(get().project);
      if (!playing && playhead >= duration - 0.05) {
        set({ playhead: 0, playing: true });
        return;
      }
      set({ playing: !playing });
    },

    setZoom: (zoom) => set({ zoom: Math.max(1, Math.min(240, zoom)) }),
    zoomIn: () => get().setZoom(get().zoom * 1.25),
    zoomOut: () => get().setZoom(get().zoom / 1.25),
    fitTimeline: (viewportWidth) => {
      const duration = projectDuration(get().project);
      const usable = Math.max(120, viewportWidth - 28);
      if (!Number.isFinite(duration) || duration <= 0.05) {
        set({ zoom: 40 });
        return;
      }
      get().setZoom(usable / duration);
    },

    selectClip: (clipId, additive) =>
      set((state) => {
        const found = findClip(state.project, clipId);
        const members = groupIdsOf(state.project, clipId);
        const selection = additive
          ? state.selection.includes(clipId)
            ? state.selection.filter((id) => !members.includes(id))
            : [...state.selection.filter((id) => !members.includes(id)), ...members]
          : members;
        return { selection, selectedTrackId: found?.track.id ?? state.selectedTrackId };
      }),

    selectTrack: (trackId) => set({ selectedTrackId: trackId }),

    clearSelection: () => set({ selection: [] }),

    setAssets: (assets) => set({ assets }),
    addAsset: (asset) => set((state) => ({ assets: [...state.assets, asset] })),
    removeAsset: (assetId) =>
      set((state) => ({ assets: state.assets.filter((asset) => asset.id !== assetId) })),

    addTrack: (type) =>
      mutate((project) => {
        const track = insertTrack(project, type);
        set({ selectedTrackId: track.id });
      }),

    moveTrack: (trackId, direction) =>
      mutate((project) => {
        const index = project.tracks.findIndex((track) => track.id === trackId);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= project.tracks.length) return;
        const [track] = project.tracks.splice(index, 1);
        project.tracks.splice(target, 0, track);
      }),

    duplicateTrack: (trackId) =>
      mutate((project) => {
        const index = project.tracks.findIndex((track) => track.id === trackId);
        if (index < 0) return;
        const source = project.tracks[index];
        const copy: Track = {
          ...source,
          id: createId('track'),
          name: `${source.name || { video: '视频轨', overlay: '叠加轨', subtitle: '字幕轨', audio: '音频轨' }[source.type]} 副本`,
          locked: false,
          clips: source.clips.map((clip) => ({
            ...clip,
            id: createId('clip'),
            groupId: undefined,
          })),
        };
        project.tracks.splice(index + 1, 0, copy);
        set({ selectedTrackId: copy.id, selection: [] });
      }),

    setTrackHeight: (trackId, height) =>
      mutate((project) => {
        const track = project.tracks.find((item) => item.id === trackId);
        if (track) track.height = Math.max(38, Math.min(140, Math.round(height)));
      }),

    deleteTrack: (trackId) =>
      mutate((project) => {
        removeTrack(project, trackId);
        if (get().selectedTrackId === trackId) {
          set({ selectedTrackId: project.tracks[0]?.id ?? null });
        }
      }),

    toggleTrackEnabled: (trackId) =>
      mutate((project) => {
        const track = project.tracks.find((item) => item.id === trackId);
        if (track) track.enabled = !track.enabled;
      }),

    toggleTrackLocked: (trackId) =>
      mutate((project) => {
        const track = project.tracks.find((item) => item.id === trackId);
        if (track) track.locked = !track.locked;
      }),

    updateTrack: (trackId, patch) =>
      mutate((project) => {
        const track = project.tracks.find((item) => item.id === trackId);
        if (track) Object.assign(track, patch);
      }),

    updateTracks: (patches) =>
      mutate((project) => {
        for (const { trackId, patch } of patches) {
          const track = project.tracks.find((item) => item.id === trackId);
          if (track) Object.assign(track, patch);
        }
      }),

    insertAssetClip: (trackId, asset, start) =>
      mutate((project) => {
        const track = project.tracks.find((item) => item.id === trackId);
        if (!track) return;

        const kind =
          asset.kind === 'video'
            ? track.type === 'audio'
              ? 'audio'
              : 'video'
            : asset.kind === 'audio'
              ? 'audio'
              : asset.kind === 'image'
                ? 'image'
                : 'color';

        if (kind === 'audio' && track.type !== 'audio') return;
        if (kind !== 'audio' && (track.type === 'audio' || track.type === 'subtitle')) return;

        const duration =
          kind === 'image' || kind === 'color'
            ? DEFAULT_IMAGE_DURATION
            : asset.duration > 0
              ? asset.duration
              : DEFAULT_IMAGE_DURATION;

        const clip = createClip({
          kind,
          name: asset.name,
          source: asset.kind === 'color' ? '' : asset.path,
          color: asset.kind === 'color' ? asset.color : undefined,
          sourceDuration: asset.duration,
          duration,
          start,
          hasAudio: asset.hasAudio || asset.kind === 'audio',
        });
        insertClip(track, clip, start);
        set({ selection: [clip.id], selectedTrackId: track.id });
      }),

    addPictureInPicture: (asset, start) =>
      mutate((project) => {
        if (asset.kind === 'audio' || asset.kind === 'color') {
          set({ notice: '只有视频和图片可以添加为画中画' });
          return;
        }
        const kind = asset.kind === 'video' ? 'video' : 'image';
        const duration =
          asset.kind === 'image'
            ? DEFAULT_IMAGE_DURATION
            : asset.duration > 0
              ? asset.duration
              : DEFAULT_IMAGE_DURATION;
        const end = start + duration;
        let track = project.tracks.find(
          (item) =>
            item.type === 'overlay' &&
            !item.locked &&
            !item.clips.some((clip) => clip.start < end && clip.start + clip.duration > start),
        );
        if (!track) track = insertTrack(project, 'overlay');
        const clip = createClip({
          kind,
          name: asset.name,
          source: asset.path,
          sourceDuration: asset.duration,
          duration,
          start,
          hasAudio: asset.hasAudio,
        });
        // 默认放在右下角，四周留出约 2.5% 的安全边距；之后可在属性面板切到任意角落
        const scale = 0.36;
        clip.transform = {
          ...clip.transform,
          scale,
          x: (project.width * (1 - scale)) / 2 - project.width * 0.025,
          y: (project.height * (1 - scale)) / 2 - project.height * 0.025,
        };
        insertClip(track, clip, start);
        set({ selection: [clip.id], selectedTrackId: track.id });
      }),

    insertTextClip: (trackId, start) =>
      mutate((project) => {
        const track = project.tracks.find((item) => item.id === trackId);
        if (!track || track.type !== 'subtitle') return;
        const clip = createClip({
          kind: 'text',
          name: '字幕',
          duration: DEFAULT_TEXT_DURATION,
          start,
          text: defaultText(),
        });
        insertClip(track, clip, start);
        set({ selection: [clip.id], selectedTrackId: track.id });
      }),

    addSubtitleCues: (cues) =>
      mutate((project) => {
        if (!cues.length) return;
        let track = project.tracks.find((item) => item.type === 'subtitle');
        if (!track) {
          track = createTrack('subtitle');
          project.tracks.push(track);
        }
        const added: string[] = [];
        for (const cue of cues) {
          const duration = Math.max(MIN_CLIP_DURATION, cue.end - cue.start);
          const label = cue.text.replace(/\s+/g, ' ').trim().slice(0, 14) || '字幕';
          const clip = createClip({
            kind: 'text',
            name: label,
            duration,
            start: Math.max(0, cue.start),
            text: defaultText(cue.text),
          });
          insertClip(track, clip, Math.max(0, cue.start));
          added.push(clip.id);
        }
        set({ selection: added, selectedTrackId: track.id });
      }),

    moveClipTo: (clipId, desiredStart) => {
      const state = get();
      const found = findClip(state.project, clipId);
      if (!found || found.track.locked) return;
      if (!found.clip.groupId) {
        withClip(clipId, (track, clip) => {
          if (track.locked) return;
          moveClip(track, clip.id, desiredStart);
        });
        return;
      }
      // 编组移动：所有成员保持相对位置，整体不能越过时间线 0 点
      const draft: Project = structuredClone(state.project);
      const anchor = findClip(draft, clipId);
      if (!anchor) return;
      const delta = desiredStart - anchor.clip.start;
      const members: Array<{ track: Track; clip: Clip }> = [];
      for (const track of draft.tracks) {
        for (const clip of track.clips) {
          if (clip.groupId === anchor.clip.groupId && !track.locked) members.push({ track, clip });
        }
      }
      if (!members.length) return;
      const minStart = Math.min(...members.map((item) => item.clip.start));
      const safeDelta = Math.max(delta, -minStart);
      members.sort((a, b) => (safeDelta >= 0 ? a.clip.start - b.clip.start : b.clip.start - a.clip.start));
      for (const item of members) {
        const current = findClip(draft, item.clip.id);
        if (current) moveClip(current.track, current.clip.id, current.clip.start + safeDelta);
      }
      commit(draft);
    },

    trimStartTo: (clipId, newStart) =>
      withClip(clipId, (track, clip) => {
        if (track.locked) return;
        trimClipStart(track, clip.id, newStart);
      }),

    trimEndTo: (clipId, newEnd) =>
      withClip(clipId, (track, clip) => {
        if (track.locked) return;
        trimClipEnd(track, clip.id, newEnd);
      }),
    splitAtPlayhead: () => {
      const { playhead, project } = get();
      let changed = false;
      const draft: Project = structuredClone(project);
      for (const track of draft.tracks) {
        if (track.locked) continue;
        const target = track.clips.find(
          (clip) => playhead > clip.start + MIN_CLIP_DURATION && playhead < clipEnd(clip) - MIN_CLIP_DURATION,
        );
        if (target && splitClip(track, target.id, playhead)) changed = true;
      }
      if (changed) {
        commit(draft);
        set({ selection: [] });
      }
    },

    splitSelected: () => {
      const { playhead, selection, project } = get();
      if (!selection.length) {
        get().splitAtPlayhead();
        return;
      }
      let changed = false;
      const draft: Project = structuredClone(project);
      for (const clipId of selection) {
        const found = findClip(draft, clipId);
        if (!found || found.track.locked) continue;
        if (splitClip(found.track, found.clip.id, playhead)) changed = true;
      }
      if (changed) commit(draft);
    },

    groupSelection: () => {
      const selection = ensureSelection();
      if (selection.length < 2) {
        set({ notice: '先按住 Ctrl / Shift 选中两个以上片段再编组' });
        return;
      }
      const groupId = createId('group');
      let count = 0;
      mutate((project) => {
        for (const clipId of selection) {
          const found = findClip(project, clipId);
          if (!found) continue;
          found.clip.groupId = groupId;
          count += 1;
        }
      });
      if (count >= 2) set({ notice: `已把 ${count} 个片段编为一组` });
    },

    ungroupSelection: () => {
      const selection = ensureSelection();
      if (!selection.length) return;
      const groupIds = new Set<string>();
      for (const clipId of selection) {
        const found = findClip(get().project, clipId);
        if (found?.clip.groupId) groupIds.add(found.clip.groupId);
      }
      if (!groupIds.size) {
        set({ notice: '选中的片段不在任何编组里' });
        return;
      }
      let count = 0;
      mutate((project) => {
        for (const track of project.tracks) {
          for (const clip of track.clips) {
            if (clip.groupId && groupIds.has(clip.groupId)) {
              delete clip.groupId;
              count += 1;
            }
          }
        }
      });
      set({ notice: `已解除 ${count} 个片段的编组` });
    },

    deleteSelected: () => {
      const selection = ensureSelection();
      if (!selection.length) return;
      let changed = false;
      const draft: Project = structuredClone(get().project);
      for (const clipId of selection) {
        const found = findClip(draft, clipId);
        if (!found) continue;
        if (removeClip(found.track, clipId)) changed = true;
      }
      if (changed) {
        commit(draft);
        set({ selection: [] });
      }
    },

    rippleDeleteSelected: () => {
      const selection = ensureSelection();
      if (!selection.length) return;
      let changed = false;
      const draft: Project = structuredClone(get().project);
      for (const clipId of selection) {
        const found = findClip(draft, clipId);
        if (!found) continue;
        if (rippleDeleteClip(found.track, clipId)) changed = true;
      }
      if (!changed) return;
      const end = Math.min(projectDuration(draft), get().playhead);
      commit(draft);
      set({ selection: [], playhead: Math.max(0, end) });
    },

    addMarker: (label) => {
      const draft: Project = structuredClone(get().project);
      const time = Math.max(0, get().playhead);
      const count = (draft.markers ?? []).length + 1;
      const marker: Marker = {
        id: createId('marker'),
        time,
        label: (label ?? '').trim() || `标记 ${count}`,
        color: '#E2791E',
      };
      draft.markers = [...(draft.markers ?? []), marker];
      commit(draft);
      set({ notice: `已添加标记「${marker.label}」` });
    },

    updateMarker: (markerId, patch) => {
      const draft: Project = structuredClone(get().project);
      const marker = (draft.markers ?? []).find((item) => item.id === markerId);
      if (!marker) return;
      if (patch.label !== undefined) marker.label = patch.label.trim() || marker.label;
      if (patch.color !== undefined) marker.color = patch.color;
      if (patch.time !== undefined) marker.time = Math.max(0, patch.time);
      commit(draft);
    },

    removeMarker: (markerId) => {
      const draft: Project = structuredClone(get().project);
      const markers = draft.markers ?? [];
      if (!markers.some((item) => item.id === markerId)) return;
      draft.markers = markers.filter((item) => item.id !== markerId);
      commit(draft);
    },

    duplicateSelected: () => {
      const selection = ensureSelection();
      if (!selection.length) return;
      const created: string[] = [];
      const draft: Project = structuredClone(get().project);
      const groupMap = new Map<string, string>();
      for (const clipId of selection) {
        const found = findClip(draft, clipId);
        if (!found) continue;
        const copy = duplicateClip(found.track, clipId);
        if (copy) {
          // 再制出来的片段保留编组关系，但换成新的组 id，避免和原组联动
          if (copy.groupId) {
            if (!groupMap.has(copy.groupId)) groupMap.set(copy.groupId, createId('group'));
            copy.groupId = groupMap.get(copy.groupId)!;
          }
          created.push(copy.id);
        }
      }
      if (created.length) {
        commit(draft);
        set({ selection: created });
      }
    },

    copySelected: () => {
      const { selection, project } = get();
      const clips = selection
        .map((clipId) => findClip(project, clipId))
        .filter((found): found is { track: Track; clip: Clip } => found !== null)
        .map((found) => structuredClone(found.clip));
      set({ clipboard: clips, notice: clips.length ? `已复制 ${clips.length} 个片段` : null });
    },

    pasteAtPlayhead: () => {
      const { clipboard, playhead, project } = get();
      if (!clipboard.length) return;
      const draft: Project = structuredClone(project);
      const created: string[] = [];
      const anchor = Math.min(...clipboard.map((clip) => clip.start));
      const groupMap = new Map<string, string>();
      const trackFor = (clip: Clip): Track | undefined => {
        const preferred = draft.tracks.find((track) => track.id === get().selectedTrackId);
        const type = clip.kind === 'audio' ? 'audio' : clip.kind === 'text' ? 'subtitle' : 'video';
        if (preferred && (preferred.type === type || (type === 'video' && preferred.type === 'overlay'))) {
          return preferred;
        }
        return draft.tracks.find((track) => track.type === type);
      };

      for (const clip of clipboard) {
        const track = trackFor(clip);
        if (!track || track.locked) continue;
        const copy: Clip = {
          ...structuredClone(clip),
          id: createId('clip'),
          start: playhead + (clip.start - anchor),
        };
        if (copy.groupId) {
          if (!groupMap.has(copy.groupId)) groupMap.set(copy.groupId, createId('group'));
          copy.groupId = groupMap.get(copy.groupId)!;
        }
        const start = insertClip(track, copy, copy.start);
        copy.start = start;
        created.push(copy.id);
      }
      if (created.length) {
        commit(draft);
        set({ selection: created, notice: `已粘贴 ${created.length} 个片段` });
      }
    },

    updateClip: (clipId, patch) =>
      withClip(clipId, (track, clip) => {
        if (patch.speed !== undefined && (clip.kind === 'video' || clip.kind === 'audio')) {
          const result = setClipSpeed(track, clip.id, patch.speed);
          if (result.truncated) {
            set({ notice: '变速后片段与后一个片段重叠，已截短到可用时长' });
          }
        }
        Object.assign(clip, patch);
      }),

    updateClipText: (clipId, patch) =>
      withClip(clipId, (_track, clip) => {
        clip.text = { ...(clip.text ?? defaultText()), ...patch };
      }),

    updateSubtitleContent: (clipId, content) =>
      withClip(clipId, (_track, clip) => {
        if (!clip.text) return;
        clip.text = { ...clip.text, content };
        clip.name = content.replace(/\s+/g, ' ').trim().slice(0, 14) || '字幕';
      }),

    updateSubtitleItems: (updates) => {
      let adjusted = 0;
      mutate((project) => {
        for (const track of project.tracks) {
          if (track.type !== 'subtitle') continue;
          adjusted += applySubtitleTimings(
            track,
            updates.map((entry) => ({ id: entry.id, start: entry.start, duration: entry.duration })),
          );
          for (const clip of track.clips) {
            if (!clip.text) continue;
            const item = updates.find((entry) => entry.id === clip.id);
            if (!item) continue;
            clip.text = { ...clip.text, content: item.content };
            clip.name = item.content.replace(/\s+/g, ' ').trim().slice(0, 14) || '字幕';
          }
        }
      });
      return adjusted;
    },

    applySubtitleStyle: (patch, clipIds) =>
      mutate((project) => {
        const wanted = clipIds?.length ? new Set(clipIds) : null;
        for (const track of project.tracks) {
          if (track.type !== 'subtitle') continue;
          for (const clip of track.clips) {
            if (!clip.text) continue;
            if (wanted && !wanted.has(clip.id)) continue;
            clip.text = { ...clip.text, ...patch };
          }
        }
      }),

    setTransition: (clipId, kind) => {
      const found = findClip(get().project, clipId);
      if (!found) return;
      if (!kind) {
        withClip(clipId, (_track, clip) => {
          delete clip.transition;
        });
        return;
      }
      if (!canAcceptTransition(found.track, found.clip)) {
        set({ notice: '转场只能放在视频轨上两个相连片段的拼接处' });
        return;
      }
      withClip(clipId, (_track, clip) => {
        clip.transition = { kind, duration: DEFAULT_TRANSITION_DURATION };
      });
      set({ notice: `已设置转场：${transitionName(kind)}` });
    },

    setTransitionDuration: (clipId, duration) => {
      const found = findClip(get().project, clipId);
      if (!found || !found.clip.transition) return;
      const next = Math.max(0.1, Math.min(3, Number(duration) || DEFAULT_TRANSITION_DURATION));
      withClip(clipId, (_track, clip) => {
        if (clip.transition) clip.transition = { ...clip.transition, duration: next };
      });
    },

    markSourceSilent: (source) => {
      const draft: Project = structuredClone(get().project);
      let changed = false;
      for (const track of draft.tracks) {
        for (const clip of track.clips) {
          if (clip.source === source && clip.hasAudio) {
            clip.hasAudio = false;
            changed = true;
          }
        }
      }
      if (changed) commit(draft);
    },

    relinkClips: (clipIds, asset) => {
      if (!clipIds.length) return;
      const ids = new Set(clipIds);
      const draft: Project = structuredClone(get().project);
      let changed = false;
      for (const track of draft.tracks) {
        for (const clip of track.clips) {
          if (!ids.has(clip.id) || clip.kind === 'text' || clip.kind === 'color') continue;
          clip.source = asset.path;
          clip.missing = false;
          if (asset.duration > 0) clip.sourceDuration = asset.duration;
          if (clip.kind === 'audio') {
            clip.hasAudio = true;
          } else {
            clip.hasAudio = clip.hasAudio && asset.hasAudio;
          }
          if ((clip.kind === 'video' || clip.kind === 'audio') && clip.sourceDuration > 0) {
            const speed = Math.max(0.25, clip.speed || 1);
            clip.inPoint = Math.min(
              clip.inPoint,
              Math.max(0, clip.sourceDuration - MIN_CLIP_DURATION * speed),
            );
            const outPoint = Math.max(
              clip.inPoint + MIN_CLIP_DURATION * speed,
              Math.min(clip.outPoint, clip.sourceDuration),
            );
            clip.outPoint = outPoint;
            clip.duration = (outPoint - clip.inPoint) / speed;
          }
          changed = true;
        }
      }
      if (changed) {
        commit(draft);
        set({ notice: '已重新链接素材' });
      }
    },

    setRecovery: (snapshot) => set({ recovery: snapshot }),

    recoverAutosave: () => {
      const snapshot = get().recovery;
      if (!snapshot) return;
      cancelAutosaveTimer();
      const project: Project = {
        ...structuredClone(snapshot.project),
        name: `${snapshot.project.name.replace(/（恢复）$/, '')}（恢复）`,
        modified: true,
      };
      set({
        project,
        filePath: null,
        packMedia: snapshot.packMedia,
        playhead: 0,
        playing: false,
        selection: [],
        selectedTrackId: project.tracks[0]?.id ?? null,
        past: [],
        future: [],
        recovery: null,
        dialog: null,
        notice: '已恢复自动保存的工程，请另存为新的工程文件',
      });
      clearAutosave();
      scheduleAutosave();
    },

    discardAutosave: () => {
      cancelAutosaveTimer();
      clearAutosave();
      set({ recovery: null, dialog: null });
    },

    flushAutosave: () => {
      cancelAutosaveTimer();
      const state = get();
      if (!state.settings.autosave) return;
      if (!state.project.modified) {
        clearAutosave();
        return;
      }
      writeAutosave({
        savedAt: Date.now(),
        filePath: state.filePath,
        packMedia: state.packMedia,
        project: structuredClone(state.project),
      });
    },

    undo: () => {
      const { past, project, future } = get();
      if (!past.length) return;
      const previous = past[past.length - 1];
      set({
        project: previous,
        past: past.slice(0, -1),
        future: [project, ...future].slice(0, HISTORY_LIMIT),
        playing: false,
        selection: [],
      });
      scheduleAutosave();
    },

    redo: () => {
      const { future, project, past } = get();
      if (!future.length) return;
      const next = future[0];
      set({
        project: next,
        future: future.slice(1),
        past: [...past, project].slice(-HISTORY_LIMIT),
        playing: false,
        selection: [],
      });
      scheduleAutosave();
    },

    setTheme: (theme) => {
      const settings: Settings = { ...get().settings, theme };
      saveSettings(settings);
      applyTheme(theme);
      set({ settings });
    },

    setSetting: (key, value) => {
      const settings: Settings = { ...get().settings, [key]: value };
      saveSettings(settings);
      if (key === 'theme') applyTheme(value as Settings['theme']);
      if (key === 'autosave' && value === false) {
        cancelAutosaveTimer();
        clearAutosave();
      }
      set({ settings });
    },

    openDialog: (dialog) => set({ dialog }),
    closeDialog: () => set({ dialog: null }),
    setSplitAudioCandidates: (assets) => set({ splitAudioCandidates: assets }),
    setNotice: (notice) => set({ notice }),
    setBusy: (busy) => set({ busy }),
  };
});

/** 拖拽落点换算成时间 */
export function timeFromX(x: number, zoom: number, scrollLeft = 0): number {
  return Math.max(0, (x + scrollLeft) / zoom);
}

/** 供外部读取当前吸附参考点（含播放头） */
export function collectReferences(track: Track, playhead: number, ignoreId?: string): number[] {
  return [...trackReferences(track, ignoreId), playhead];
}

export function selectedClip(state: AppState): Clip | null {
  const id = state.selection[state.selection.length - 1];
  if (!id) return null;
  return findClip(state.project, id)?.clip ?? null;
}

export { clipDuration, clipEnd, projectDuration };
