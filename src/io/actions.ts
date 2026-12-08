/** 高层动作：把对话框、工程读写、素材导入串成界面可直接调用的流程。 */

import { useAppStore } from '@/store';
import type { MediaAsset } from '@/types';
import { importBrowserFiles, importMediaFiles } from '@/media/library';
import { baseName, isNative, onNativeDrop, onNativeOpenProject, pickMediaPath, pickMediaPaths, pickOpenProjectPath, stripExtension, takeStartupFile } from './native';
import { openProject, saveProject } from './okvideo';
import { readAutosave } from './autosave';

function report(message: string): void {
  useAppStore.getState().setNotice(message);
}

/** 打开/新建工程前确认丢弃当前未保存修改 */
export function confirmDiscardChanges(): boolean {
  const state = useAppStore.getState();
  if (!state.project.modified) return true;
  return window.confirm('当前工程还没保存，继续会丢失这些修改，确定吗？');
}

/** 导入完成后，如含音轨视频则询问是否分离音频 */
function promptAudioSplit(assets: MediaAsset[]): void {
  const store = useAppStore.getState();
  const candidates = assets.filter((asset) => asset.kind === 'video' && asset.hasAudio);
  if (!isNative() || !store.settings.askSplitAudio || !candidates.length) return;
  store.setSplitAudioCandidates(candidates);
  store.openDialog('splitAudio');
}

/** 打开工程：解压 / 解析 → 载入 store → 回填素材库 */
export async function openProjectFile(path: string): Promise<void> {
  const store = useAppStore.getState();
  store.setBusy('正在打开工程…');
  try {
    const loaded = await openProject(path);
    store.setLoadedProject(loaded);
    if (loaded.missing && loaded.missing > 0) {
      report(`工程已打开，但有 ${loaded.missing} 个素材找不到，相关片段显示为缺失块`);
    } else {
      report(`已打开「${loaded.project.name}」`);
    }
    await refreshAssetsFromProject();
  } catch (error) {
    report(`打开失败：${(error as Error).message}`);
  } finally {
    useAppStore.getState().setBusy(null);
  }
}

export async function openProjectDialog(): Promise<void> {
  if (!isNative()) {
    report('浏览器预览模式不支持打开本地工程，请使用桌面版');
    return;
  }
  if (!confirmDiscardChanges()) return;
  const path = await pickOpenProjectPath();
  if (path) await openProjectFile(path);
}

/** 把工程里用到的素材回填到素材库，方便继续拖拽复用 */
export async function refreshAssetsFromProject(): Promise<void> {
  const { project, assets } = useAppStore.getState();
  const known = new Set(assets.map((asset) => asset.path));
  const paths = project.tracks
    .flatMap((track) => track.clips.map((clip) => clip.source))
    .filter((source) => source && !known.has(source));
  if (!paths.length) return;

  const unique = Array.from(new Set(paths)).slice(0, 40);
  try {
    const { assets: imported } = await importMediaFiles(unique);
    useAppStore.getState().setAssets([...useAppStore.getState().assets, ...imported]);
  } catch {
    // 回填失败不影响剪辑
  }
}

/** 保存到指定路径；调用前已由对话框选定路径与「包含素材」 */
export async function saveProjectTo(path: string, packMedia: boolean): Promise<boolean> {
  const store = useAppStore.getState();
  store.setBusy(packMedia ? '正在打包工程…' : '正在保存工程…');
  try {
    await saveProject(path, store.project, packMedia, (message) => store.setBusy(message));
    useAppStore.getState().markSaved(path, packMedia);
    report(`已保存到 ${baseName(path)}`);
    return true;
  } catch (error) {
    report(`保存失败：${(error as Error).message}`);
    return false;
  } finally {
    useAppStore.getState().setBusy(null);
  }
}

/** 导入媒体：桌面版走系统对话框，浏览器版走 <input type=file> */
export async function importMediaDialog(): Promise<void> {
  const store = useAppStore.getState();

  if (!isNative()) {
    report('浏览器预览模式请用「导入」按钮选择本地文件');
    return;
  }

  const paths = await pickMediaPaths();
  if (!paths.length) return;

  store.setBusy('正在读取素材…');
  try {
    const { assets, failures } = await importMediaFiles(paths);
    if (assets.length) {
      useAppStore.getState().setAssets([...useAppStore.getState().assets, ...assets]);
    }
    const message = [
      assets.length ? `已导入 ${assets.length} 个素材` : '',
      failures.length ? `${failures.length} 个失败：${failures[0]}` : '',
    ]
      .filter(Boolean)
      .join('；');
    report(message || '没有可导入的素材');
    promptAudioSplit(assets);
  } catch (error) {
    report(`导入失败：${(error as Error).message}`);
  } finally {
    useAppStore.getState().setBusy(null);
  }
}

export async function importBrowserMedia(files: File[]): Promise<void> {
  const store = useAppStore.getState();
  store.setBusy('正在读取素材…');
  try {
    const assets = await importBrowserFiles(files);
    if (assets.length) {
      useAppStore.getState().setAssets([...useAppStore.getState().assets, ...assets]);
      store.setNotice(`已导入 ${assets.length} 个素材`);
    }
  } finally {
    useAppStore.getState().setBusy(null);
  }
}

/** 拖放：工程文件直接打开，其余按素材导入 */
export async function importDroppedPaths(paths: string[]): Promise<void> {
  const projectPath = paths.find((path) => path.toLowerCase().endsWith('.okvideo'));
  if (projectPath) {
    if (!confirmDiscardChanges()) return;
    await openProjectFile(projectPath);
    return;
  }
  if (!paths.length) return;

  const store = useAppStore.getState();
  store.setBusy('正在读取素材…');
  try {
    const { assets, failures } = await importMediaFiles(paths);
    if (assets.length) {
      useAppStore.getState().setAssets([...useAppStore.getState().assets, ...assets]);
      store.setNotice(`已拖入 ${assets.length} 个素材`);
      promptAudioSplit(assets);
    } else if (failures.length) {
      store.setNotice(failures[0]);
    }
  } finally {
    useAppStore.getState().setBusy(null);
  }
}

/** 选择替换文件并把一组缺失片段重新链接到它 */
export async function relinkClips(clipIds: string[]): Promise<void> {
  const store = useAppStore.getState();
  if (!isNative()) {
    report('浏览器预览模式无法重新链接本地素材，请使用桌面版');
    return;
  }
  if (!clipIds.length) return;

  const path = await pickMediaPath();
  if (!path) return;

  store.setBusy('正在读取替换素材…');
  try {
    const { assets, failures } = await importMediaFiles([path]);
    if (!assets.length) {
      report(failures[0] ?? '无法读取这个素材');
      return;
    }
    const asset = assets[0];
    const known = useAppStore
      .getState()
      .assets.some((item) => item.path.toLowerCase() === asset.path.toLowerCase());
    if (!known) {
      useAppStore.getState().setAssets([...useAppStore.getState().assets, asset]);
    }
    useAppStore.getState().relinkClips(clipIds, asset);
  } catch (error) {
    report(`重新链接失败：${(error as Error).message}`);
  } finally {
    useAppStore.getState().setBusy(null);
  }
}

/** 启动时检查是否有上次未保存的自动保存快照 */
export function checkAutosaveForRecovery(): void {
  const snapshot = readAutosave();
  if (!snapshot) return;
  // 空工程没有恢复价值
  const hasContent = snapshot.project.tracks.some((track) => track.clips.length > 0);
  if (!hasContent) return;
  const store = useAppStore.getState();
  store.setRecovery(snapshot);
  store.openDialog('recover');
}

/** 恢复自动保存，并把工程用到的素材回填到素材库 */
export async function recoverAutosaveProject(): Promise<void> {
  useAppStore.getState().recoverAutosave();
  await refreshAssetsFromProject();
}

/** 建议的工程文件名 */
export function suggestedProjectName(): string {
  const name = useAppStore.getState().project.name;
  return `${stripExtension(name) || '未命名工程'}.okvideo`;
}

/** 原生集成：启动参数、双击打开、拖放。返回清理函数 */
export async function installNativeIntegration(): Promise<() => void> {
  if (!isNative()) return () => {};
  const disposers: (() => void)[] = [];

  const startup = await takeStartupFile();
  if (startup) await openProjectFile(startup);

  disposers.push(await onNativeOpenProject((path) => {
    if (confirmDiscardChanges()) void openProjectFile(path);
  }));
  disposers.push(await onNativeDrop((paths) => void importDroppedPaths(paths)));
  return () => disposers.forEach((dispose) => dispose());
}
