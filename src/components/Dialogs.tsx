/**
 * 全部弹框：新建工程、保存工程（含「包含素材」勾选）、导出、片段属性、
 * 设置、快捷键、关于。统一由 DialogHost 按 store 里的 dialog 字段挂载。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { BlendMode, Clip, ClipFilter, ClipKeyframe, ClipText, ClipVolumeKeyframe, CurvePoint, ExportFormat, ExportOptions, LoadedProject, TrackType, VideoEncoder, WatermarkPosition } from '@/types';
import { ModalDialog } from './ModalDialog';
import { NumberInput } from './NumberInput';
import { Icon, Logo } from './Icons';
import styles from './Dialogs.module.css';
import { useAppStore } from '@/store';
import { findClip, clipDuration, projectDuration, selectBatchReplaceable } from '@/timeline/ops';
import { easedRatio } from '@/timeline/keyframes';
import {
  applyAnimation,
  ANIMATION_COMBOS,
  comboFor,
  type EntrancePreset,
  type ExitPreset,
  type ComboPreset,
} from '@/timeline/animation';
import {
  saveProjectTo,
  suggestedProjectName,
  relinkClips,
  replaceClipOne,
  recoverAutosaveProject,
  confirmDiscardChanges,
  openProjectFile,
  openProjectDialog,
  saveVersionCopy,
} from '@/io/actions';
import { readRecent, type RecentProject } from '@/io/recent';
import { readVersions, removeVersion, clearVersions, type ProjectVersion } from '@/io/versionHistory';
import { baseName, cancelFfmpeg, clearMediaCache, defaultExportPath, isNative, openProjectPage, pickDirectoryPath, pickLutPath, pickMediaPath, pickMediaPaths, pickSavePath, pickVideoPaths, runFfmpeg, stripExtension } from '@/io/native';
import { resolveToolchain } from '@/io/tools';
import { extractAudioFromVideos } from '@/media/splitAudio';
import { loadWaveform } from '@/media/waveform';
import { formatDuration } from '@/utils/time';
import { defaultAudioFilter, defaultChromaKey, defaultCurves, defaultTransform } from '@/constants';
import { readPresets, upsertPreset, removePreset, type FilterPreset } from '@/io/filterPresets';
import { mergeVideos } from '@/export/mergeMedia';
import { convertMedia, CONVERT_FORMATS, type ConvertFormat } from '@/export/convertMedia';
import { thumbMedia } from '@/export/thumbMedia';
import type { ExportTask } from '@/export/queue';
import { summarizeProject } from '@/timeline/history';

export function DialogHost() {
  const dialog = useAppStore((state) => state.dialog);
  const close = useAppStore((state) => state.closeDialog);

  switch (dialog) {
    case 'new':
      return <NewProjectDialog onClose={close} />;
    case 'project':
      return <ProjectSettingsDialog onClose={close} />;
    case 'save':
      return <SaveProjectDialog onClose={close} />;
    case 'export':
      return <ExportDialog onClose={close} />;
    case 'mixer':
      return <MixerDialog onClose={close} />;
    case 'properties':
      return <ClipPropertiesDialog onClose={close} />;
    case 'subtitles':
      return <SubtitleListDialog onClose={close} />;
    case 'settings':
      return <SettingsDialog onClose={close} />;
    case 'shortcuts':
      return <ShortcutsDialog onClose={close} />;
    case 'about':
      return <AboutDialog onClose={close} />;
    case 'splitAudio':
      return <SplitAudioDialog onClose={close} />;
    case 'relink':
      return <RelinkDialog onClose={close} />;
    case 'batchReplace':
      return <BatchReplaceDialog onClose={close} />;
    case 'recover':
      return <RecoveryDialog onClose={close} />;
    case 'merge':
      return <MergeDialog onClose={close} />;
    case 'convert':
      return <ConvertDialog onClose={close} />;
    case 'thumb':
      return <ThumbDialog onClose={close} />;
    case 'queue':
      return <QueueDialog onClose={close} />;
    case 'history':
      return <HistoryDialog onClose={close} />;
    case 'welcome':
      return <WelcomeDialog onClose={close} />;
    case 'version':
      return <VersionHistoryDialog onClose={close} />;
    default:
      return null;
  }
}

function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('未命名工程');
  const [preset, setPreset] = useState('1080p');
  const [width, setWidth] = useState(1920);
  const [height, setHeight] = useState(1080);
  const [fps, setFps] = useState(30);

  const presets = [
    { id: '1080p', label: '1080p · 1920×1080', width: 1920, height: 1080 },
    { id: '720p', label: '720p · 1280×720', width: 1280, height: 720 },
    { id: 'vertical', label: '竖屏 · 1080×1920', width: 1080, height: 1920 },
    { id: '4k', label: '4K · 3840×2160', width: 3840, height: 2160 },
  ];

  return (
    <ModalDialog
      title="新建工程"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={styles.button} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className={styles.primary}
            onClick={() => {
              if (!confirmDiscardChanges()) return;
              useAppStore.getState().newProject({
                name: name.trim() || '未命名工程',
                width: Math.max(2, Math.round(width / 2) * 2),
                height: Math.max(2, Math.round(height / 2) * 2),
                fps,
              });
              onClose();
            }}
          >
            创建
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <div className={styles.row}>
          <span className={styles.label}>工程名称</span>
          <input className={styles.field} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className={styles.row}>
          <span className={styles.label}>画幅</span>
          <select
            className={styles.select}
            value={preset}
            onChange={(event) => {
              setPreset(event.target.value);
              const item = presets.find((entry) => entry.id === event.target.value);
              if (item) {
                setWidth(item.width);
                setHeight(item.height);
              }
            }}
          >
            {presets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
            <option value="custom">自定义</option>
          </select>
        </div>
        <div className={styles.grid2}>
          <div className={styles.row}>
            <span className={styles.label}>宽</span>
            <NumberInput
              className={styles.field}
              value={width}
              min={16}
              onChange={(n) => {
                setPreset('custom');
                setWidth(n);
              }}
            />
          </div>
          <div className={styles.row}>
            <span className={styles.label}>高</span>
            <NumberInput
              className={styles.field}
              value={height}
              min={16}
              onChange={(n) => {
                setPreset('custom');
                setHeight(n);
              }}
            />
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>帧率</span>
          <select className={styles.select} value={fps} onChange={(event) => setFps(Number(event.target.value))}>
            {[24, 25, 30, 50, 60].map((value) => (
              <option key={value} value={value}>
                {value} fps
              </option>
            ))}
          </select>
        </div>
        <p className={styles.hint}>
          宽高会自动取偶数，避免 H.264 编码要求。新建会清空当前时间线与素材库。
        </p>
      </div>
    </ModalDialog>
  );
}

function ProjectSettingsDialog({ onClose }: { onClose: () => void }) {
  const project = useAppStore((state) => state.project);
  const [name, setName] = useState(project.name);
  const [width, setWidth] = useState(project.width);
  const [height, setHeight] = useState(project.height);
  const [fps, setFps] = useState(project.fps);

  return (
    <ModalDialog
      title="项目设置"
      width={560}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={styles.button} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className={styles.primary}
            onClick={() => {
              useAppStore.getState().updateProjectSettings({ name, width, height, fps });
              onClose();
            }}
          >
            应用
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <div className={styles.row}>
          <span className={styles.label}>工程名称</span>
          <input className={styles.field} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className={styles.grid2}>
          <div className={styles.row}>
            <span className={styles.label}>宽</span>
            <NumberInput
              className={styles.field}
              value={width}
              min={16}
              onChange={setWidth}
            />
          </div>
          <div className={styles.row}>
            <span className={styles.label}>高</span>
            <NumberInput
              className={styles.field}
              value={height}
              min={16}
              onChange={setHeight}
            />
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>帧率</span>
          <select className={styles.select} value={fps} onChange={(event) => setFps(Number(event.target.value))}>
            {[project.fps, 24, 25, 30, 50, 60]
              .filter((value, index, list) => list.indexOf(value) === index)
              .map((value) => (
                <option key={value} value={value}>
                  {value} fps
                </option>
              ))}
          </select>
        </div>
        <p className={styles.hint}>
          宽高会自动取偶数。已有片段的位置、缩放和关键帧保留原数值，不会按新画布自动缩放；建议在正式剪辑前确定画幅。
        </p>
      </div>
    </ModalDialog>
  );
}

function SaveProjectDialog({ onClose }: { onClose: () => void }) {
  const filePath = useAppStore((state) => state.filePath);
  const packMediaSaved = useAppStore((state) => state.packMedia);
  const [path, setPath] = useState(filePath ?? '');
  const [packMedia, setPackMedia] = useState(packMediaSaved);
  const [saving, setSaving] = useState(false);

  const choosePath = async () => {
    if (!isNative()) {
      useAppStore.getState().setNotice('浏览器预览模式不支持保存到本地，请使用桌面版');
      return;
    }
    const picked = await pickSavePath(suggestedProjectName(), [
      { name: 'OkVideo 工程', extensions: ['okvideo'] },
    ]);
    if (picked) setPath(picked);
  };

  const save = async () => {
    if (!path) {
      useAppStore.getState().setNotice('先选择保存位置');
      return;
    }
    setSaving(true);
    const ok = await saveProjectTo(path, packMedia);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <ModalDialog
      title="保存工程"
      width={520}
      blocking={saving}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={styles.button} onClick={onClose} disabled={saving}>
            取消
          </button>
          <button type="button" className={styles.primary} onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <div className={styles.row}>
          <span className={styles.label}>保存位置</span>
          <input className={styles.field} value={path} readOnly placeholder="选择一个 .okvideo 文件" />
          <button type="button" className={styles.button} onClick={() => void choosePath()}>
            浏览…
          </button>
        </div>

        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={packMedia}
            onChange={(event) => setPackMedia(event.target.checked)}
          />
          <span className={styles.checkText}>
            包含素材（把素材一起打进工程文件）
            <span>
              不勾选时压缩包里只有 project.json，记录素材路径与全部剪辑参数，工程体积小；
              勾选后素材会放进 media/ 目录，拷贝到其他电脑也能直接打开。
            </span>
          </span>
        </label>

        <p className={styles.hint}>
          `.okvideo` 是 zip 压缩包：`project.json` 保存轨道、片段、剪辑点、转场、滤镜、字幕与特效参数。
        </p>
      </div>
    </ModalDialog>
  );
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

const QUALITY_PRESETS = [
  { id: 'high', label: '高质量 · CRF 18 / Slow / 256k', crf: 18, preset: 'slow' as const, audio: 256 },
  { id: 'balanced', label: '标准 · CRF 20 / Medium / 192k', crf: 20, preset: 'medium' as const, audio: 192 },
  { id: 'small', label: '压缩优先 · CRF 26 / Veryfast / 128k', crf: 26, preset: 'veryfast' as const, audio: 128 },
];

type EncoderPreset = 'ultrafast' | 'veryfast' | 'fast' | 'medium' | 'slow' | 'veryslow';

/** 平台一键模板：把画幅、帧率、画质与音频码率打包成一条预设；null 表示不联动该项 */
const PLATFORM_PRESETS: Array<{
  id: string;
  label: string;
  resolution: string | null;
  fps: number | null;
  crf: number | null;
  preset: EncoderPreset | null;
  audio: number | null;
}> = [
  { id: 'none', label: '自定义（不套用平台模板）', resolution: null, fps: null, crf: null, preset: null, audio: null },
  { id: 'douyin', label: '抖音 / 视频号 · 竖屏 1080×1920 · 30fps', resolution: 'vertical', fps: 30, crf: 20, preset: 'medium', audio: 192 },
  { id: 'bilibili', label: 'B站 · 横屏 1080p · 30fps', resolution: '1080', fps: 30, crf: 18, preset: 'slow', audio: 256 },
  { id: 'xiaohongshu', label: '小红书 · 方形 1080×1080 · 30fps', resolution: 'square', fps: 30, crf: 20, preset: 'medium', audio: 192 },
  { id: 'web', label: '通用横屏 · 1080p · 25fps', resolution: '1080', fps: 25, crf: 20, preset: 'medium', audio: 192 },
];

function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useAppStore((state) => state.project);
  const [format, setFormat] = useState<ExportFormat>('mp4');
  const [resolution, setResolution] = useState('project');
  const [fps, setFps] = useState(project.fps);
  const [qualityPreset, setQualityPreset] = useState('balanced');
  const [platform, setPlatform] = useState('none');
  const [crf, setCrf] = useState(20);
  const [encoderPreset, setEncoderPreset] = useState<'ultrafast' | 'veryfast' | 'fast' | 'medium' | 'slow' | 'veryslow'>('medium');
  const [audioBitrate, setAudioBitrate] = useState(192);
  const [encoder, setEncoder] = useState<VideoEncoder>('x264');
  const [rateControl, setRateControl] = useState<'crf' | 'cbr'>('crf');
  const [targetBitrate, setTargetBitrate] = useState(5000);
  const [twoPass, setTwoPass] = useState(false);
  const [proresProfile, setProresProfile] = useState(3);
  const [wmPath, setWmPath] = useState('');
  const [wmPosition, setWmPosition] = useState<WatermarkPosition>('bottom-right');
  const [wmScale, setWmScale] = useState(0.15);
  const [wmOpacity, setWmOpacity] = useState(0.8);
  const [coverEnabled, setCoverEnabled] = useState(false);
  const [coverAt, setCoverAt] = useState(0);
  const [encoders, setEncoders] = useState<VideoEncoder[]>(['x264']);
  const [gifStart, setGifStart] = useState(0);
  const [gifEnd, setGifEnd] = useState(() => Math.round(projectDuration(project) * 10) / 10);
  const [gifLoop, setGifLoop] = useState(0);
  const [path, setPath] = useState('');
  const [batch, setBatch] = useState(false);
  const [batchDir, setBatchDir] = useState('');
  const [batchTargets, setBatchTargets] = useState<string[]>(['1080', 'vertical']);
  const cancelRef = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [log, setLog] = useState('');

  const options = useMemo(
    () => [
      { id: 'project', label: `跟随工程 · ${project.width}×${project.height}`, width: project.width, height: project.height },
      { id: '1080', label: '1080p · 1920×1080', width: 1920, height: 1080 },
      { id: '720', label: '720p · 1280×720', width: 1280, height: 720 },
      { id: 'vertical', label: '竖屏 / 短视频 · 1080×1920', width: 1080, height: 1920 },
      { id: 'square', label: '方形 · 1080×1080', width: 1080, height: 1080 },
      { id: '4k', label: '4K · 3840×2160', width: 3840, height: 2160 },
    ],
    [project.width, project.height],
  );

  useEffect(() => {
    if (!isNative()) return;
    let active = true;
    void (async () => {
      const suggested = await defaultExportPath(`${project.name || '成片'}.mp4`);
      if (active && suggested) setPath((current) => current || suggested);
    })();
    return () => {
      active = false;
    };
  }, [project.name]);

  useEffect(() => {
    if (!isNative()) return;
    let active = true;
    void (async () => {
      try {
        const tool = await resolveToolchain();
        const result = await runFfmpeg(tool.ffmpeg, ['-hide_banner', '-encoders']);
        if (!active || result.code !== 0) return;
        const next: VideoEncoder[] = ['x264'];
        const candidates: Array<[string, VideoEncoder]> = [
          ['libx265', 'hevc'],
          ['prores_ks', 'prores'],
          ['h264_nvenc', 'nvenc'],
          ['h264_qsv', 'qsv'],
          ['h264_amf', 'amf'],
        ];
        for (const [codec, id] of candidates) {
          if (!result.log.includes(codec)) continue;
          const probe = await runFfmpeg(tool.ffmpeg, [
            '-y',
            '-f',
            'lavfi',
            '-i',
            'color=c=black:s=64x64:d=0.1',
            '-frames:v',
            '1',
            '-c:v',
            codec,
            '-f',
            'null',
            '-',
          ]);
          if (!active) return;
          if (probe.code === 0) next.push(id);
        }
        setEncoders(next);
      } catch {
        // 检测失败时只保留 CPU 编码
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const applyPlatform = (id: string) => {
    setPlatform(id);
    const item = PLATFORM_PRESETS.find((entry) => entry.id === id);
    if (!item) return;
    if (item.resolution) setResolution(item.resolution);
    if (item.fps) setFps(item.fps);
    if (item.crf !== null) setCrf(item.crf);
    if (item.preset) setEncoderPreset(item.preset);
    if (item.audio !== null) setAudioBitrate(item.audio);
    // 模板覆盖了画质参数，质量下拉回到「自定义」避免回显冲突
    if (item.crf !== null) setQualityPreset('custom');
  };

  const choosePath = async () => {
    if (!isNative()) {
      useAppStore.getState().setNotice('浏览器预览模式不支持导出，请使用桌面版');
      return;
    }
    const extension = format === 'gif' ? 'gif' : format === 'wav' ? 'wav' : format === 'mp3' ? 'mp3' : format;
    const filter =
      format === 'mp4'
        ? { name: 'MP4 视频', extensions: ['mp4'] }
        : format === 'mov'
          ? { name: 'MOV 视频', extensions: ['mov'] }
          : format === 'mkv'
            ? { name: 'MKV 视频', extensions: ['mkv'] }
            : format === 'webm'
              ? { name: 'WebM 视频', extensions: ['webm'] }
              : format === 'gif'
              ? { name: 'GIF 动图', extensions: ['gif'] }
              : format === 'wav'
                ? { name: 'WAV 音频', extensions: ['wav'] }
                : format === 'flac'
                  ? { name: 'FLAC 音频', extensions: ['flac'] }
                  : { name: 'MP3 音频', extensions: ['mp3'] };
    const picked = await pickSavePath(`${project.name || '成片'}.${extension}`, [filter]);
    if (picked) setPath(picked);
  };

  const chooseDir = async () => {
    if (!isNative()) {
      useAppStore.getState().setNotice('浏览器预览模式不支持导出，请使用桌面版');
      return;
    }
    const picked = await pickDirectoryPath();
    if (picked) setBatchDir(picked);
  };

  const videoFormat = format === 'mp4' || format === 'mov' || format === 'mkv' || format === 'webm';

  const watermarkOptions = () =>
    wmPath.trim()
      ? {
          watermark: {
            path: wmPath.trim(),
            position: wmPosition,
            scale: Math.max(0.05, Math.min(0.5, wmScale)),
            opacity: Math.max(0.1, Math.min(1, wmOpacity)),
          },
        }
      : {};

  const coverOptions = () =>
    coverEnabled
      ? { cover: { enabled: true, at: Math.max(0, Math.min(projectDuration(project), Number(coverAt) || 0)) } }
      : {};

  const chooseWatermark = async () => {
    if (!isNative()) {
      useAppStore.getState().setNotice('浏览器预览模式不支持选择水印，请使用桌面版');
      return;
    }
    const picked = await pickMediaPath();
    if (picked) setWmPath(picked);
  };

  const qualityOptions = () => ({
    crf: Math.max(12, Math.min(35, crf)),
    preset: encoderPreset,
    audioBitrate: Math.max(64, Math.min(320, audioBitrate)),
    // ProRes 仅封装 MOV；落在其它容器时回退 x264
    encoder: format === 'mov' ? encoder : encoder === 'prores' ? 'x264' : encoder,
    rateControl,
    targetBitrate: Math.max(200, Math.min(20000, targetBitrate)),
    twoPass,
    proresProfile: Math.max(0, Math.min(5, Math.round(proresProfile))),
  });

  const enqueueToQueue = () => {
    if (batch) {
      setLog('批量画幅请直接开始导出；加入队列仅支持单任务');
      return;
    }
    if (!path) {
      setLog('先选择导出位置');
      return;
    }
    const target = options.find((item) => item.id === resolution) ?? options[0];
    const taskOptions: ExportOptions = {
      format,
      width: even(target.width),
      height: even(target.height),
      fps,
      outputPath: path,
      ...(videoFormat ? { quality: qualityOptions() } : {}),
      ...(videoFormat ? watermarkOptions() : {}),
      ...(videoFormat ? coverOptions() : {}),
      ...(format === 'gif'
        ? {
            gif: {
              start: Math.max(0, Math.min(gifStart, gifEnd - 0.1)),
              end: Math.max(gifStart + 0.1, Math.min(gifEnd, projectDuration(project))),
              loop: gifLoop,
            },
          }
        : {}),
    };
    const store = useAppStore.getState();
    store.enqueueExport(project, taskOptions);
    store.openDialog('queue');
  };

  const start = async () => {
    if (batch) {
      const targets = options.filter((item) => batchTargets.includes(item.id));
      if (!batchDir) {
        setLog('先选择批量导出的输出文件夹');
        return;
      }
      if (targets.length === 0) {
        setLog('至少勾选一个输出画幅');
        return;
      }
      cancelRef.current = false;
      setExporting(true);
      setProgress(0);
      setLog('');
      const { exportProject } = await import('@/export/exportMedia');
      const totalJobs = targets.length;
      const baseName = (project.name || '成片').replace(/[\\/:*?"<>|]/g, '_');
      let done = 0;
      try {
        for (const [index, target] of targets.entries()) {
          if (cancelRef.current) break;
          const outputPath = `${batchDir.replace(/[\\/]$/, '')}\\${baseName}_${target.id}.mp4`;
          setStage(`队列 ${index + 1}/${totalJobs} · ${target.label}`);
          const result = await exportProject(
            project,
            {
              format: 'mp4',
              width: even(target.width),
              height: even(target.height),
              fps,
              outputPath,
              quality: qualityOptions(),
            },
            {
              onStage: (text) => setStage(`队列 ${index + 1}/${totalJobs} · ${target.label} · ${text}`),
              onProgress: (seconds, duration) => {
                const fraction = duration > 0 ? seconds / duration : 0;
                setProgress((done + fraction) / totalJobs);
              },
              isCancelled: () => cancelRef.current,
            },
          );
          if (!result.ok) {
            setStage('批量导出失败');
            setLog(`${target.label}：\n${result.log.split('\n').slice(-5).join('\n')}`);
            return;
          }
          done += 1;
          setProgress(done / totalJobs);
        }
        if (cancelRef.current) {
          setStage('已取消批量导出');
          return;
        }
        setStage(`批量导出完成 · ${done} 个文件`);
        useAppStore.getState().setNotice(`已导出 ${done} 个文件到 ${batchDir}`);
        onClose();
      } catch (error) {
        setStage('批量导出失败');
        setLog((error as Error).message);
      } finally {
        setExporting(false);
      }
      return;
    }

    if (!path) {
      setLog('先选择导出位置');
      return;
    }
    const target = options.find((item) => item.id === resolution) ?? options[0];
    cancelRef.current = false;
    setExporting(true);
    setProgress(0);
    setLog('');
    setStage('准备中…');
    try {
      const { exportProject } = await import('@/export/exportMedia');
      const result = await exportProject(
        project,
        {
          format,
          width: even(target.width),
          height: even(target.height),
          fps,
          outputPath: path,
          ...(videoFormat ? { quality: qualityOptions() } : {}),
          ...(videoFormat ? watermarkOptions() : {}),
          ...(videoFormat ? coverOptions() : {}),
          ...(format === 'gif'
            ? {
                gif: {
                  start: Math.max(0, Math.min(gifStart, gifEnd - 0.1)),
                  end: Math.max(gifStart + 0.1, Math.min(gifEnd, projectDuration(project))),
                  loop: gifLoop,
                },
              }
            : {}),
        },
        {
          onStage: setStage,
          onProgress: (seconds, total) => setProgress(total > 0 ? seconds / total : 0),
          isCancelled: () => cancelRef.current,
        },
      );
      if (result.ok) {
        setStage('导出完成');
        setProgress(1);
        useAppStore.getState().setNotice(`已导出到 ${path}`);
        onClose();
      } else {
        setStage('导出失败');
        setLog(result.log.split('\n').slice(-6).join('\n') || 'ffmpeg 返回了错误');
      }
    } catch (error) {
      setStage('导出失败');
      setLog((error as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <ModalDialog
      title="导出"
      width={600}
      blocking={exporting}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              if (exporting) {
                cancelRef.current = true;
                void cancelFfmpeg();
              } else {
                onClose();
              }
            }}
          >
            {exporting ? '取消导出' : '关闭'}
          </button>
          <button type="button" className={styles.button} onClick={enqueueToQueue} disabled={exporting}>
            加入队列
          </button>
          <button type="button" className={styles.primary} onClick={() => void start()} disabled={exporting}>
            {exporting ? '导出中…' : '开始导出'}
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <div className={styles.row}>
          <span className={styles.label}>格式</span>
          <div className={styles.segmented}>
            <button
              type="button"
              className={`${styles.segment} ${format === 'mp4' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('mp4');
                setPath((value) => value.replace(/\.(mp4|mov|mkv|webm|gif|mp3|wav|flac)$/i, '.mp4'));
              }}
            >
              MP4 视频
            </button>
            <button
              type="button"
              className={`${styles.segment} ${format === 'mov' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('mov');
                setPath((value) => value.replace(/\.(mp4|mov|mkv|webm|gif|mp3|wav|flac)$/i, '.mov'));
              }}
            >
              MOV 视频
            </button>
            <button
              type="button"
              className={`${styles.segment} ${format === 'mkv' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('mkv');
                setPath((value) => value.replace(/\.(mp4|mov|mkv|webm|gif|mp3|wav|flac)$/i, '.mkv'));
              }}
            >
              MKV 视频
            </button>
            <button
              type="button"
              className={`${styles.segment} ${format === 'webm' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('webm');
                setPath((value) => value.replace(/\.(mp4|mov|mkv|webm|gif|mp3|wav|flac)$/i, '.webm'));
              }}
            >
              WebM 视频
            </button>
            <button
              type="button"
              className={`${styles.segment} ${format === 'mp3' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('mp3');
                setBatch(false);
                setPath((value) => value.replace(/\.(mp4|gif|mp3|wav|flac)$/i, '.mp3'));
              }}
            >
              MP3 音频
            </button>
            <button
              type="button"
              className={`${styles.segment} ${format === 'wav' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('wav');
                setBatch(false);
                setPath((value) => value.replace(/\.(mp4|gif|mp3|wav|flac|flac)$/i, '.wav'));
              }}
            >
              WAV 音频
            </button>
            <button
              type="button"
              className={`${styles.segment} ${format === 'flac' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('flac');
                setBatch(false);
                setPath((value) => value.replace(/\.(mp4|gif|mp3|wav|flac|flac)$/i, '.flac'));
              }}
            >
              FLAC 无损
            </button>
            <button
              type="button"
              className={`${styles.segment} ${format === 'gif' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('gif');
                setBatch(false);
                setPath((value) => value.replace(/\.(mp4|gif|mp3|wav|flac)$/i, '.gif'));
              }}
            >
              GIF 动图
            </button>
          </div>
        </div>

        {videoFormat || format === 'gif' ? (
          <>
            <div className={styles.row}>
              <span className={styles.label}>平台模板</span>
              <select className={styles.select} value={platform} onChange={(event) => applyPlatform(event.target.value)}>
                {PLATFORM_PRESETS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>分辨率</span>
              <select
                className={styles.select}
                value={resolution}
                onChange={(event) => {
                  setResolution(event.target.value);
                  setPlatform('none');
                }}
              >
                {options.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>帧率</span>
              <select
                className={styles.select}
                value={fps}
                onChange={(event) => {
                  setFps(Number(event.target.value));
                  setPlatform('none');
                }}
              >
                {[project.fps, 24, 25, 30, 50, 60]
                  .filter((value, index, list) => list.indexOf(value) === index)
                  .map((value) => (
                    <option key={value} value={value}>
                      {value} fps
                    </option>
                  ))}
              </select>
            </div>
            {videoFormat ? (
              <>
                <div className={styles.row}>
                  <span className={styles.label}>质量</span>
                  <select
                    className={styles.select}
                    value={qualityPreset}
                    onChange={(event) => {
                      const id = event.target.value;
                      setQualityPreset(id);
                      setPlatform('none');
                      const item = QUALITY_PRESETS.find((entry) => entry.id === id);
                      if (item) {
                        setCrf(item.crf);
                        setEncoderPreset(item.preset);
                        setAudioBitrate(item.audio);
                      }
                    }}
                  >
                    {QUALITY_PRESETS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                    <option value="custom">自定义</option>
                  </select>
                </div>
                {format !== 'webm' ? (
                  <div className={styles.row}>
                    <span className={styles.label}>编码器</span>
                    <select
                      className={styles.select}
                      value={encoder}
                      onChange={(event) => setEncoder(event.target.value as VideoEncoder)}
                    >
                      {encoders
                        .filter((item) => !(item === 'prores' && format !== 'mov'))
                        .map((item) => (
                        <option key={item} value={item}>
                          {item === 'x264'
                            ? 'CPU · x264（兼容性最好）'
                            : item === 'hevc'
                              ? 'CPU · HEVC / x265（高压缩）'
                              : item === 'prores'
                                ? 'Apple ProRes HQ（后期剪辑，建议 MOV）'
                                : item === 'nvenc'
                                  ? 'NVIDIA NVENC（显卡加速）'
                                  : item === 'qsv'
                                    ? 'Intel Quick Sync（核显加速）'
                                    : 'AMD AMF（显卡加速）'}
                        </option>
                      ))}
                    </select>
                    <span className={styles.hint}>硬件编码更快，失败时请切回 CPU</span>
                  </div>
                ) : null}
                {encoder === 'prores' ? (
                  <div className={styles.row}>
                    <span className={styles.label}>ProRes 档位</span>
                    <select
                      className={styles.select}
                      value={proresProfile}
                      disabled={exporting}
                      onChange={(event) => setProresProfile(Number(event.target.value))}
                    >
                      <option value={0}>Proxy（代理 · 体积最小）</option>
                      <option value={1}>LT（轻量）</option>
                      <option value={2}>Normal（标准）</option>
                      <option value={3}>HQ（高质量）</option>
                      <option value={4}>4444（高色彩 · 4:4:4）</option>
                      <option value={5}>4444 XQ（极致质量 · 4:4:4）</option>
                    </select>
                  </div>
                ) : null}
                <div className={styles.row}>
                  <span className={styles.label}>水印</span>
                  <input
                    type="text"
                    className={styles.field}
                    placeholder="可选：透明 PNG 标识"
                    value={wmPath}
                    readOnly
                  />
                  <button type="button" className={styles.button} onClick={() => void chooseWatermark()}>
                    选择…
                  </button>
                  {wmPath ? (
                    <button type="button" className={styles.button} onClick={() => setWmPath('')}>
                      清除
                    </button>
                  ) : null}
                </div>
                {wmPath ? (
                  <>
                    <div className={styles.row}>
                      <span className={styles.label}>位置</span>
                      <select
                        className={styles.select}
                        value={wmPosition}
                        onChange={(event) => setWmPosition(event.target.value as WatermarkPosition)}
                      >
                        <option value="top-left">左上</option>
                        <option value="top-right">右上</option>
                        <option value="bottom-left">左下</option>
                        <option value="bottom-right">右下</option>
                      </select>
                    </div>
                    <div className={styles.row}>
                      <span className={styles.label}>大小</span>
                      <div className={styles.sliderRow} style={{ flex: 1 }}>
                        <input
                          type="range"
                          min={0.05}
                          max={0.5}
                          step={0.01}
                          value={wmScale}
                          onChange={(event) => setWmScale(Number(event.target.value))}
                        />
                        <span className={styles.valueBadge}>{Math.round(wmScale * 100)}%</span>
                      </div>
                    </div>
                    <div className={styles.row}>
                      <span className={styles.label}>不透明度</span>
                      <div className={styles.sliderRow} style={{ flex: 1 }}>
                        <input
                          type="range"
                          min={0.1}
                          max={1}
                          step={0.05}
                          value={wmOpacity}
                          onChange={(event) => setWmOpacity(Number(event.target.value))}
                        />
                        <span className={styles.valueBadge}>{Math.round(wmOpacity * 100)}%</span>
                      </div>
                    </div>
                  </>
                ) : null}
                <div className={styles.row}>
                  <span className={styles.label}>封面帧</span>
                  <label className={styles.hint}>
                    <input
                      type="checkbox"
                      checked={coverEnabled}
                      disabled={exporting}
                      onChange={(event) => setCoverEnabled(event.target.checked)}
                    />
                    随片导出一张封面 PNG（与成片同目录）
                  </label>
                  {coverEnabled ? (
                    <NumberInput
                      className={styles.field}
                      min={0}
                      step={0.1}
                      value={coverAt}
                      disabled={exporting}
                      onChange={setCoverAt}
                      placeholder="秒"
                    />
                  ) : null}
                </div>
                {qualityPreset === 'custom' ? (
                  <>
                    <div className={styles.row}>
                      <span className={styles.label}>码率模式</span>
                      <select
                        className={styles.select}
                        value={rateControl}
                        onChange={(event) => setRateControl(event.target.value as 'crf' | 'cbr')}
                      >
                        <option value="crf">质量优先 · CRF（按画质编码）</option>
                        <option value="cbr">定码率 · CBR（按目标码率编码）</option>
                      </select>
                    </div>
                    {rateControl === 'crf' ? (
                      <div className={styles.row}>
                        <span className={styles.label}>CRF</span>
                        <div className={styles.sliderRow} style={{ flex: 1 }}>
                          <input
                            type="range"
                            min={12}
                            max={35}
                            step={1}
                            value={crf}
                            onChange={(event) => {
                              setCrf(Number(event.target.value));
                              setPlatform('none');
                            }}
                          />
                          <span className={styles.valueBadge}>{crf}</span>
                        </div>
                      </div>
                    ) : (
                      <div className={styles.row}>
                        <span className={styles.label}>目标码率</span>
                        <div className={styles.sliderRow} style={{ flex: 1 }}>
                          <input
                            type="range"
                            min={500}
                            max={20000}
                            step={500}
                            value={targetBitrate}
                            onChange={(event) => setTargetBitrate(Number(event.target.value))}
                          />
                          <span className={styles.valueBadge}>{targetBitrate} kbps</span>
                        </div>
                      </div>
                    )}
                    {encoder === 'x264' || encoder === 'hevc' || format === 'webm' ? (
                      <div className={styles.row}>
                        <span className={styles.label}>二次编码</span>
                        <label className={styles.hint}>
                          <input
                            type="checkbox"
                            checked={twoPass}
                            disabled={exporting}
                            onChange={(event) => setTwoPass(event.target.checked)}
                          />
                          two-pass（先统计后编码，按目标码率两遍，体积更稳，耗时翻倍）
                        </label>
                      </div>
                    ) : null}
                    <div className={styles.grid2}>
                      <div className={styles.row}>
                        <span className={styles.label}>编码速度</span>
                        <select
                          className={styles.select}
                          value={encoderPreset}
                          onChange={(event) => {
                            setEncoderPreset(event.target.value as typeof encoderPreset);
                            setPlatform('none');
                          }}
                        >
                          {['ultrafast', 'veryfast', 'fast', 'medium', 'slow', 'veryslow'].map((value) => (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className={styles.row}>
                        <span className={styles.label}>音频</span>
                        <select
                          className={styles.select}
                          value={audioBitrate}
                          onChange={(event) => {
                            setAudioBitrate(Number(event.target.value));
                            setPlatform('none');
                          }}
                        >
                          {[64, 96, 128, 192, 256, 320].map((value) => (
                            <option key={value} value={value}>
                              {value} kbps
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </>
                ) : null}
                <p className={styles.hint}>CRF 越小画质越高、文件越大；Slow 编码更慢但同画质体积更小。</p>
                <div className={styles.row}>
                  <span className={styles.label}>批量队列</span>
                  <label className={styles.hint}>
                    <input
                      type="checkbox"
                      checked={batch}
                      onChange={(event) => setBatch(event.target.checked)}
                      disabled={exporting}
                    />
                    一次导出多个画幅
                  </label>
                </div>
                {batch ? (
                  <div className={styles.form}>
                    {options.map((item) => (
                      <label key={item.id} className={styles.hint}>
                        <input
                          type="checkbox"
                          checked={batchTargets.includes(item.id)}
                          disabled={exporting}
                          onChange={(event) =>
                            setBatchTargets((value) =>
                              event.target.checked
                                ? [...value, item.id]
                                : value.filter((id) => id !== item.id),
                            )
                          }
                        />
                        {item.label}
                      </label>
                    ))}
                    <div className={styles.row}>
                      <span className={styles.label}>输出文件夹</span>
                      <input className={styles.field} value={batchDir} readOnly placeholder="选择一个文件夹" />
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => void chooseDir()}
                        disabled={exporting}
                      >
                        浏览…
                      </button>
                    </div>
                    <p className={styles.hint}>
                      队列按勾选顺序逐条导出，文件名自动追加画幅标记；可随时取消，当前任务停止后不再继续。
                    </p>
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        ) : (
          <p className={styles.hint}>
            {format === 'wav'
              ? 'WAV 导出无损 PCM 立体声：'
              : format === 'flac'
                ? 'FLAC 导出无损压缩立体声：'
                : 'MP3 只导出混音后的音频：'}
            所有音频轨与带声音的视频片段都会混在一起。
          </p>
        )}

        {format === 'gif' ? (
          <>
            <div className={styles.row}>
              <span className={styles.label}>导出区间</span>
              <NumberInput
                className={`${styles.field} ${styles.numField}`}
                min={0}
                max={Math.round(projectDuration(project) * 10) / 10}
                step={0.1}
                value={gifStart}
                onChange={setGifStart}
              />
              <span className={styles.hint}>至</span>
              <NumberInput
                className={`${styles.field} ${styles.numField}`}
                min={0.1}
                max={Math.round(projectDuration(project) * 10) / 10}
                step={0.1}
                value={gifEnd}
                onChange={setGifEnd}
              />
              <span className={styles.hint}>秒</span>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>循环次数</span>
              <NumberInput
                className={`${styles.field} ${styles.numField}`}
                min={0}
                max={100}
                step={1}
                value={gifLoop}
                onChange={(n) => setGifLoop(Math.round(n))}
              />
              <span className={styles.hint}>0 表示无限循环</span>
            </div>
            <p className={styles.hint}>
              GIF 没有声音，建议选择 720p 以下并降低帧率；帧越多、颜色越丰富，文件越大。
            </p>
          </>
        ) : null}

        {batch ? null : (
          <div className={styles.row}>
            <span className={styles.label}>输出位置</span>
            <input
              className={styles.field}
              value={path}
              onChange={(event) => setPath(event.target.value)}
              placeholder="可直接填写完整路径，例如 D:\导出\成片.mp4"
            />
            <button type="button" className={styles.button} onClick={() => void choosePath()} disabled={exporting}>
              浏览…
            </button>
          </div>
        )}

        {stage ? (
          <div className={styles.form}>
            <div className={styles.stageText}>{stage}</div>
            <div className={styles.progressTrack}>
              <div className={styles.progressFill} style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          </div>
        ) : null}

        {log ? <pre className={styles.hint} style={{ whiteSpace: 'pre-wrap' }}>{log}</pre> : null}

        <p className={styles.hint}>
          导出使用安装包内置的 ffmpeg，无需另行安装。导出时长约 {Math.round(projectDuration(project))} 秒。
        </p>
      </div>
    </ModalDialog>
  );
}

function MixerDialog({ onClose }: { onClose: () => void }) {
  const project = useAppStore((state) => state.project);
  const [drafts, setDrafts] = useState(() =>
    project.tracks
      .filter(
        (track) =>
          track.type === 'audio' ||
          track.clips.some((clip) => clip.hasAudio && clip.kind !== 'text' && clip.kind !== 'image'),
      )
      .map((track) => ({
        id: track.id,
        name: track.name,
        volume: track.volume ?? 1,
        pan: track.pan ?? 0,
        muted: track.muted ?? false,
        solo: track.solo ?? false,
        ducking: track.ducking ?? false,
        duckLevel: track.duckLevel ?? 0.35,
        duckAttack: track.duckAttack ?? 0.15,
        duckRelease: track.duckRelease ?? 0.35,
        duckTriggers: [...(track.duckTriggers ?? [])],
      })),
  );

  const patch = (id: string, value: Partial<(typeof drafts)[number]>) =>
    setDrafts((list) => list.map((item) => (item.id === id ? { ...item, ...value } : item)));

  const apply = () => {
    useAppStore.getState().updateTracks(
      drafts.map((item) => ({
        trackId: item.id,
        patch: {
          volume: item.volume,
          pan: item.pan,
          muted: item.muted,
          solo: item.solo,
          ducking: item.ducking,
          duckLevel: item.duckLevel,
          duckAttack: item.duckAttack,
          duckRelease: item.duckRelease,
          duckTriggers: [...item.duckTriggers],
        },
      })),
    );
    useAppStore.getState().setNotice('混音设置已应用');
    onClose();
  };

  const triggerTracks = project.tracks.filter(
    (track) =>
      (track.type === 'video' || track.type === 'overlay') &&
      track.clips.some((clip) => clip.hasAudio && clip.kind !== 'image'),
  );

  const [levels, setLevels] = useState<Record<string, number>>({});
  const peaksRef = useRef<Map<string, number[]>>(new Map());
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (!clip.source || !clip.hasAudio || clip.kind === 'text' || clip.kind === 'image') continue;
        void loadWaveform(clip.source, clip.sourceDuration || clip.outPoint || 0).then((peaks) => {
          if (peaks) peaksRef.current.set(clip.source, peaks);
        });
      }
    }
  }, [project]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const state = useAppStore.getState();
      if (!state.playing) {
        setLevels((previous) => (Object.keys(previous).length ? {} : previous));
        return;
      }
      const soloActive = projectRef.current.tracks.some((track) => track.enabled && track.solo);
      const next: Record<string, number> = {};
      for (const draft of draftsRef.current) {
        const track = projectRef.current.tracks.find((item) => item.id === draft.id);
        if (!track) {
          next[draft.id] = 0;
          continue;
        }
        let peak = 0;
        for (const clip of track.clips) {
          if (state.playhead < clip.start || state.playhead >= clip.start + clip.duration) continue;
          const peaks = peaksRef.current.get(clip.source);
          if (!peaks) continue;
          const sourceLength = Math.max(0.01, clip.sourceDuration || clip.outPoint || 0);
          const sourceTime = Math.max(0, clip.inPoint + (state.playhead - clip.start) * clip.speed);
          const index = Math.min(
            peaks.length - 1,
            Math.floor(Math.min(0.999, sourceTime / sourceLength) * peaks.length),
          );
          peak = Math.max(peak, peaks[index] ?? 0);
        }
        const audible = !draft.muted && !(soloActive && !draft.solo);
        next[draft.id] = Math.min(1, peak * draft.volume) * (audible ? 1 : 0);
      }
      setLevels(next);
    }, 150);
    return () => window.clearInterval(timer);
  }, []);


  return (
    <ModalDialog
      title="混音台"
      width={620}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={styles.button}
            onClick={() =>
              setDrafts((list) =>
                list.map((item) => ({
                  ...item,
                  volume: 1,
                  pan: 0,
                  muted: false,
                  solo: false,
                  ducking: false,
                  duckLevel: 0.35,
                  duckAttack: 0.15,
                  duckRelease: 0.35,
                  duckTriggers: [],
                })),
              )
            }
          >
            重置
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className={styles.button} onClick={onClose}>
            取消
          </button>
          <button type="button" className={styles.primary} onClick={apply}>
            应用
          </button>
        </>
      }
    >
      {drafts.length ? (
        <div className={styles.mixer}>
          {drafts.map((track) => (
            <div key={track.id} className={styles.mixerTrack}>
              <div className={styles.mixerHead}>
                <span className={styles.mixerName} title={track.name}>
                  {track.name}
                </span>
                <div className={styles.mixerButtons}>
                  <button
                    type="button"
                    className={`${styles.mixerToggle} ${track.muted ? styles.mixerToggleOn : ''}`}
                    title="静音"
                    onClick={() => patch(track.id, { muted: !track.muted })}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={`${styles.mixerToggle} ${track.solo ? styles.mixerSoloOn : ''}`}
                    title="独奏"
                    onClick={() => patch(track.id, { solo: !track.solo })}
                  >
                    S
                  </button>
                </div>
              </div>
              <div className={styles.mixerMeterRow}>
                <span className={styles.mixerLabel}>电平</span>
                <div className={styles.mixerMeter}>
                  <div
                    className={styles.mixerMeterFill}
                    style={{ width: `${Math.round((levels[track.id] ?? 0) * 100)}%` }}
                  />
                </div>
                <span className={styles.valueBadge}>{Math.round((levels[track.id] ?? 0) * 100)}</span>
              </div>
              <div className={styles.mixerSlider}>
                <span className={styles.mixerLabel}>音量</span>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.01}
                  value={track.volume}
                  onChange={(event) => patch(track.id, { volume: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>{Math.round(track.volume * 100)}%</span>
              </div>
              <div className={styles.mixerSlider}>
                <span className={styles.mixerLabel}>声像</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.01}
                  value={track.pan}
                  onChange={(event) => patch(track.id, { pan: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>
                  {track.pan === 0 ? '居中' : track.pan < 0 ? `左 ${Math.round(-track.pan * 100)}%` : `右 ${Math.round(track.pan * 100)}%`}
                </span>
              </div>
              {project.tracks.find((item) => item.id === track.id)?.type === 'audio' ? (
                <div className={styles.mixerDuck}>
                  <label className={styles.hint}>
                    <input
                      type="checkbox"
                      checked={track.ducking}
                      onChange={(event) => patch(track.id, { ducking: event.target.checked })}
                    />
                    自动闪避（画面原声出现时压低本轨）
                  </label>
                  {track.ducking ? (
                    <>
                      {triggerTracks.length ? (
                        <div className={styles.mixerTriggerRow}>
                          <span className={styles.mixerLabel}>触发</span>
                          <div className={styles.mixerTriggerList}>
                            {triggerTracks.map((source) => {
                              const checked = track.duckTriggers.includes(source.id);
                              return (
                                <label key={source.id} className={styles.mixerTrigger}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      patch(track.id, {
                                        duckTriggers: checked
                                          ? track.duckTriggers.filter((id) => id !== source.id)
                                          : [...track.duckTriggers, source.id],
                                      })
                                    }
                                  />
                                  {source.name}
                                </label>
                              );
                            })}
                          </div>
                          <span className={styles.hint}>不选=全部画面原声</span>
                        </div>
                      ) : null}
                      <div className={styles.mixerSlider}>
                        <span className={styles.mixerLabel}>保留</span>
                        <input
                          type="range"
                          min={0.05}
                          max={1}
                          step={0.01}
                          value={track.duckLevel}
                          onChange={(event) => patch(track.id, { duckLevel: Number(event.target.value) })}
                        />
                        <span className={styles.valueBadge}>{Math.round(track.duckLevel * 100)}%</span>
                      </div>
                      <div className={styles.mixerSlider}>
                        <span className={styles.mixerLabel}>下压</span>
                        <input
                          type="range"
                          min={0.02}
                          max={1.5}
                          step={0.01}
                          value={track.duckAttack}
                          onChange={(event) => patch(track.id, { duckAttack: Number(event.target.value) })}
                        />
                        <span className={styles.valueBadge}>{track.duckAttack.toFixed(2)}s</span>
                      </div>
                      <div className={styles.mixerSlider}>
                        <span className={styles.mixerLabel}>恢复</span>
                        <input
                          type="range"
                          min={0.02}
                          max={3}
                          step={0.01}
                          value={track.duckRelease}
                          onChange={(event) => patch(track.id, { duckRelease: Number(event.target.value) })}
                        />
                        <span className={styles.valueBadge}>{track.duckRelease.toFixed(2)}s</span>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className={styles.hint}>时间线上还没有带声音的轨道。</p>
      )}
      <p className={styles.hint}>音量、声像、静音与独奏会直接影响导出混音；自动闪避只作用于音频轨。</p>
    </ModalDialog>
  );
}

const CURVE_W = 220;
const CURVE_H = 140;
const CURVE_PAD = 6;

function CurveEditor({
  points,
  color,
  onChange,
}: {
  points: CurvePoint[];
  color: string;
  onChange: (points: CurvePoint[]) => void;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const sorted = useMemo(() => [...points].sort((a, b) => a.x - b.x), [points]);
  const px = (x: number) => CURVE_PAD + x * (CURVE_W - CURVE_PAD * 2);
  const py = (y: number) => CURVE_PAD + (1 - y) * (CURVE_H - CURVE_PAD * 2);
  const path = sorted.map((point) => `${px(point.x)},${py(point.y)}`).join(' ');

  const movePoint = (index: number, clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    const viewX = ((clientX - rect.left) / rect.width) * CURVE_W;
    const viewY = ((clientY - rect.top) / rect.height) * CURVE_H;
    const rawX = (viewX - CURVE_PAD) / (CURVE_W - CURVE_PAD * 2);
    const rawY = 1 - (viewY - CURVE_PAD) / (CURVE_H - CURVE_PAD * 2);
    const next = sorted.map((point) => ({ ...point }));
    const first = index === 0;
    const last = index === next.length - 1;
    next[index] = {
      x: first ? 0 : last ? 1 : Math.max(next[index - 1].x + 0.01, Math.min(next[index + 1].x - 0.01, rawX)),
      y: Math.max(0, Math.min(1, rawY)),
    };
    onChange(next);
  };

  const addPoint = (event: ReactMouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    const viewX = ((event.clientX - rect.left) / rect.width) * CURVE_W;
    const viewY = ((event.clientY - rect.top) / rect.height) * CURVE_H;
    const x = (viewX - CURVE_PAD) / (CURVE_W - CURVE_PAD * 2);
    const y = 1 - (viewY - CURVE_PAD) / (CURVE_H - CURVE_PAD * 2);
    if (x < 0.02 || x > 0.98 || y < 0 || y > 1) return;
    if (sorted.some((point) => Math.abs(point.x - x) < 0.035)) return;
    const next = [...sorted, { x, y }].sort((a, b) => a.x - b.x);
    onChange(next);
  };

  return (
    <div className={styles.curveEditor}>
      <svg
        ref={svgRef}
        className={styles.curveSvg}
        viewBox={`0 0 ${CURVE_W} ${CURVE_H}`}
        onDoubleClick={addPoint}
        onPointerMove={(event: ReactPointerEvent<SVGSVGElement>) => {
          if (drag !== null) movePoint(drag, event.clientX, event.clientY);
        }}
        onPointerUp={() => setDrag(null)}
        onPointerLeave={() => setDrag(null)}
      >
        {[0.25, 0.5, 0.75].map((value) => (
          <line
            key={`v${value}`}
            x1={px(value)}
            y1={py(0)}
            x2={px(value)}
            y2={py(1)}
            className={styles.curveGrid}
          />
        ))}
        {[0.25, 0.5, 0.75].map((value) => (
          <line
            key={`h${value}`}
            x1={px(0)}
            y1={py(value)}
            x2={px(1)}
            y2={py(value)}
            className={styles.curveGrid}
          />
        ))}
        <line x1={px(0)} y1={py(0)} x2={px(1)} y2={py(1)} className={styles.curveDiagonal} />
        <polyline points={path} className={styles.curveLine} style={{ stroke: color }} />
        {sorted.map((point, index) => (
          <circle
            key={index}
            cx={px(point.x)}
            cy={py(point.y)}
            r={4.5}
            className={styles.curveHandle}
            style={{ fill: color }}
            onPointerDown={(event: ReactPointerEvent<SVGCircleElement>) => {
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag(index);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              if (index === 0 || index === sorted.length - 1) return;
              onChange(sorted.filter((_, item) => item !== index));
            }}
          />
        ))}
      </svg>
      <span className={styles.hint}>双击空白添加控制点，拖拽圆点调整，右键删除；端点可整体提亮或压暗。</span>
    </div>
  );
}

type KfProp = 'opacity' | 'scale' | 'x' | 'y';

const KF_PROP_LABEL: Record<KfProp, string> = {
  opacity: '不透明度',
  scale: '缩放',
  x: '水平位置',
  y: '垂直位置',
};

const KF_PROP_COLOR: Record<KfProp, string> = {
  opacity: 'var(--accent)',
  scale: '#b79ae8',
  x: '#4cc38a',
  y: '#e8a35c',
};

function kfPropRange(points: ClipKeyframe[], prop: KfProp): [number, number] {
  if (prop === 'opacity') return [0, 1];
  if (prop === 'scale') return [0.05, 5];
  const values = points.map((point) => point[prop]);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (hi - lo < 1e-6) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.15;
  return [lo - pad, hi + pad];
}

/** 动效关键帧曲线：按属性绘制时间—值曲线，节点可左右拖改时间、上下拖改值 */
function KeyframeCurve({
  points,
  duration,
  onChange,
  onLoadPoint,
}: {
  points: ClipKeyframe[];
  duration: number;
  onChange: (next: ClipKeyframe[]) => void;
  onLoadPoint: (point: ClipKeyframe) => void;
}) {
  const [prop, setProp] = useState<KfProp>('opacity');
  const [overlayAll, setOverlayAll] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const sorted = useMemo(() => [...points].sort((a, b) => a.time - b.time), [points]);
  const span = Math.max(0.0001, duration);
  const px = (time: number) => CURVE_PAD + (time / span) * (CURVE_W - CURVE_PAD * 2);
  const pyFor = (p: KfProp, value: number) => {
    const [lo, hi] = kfPropRange(sorted, p);
    const norm = (value - lo) / (hi - lo);
    const clamped = Math.max(0, Math.min(1, Number.isFinite(norm) ? norm : 0));
    return CURVE_PAD + (1 - clamped) * (CURVE_H - CURVE_PAD * 2);
  };

  const propsToDraw: KfProp[] = overlayAll
    ? (Object.keys(KF_PROP_LABEL) as KfProp[])
    : [prop];

  const pathFor = (p: KfProp): string => {
    if (!sorted.length) return '';
    const dots: string[] = [];
    const STEPS = 14;
    if (sorted.length === 1) {
      dots.push(`${px(sorted[0].time)},${pyFor(p, sorted[0][p])}`);
      return dots.join(' ');
    }
    for (let index = 0; index < sorted.length - 1; index += 1) {
      const from = sorted[index];
      const to = sorted[index + 1];
      const segment = Math.max(0.0001, to.time - from.time);
      for (let step = 0; step <= STEPS; step += 1) {
        const ratio = step / STEPS;
        const eased = easedRatio(ratio, from.easing);
        const value = from[p] + (to[p] - from[p]) * eased;
        dots.push(`${px(from.time + segment * ratio)},${pyFor(p, value)}`);
      }
    }
    return dots.join(' ');
  };

  const movePoint = (index: number, clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    const viewX = ((clientX - rect.left) / rect.width) * CURVE_W;
    const viewY = ((clientY - rect.top) / rect.height) * CURVE_H;
    const rawTime = ((viewX - CURVE_PAD) / (CURVE_W - CURVE_PAD * 2)) * span;
    const rawNorm = 1 - (viewY - CURVE_PAD) / (CURVE_H - CURVE_PAD * 2);
    const [lo, hi] = kfPropRange(sorted, prop);
    const rawValue = lo + (hi - lo) * rawNorm;
    const next = sorted.map((point) => ({ ...point }));
    const minTime = index === 0 ? 0 : next[index - 1].time + 0.05;
    const maxTime = index === next.length - 1 ? duration : next[index + 1].time - 0.05;
    next[index].time = Math.max(0, Math.min(duration, Math.max(minTime, Math.min(maxTime, rawTime))));
    const clampedValue =
      prop === 'opacity'
        ? Math.max(0, Math.min(1, rawValue))
        : prop === 'scale'
          ? Math.max(0.05, Math.min(5, rawValue))
          : rawValue;
    next[index][prop] = clampedValue;
    onChange(next);
  };

  const [lo, hi] = kfPropRange(sorted, prop);
  const py = (value: number) => pyFor(prop, value);

  return (
    <div className={styles.curveEditor}>
      <div className={styles.keyframeCurveHead}>
        <span className={styles.hint}>曲线</span>
        <select
          className={styles.keyframeEase}
          value={prop}
          onChange={(event) => setProp(event.target.value as KfProp)}
        >
          {(Object.keys(KF_PROP_LABEL) as KfProp[]).map((key) => (
            <option key={key} value={key}>
              {KF_PROP_LABEL[key]}
            </option>
          ))}
        </select>
        <label className={styles.curveOverlayToggle} title="在同一画布叠加显示其他属性曲线（只读淡显）">
          <input
            type="checkbox"
            checked={overlayAll}
            onChange={(event) => setOverlayAll(event.target.checked)}
          />
          叠加其他属性
        </label>
      </div>
      <svg
        ref={svgRef}
        className={styles.curveSvg}
        viewBox={`0 0 ${CURVE_W} ${CURVE_H}`}
        onPointerMove={(event: ReactPointerEvent<SVGSVGElement>) => {
          if (drag !== null) movePoint(drag, event.clientX, event.clientY);
        }}
        onPointerUp={() => setDrag(null)}
        onPointerLeave={() => setDrag(null)}
      >
        {[0.25, 0.5, 0.75].map((value) => (
          <line
            key={`v${value}`}
            x1={px(value * span)}
            y1={py(lo)}
            x2={px(value * span)}
            y2={py(hi)}
            className={styles.curveGrid}
          />
        ))}
        {[0.25, 0.5, 0.75].map((value) => (
          <line
            key={`h${value}`}
            x1={px(0)}
            y1={py(lo + (hi - lo) * value)}
            x2={px(span)}
            y2={py(lo + (hi - lo) * value)}
            className={styles.curveGrid}
          />
        ))}
        {propsToDraw.map((p) => (
          <polyline
            key={p}
            points={pathFor(p)}
            className={p === prop ? styles.curveLine : styles.curveLineOverlay}
            style={{ stroke: KF_PROP_COLOR[p], opacity: p === prop ? 1 : 0.35 }}
          />
        ))}
        {sorted.map((point, index) => (
          <circle
            key={`${point.time}-${index}`}
            cx={px(point.time)}
            cy={py(point[prop])}
            r={4.5}
            className={styles.curveHandle}
            onPointerDown={(event: ReactPointerEvent<SVGCircleElement>) => {
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag(index);
            }}
            onClick={() => onLoadPoint(point)}
          />
        ))}
      </svg>
      <span className={styles.hint}>拖拽圆点调整时间与数值，点击载入该关键帧到滑块；缓动方式在下方列表切换。</span>
    </div>
  );
}

const VOLUME_MAX = 2;

function VolumeCurve({
  points,
  duration,
  onChange,
  onLoadPoint,
}: {
  points: ClipVolumeKeyframe[];
  duration: number;
  onChange: (next: ClipVolumeKeyframe[]) => void;
  onLoadPoint: (point: ClipVolumeKeyframe) => void;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const sorted = useMemo(() => [...points].sort((a, b) => a.time - b.time), [points]);
  const span = Math.max(0.0001, duration);
  const px = (time: number) => CURVE_PAD + (time / span) * (CURVE_W - CURVE_PAD * 2);
  const py = (volume: number) => {
    const norm = Math.max(0, Math.min(1, volume / VOLUME_MAX));
    return CURVE_PAD + (1 - norm) * (CURVE_H - CURVE_PAD * 2);
  };

  const linePath = useMemo(() => {
    if (!sorted.length) return '';
    const dots: string[] = [];
    const STEPS = 14;
    if (sorted.length === 1) {
      dots.push(`${px(sorted[0].time)},${py(sorted[0].volume)}`);
      return dots.join(' ');
    }
    for (let index = 0; index < sorted.length - 1; index += 1) {
      const from = sorted[index];
      const to = sorted[index + 1];
      const segment = Math.max(0.0001, to.time - from.time);
      for (let step = 0; step <= STEPS; step += 1) {
        const ratio = step / STEPS;
        const volume = from.volume + (to.volume - from.volume) * ratio;
        dots.push(`${px(from.time + segment * ratio)},${py(volume)}`);
      }
    }
    return dots.join(' ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sorted, duration]);

  const movePoint = (index: number, clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    const viewX = ((clientX - rect.left) / rect.width) * CURVE_W;
    const viewY = ((clientY - rect.top) / rect.height) * CURVE_H;
    const rawTime = ((viewX - CURVE_PAD) / (CURVE_W - CURVE_PAD * 2)) * span;
    const rawNorm = 1 - (viewY - CURVE_PAD) / (CURVE_H - CURVE_PAD * 2);
    const rawVolume = rawNorm * VOLUME_MAX;
    const next = sorted.map((point) => ({ ...point }));
    const minTime = index === 0 ? 0 : next[index - 1].time + 0.05;
    const maxTime = index === next.length - 1 ? duration : next[index + 1].time - 0.05;
    next[index].time = Math.max(0, Math.min(duration, Math.max(minTime, Math.min(maxTime, rawTime))));
    next[index].volume = Math.max(0, Math.min(VOLUME_MAX, rawVolume));
    onChange(next);
  };

  return (
    <svg
      ref={svgRef}
      className={styles.curveSvg}
      viewBox={`0 0 ${CURVE_W} ${CURVE_H}`}
      onPointerMove={(event: ReactPointerEvent<SVGSVGElement>) => {
        if (drag !== null) movePoint(drag, event.clientX, event.clientY);
      }}
      onPointerUp={() => setDrag(null)}
      onPointerLeave={() => setDrag(null)}
    >
      {[0.333, 0.667].map((value) => (
        <line
          key={`v${value}`}
          x1={px(value * span)}
          y1={py(0)}
          x2={px(value * span)}
          y2={py(VOLUME_MAX)}
          className={styles.curveGrid}
        />
      ))}
      {[0.5, 1, 1.5].map((volume) => (
        <line
          key={`h${volume}`}
          x1={px(0)}
          y1={py(volume)}
          x2={px(span)}
          y2={py(volume)}
          className={volume === 1 ? styles.curveBaseLine : styles.curveGrid}
        />
      ))}
      <polyline points={linePath} className={styles.curveLine} />
      {sorted.map((point, index) => (
        <circle
          key={`${point.time}-${index}`}
          cx={px(point.time)}
          cy={py(point.volume)}
          r={4.5}
          className={styles.curveHandle}
          onPointerDown={(event: ReactPointerEvent<SVGCircleElement>) => {
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            setDrag(index);
          }}
          onClick={() => onLoadPoint(point)}
        />
      ))}
    </svg>
  );
}

function ClipPropertiesDialog({ onClose }: { onClose: () => void }) {
  const project = useAppStore((state) => state.project);
  const selection = useAppStore((state) => state.selection);
  const found = useMemo(() => {
    const id = selection[selection.length - 1];
    return id ? findClip(project, id) : null;
  }, [project, selection]);

  if (!found) {
    return (
      <ModalDialog
        title="片段属性"
        onClose={onClose}
        footer={
          <button type="button" className={styles.button} onClick={onClose}>
            关闭
          </button>
        }
      >
        <p className={styles.hint}>先在时间线上选中一个片段。</p>
      </ModalDialog>
    );
  }

  return (
    <ClipPropertiesForm
      key={found.clip.id}
      clip={found.clip}
      trackName={found.track.name}
      trackType={found.track.type}
      onClose={onClose}
    />
  );
}

function ClipPropertiesForm({
  clip,
  trackName,
  trackType,
  onClose,
}: {
  clip: NonNullable<ReturnType<typeof findClip>>['clip'];
  trackName: string;
  trackType: TrackType;
  onClose: () => void;
}) {
  const project = useAppStore((state) => state.project);
  const [draft, setDraft] = useState(() => structuredClone(clip));
  const [curveChannel, setCurveChannel] = useState<'all' | 'r' | 'g' | 'b'>('all');
  const [presets, setPresets] = useState<FilterPreset[]>(() => readPresets());
  const [presetId, setPresetId] = useState('');
  const [entrancePreset, setEntrancePreset] = useState<EntrancePreset>('none');
  const [exitPreset, setExitPreset] = useState<ExitPreset>('none');
  const playhead = useAppStore((state) => state.playhead);

  const applyPresetFilter = (id: string) => {
    setPresetId(id);
    const preset = presets.find((item) => item.id === id);
    if (preset) setFilter({ ...preset.filter });
  };

  const savePreset = () => {
    const name = window.prompt('预设名称', `自定义调色 ${presets.length + 1}`);
    if (name === null) return;
    setPresets(upsertPreset(name, draft.filter));
  };

  const deletePreset = () => {
    if (!presetId) return;
    setPresets(removePreset(presetId));
    setPresetId('');
  };

  const apply = () => {
    useAppStore.getState().updateClip(clip.id, {
      name: draft.name,
      speed: draft.speed,
      transform: { ...draft.transform },
      keyframes: draft.keyframes?.length ? draft.keyframes.map((point) => ({ ...point })) : [],
      volumeKeyframes: draft.volumeKeyframes?.length
        ? draft.volumeKeyframes.map((point) => ({ ...point }))
        : [],
      filter: { ...draft.filter },
      ...(draft.audioFilter ? { audioFilter: { ...draft.audioFilter } } : {}),
      volume: draft.volume,
      fadeIn: draft.fadeIn,
      fadeOut: draft.fadeOut,
      ...(draft.blend && draft.blend !== 'normal' ? { blend: draft.blend } : {}),
      ...(draft.text ? { text: { ...draft.text } } : {}),
    });
    onClose();
  };

  const setTransform = (patch: Partial<typeof draft.transform>) =>
    setDraft((value) => ({ ...value, transform: { ...value.transform, ...patch } }));

  const setBlend = (blend: BlendMode) =>
    setDraft((value) => ({ ...value, blend: blend === 'normal' ? undefined : blend }));

  /** 把当前叠加轨片段吸附到九宫格某个位置，保持现有缩放 */
  const placePiP = (
    position:
      | 'topLeft'
      | 'topCenter'
      | 'topRight'
      | 'middleLeft'
      | 'center'
      | 'middleRight'
      | 'bottomLeft'
      | 'bottomCenter'
      | 'bottomRight',
  ) => {
    const scale = Math.max(0.05, Math.min(1, draft.transform.scale || 1));
    const freeX = Math.max(0, (project.width - project.width * scale) / 2 - project.width * 0.025);
    const freeY = Math.max(0, (project.height - project.height * scale) / 2 - project.height * 0.025);
    const x = position.endsWith('Left') ? -freeX : position.endsWith('Right') ? freeX : 0;
    const y = position.startsWith('top') ? -freeY : position.startsWith('bottom') ? freeY : 0;
    setTransform({ x, y });
  };

  const setCrop = (patch: Partial<NonNullable<NonNullable<typeof draft.transform.crop>>>) =>
    setDraft((value) => {
      const base = value.transform.crop ?? defaultTransform().crop!;
      return { ...value, transform: { ...value.transform, crop: { ...base, ...patch } } };
    });
  const setFilter = (patch: Partial<typeof draft.filter>) =>
    setDraft((value) => ({ ...value, filter: { ...value.filter, ...patch } }));
  const setCurve = (channel: 'all' | 'r' | 'g' | 'b', points: CurvePoint[]) =>
    setDraft((value) => ({
      ...value,
      filter: {
        ...value.filter,
        curves: { ...(value.filter.curves ?? defaultCurves()), [channel]: points },
      },
    }));
  const setKey = (patch: Partial<NonNullable<typeof draft.key>>) =>
    setDraft((value) => ({
      ...value,
      key: { ...(value.key ?? defaultChromaKey()), ...patch },
    }));
  const setAudio = (patch: Partial<NonNullable<typeof draft.audioFilter>>) =>
    setDraft((value) => ({
      ...value,
      audioFilter: { ...(value.audioFilter ?? defaultAudioFilter()), ...patch },
    }));
  const setText = (patch: Partial<NonNullable<typeof draft.text>>) =>
    setDraft((value) => ({
      ...value,
      text: {
        ...(value.text ?? {
          content: '',
          fontFamily: 'Microsoft YaHei',
          fontSize: 56,
          color: '#ffffff',
          bold: false,
          outline: true,
          align: 'center',
        }),
        ...patch,
      },
    }));

  const audio = draft.audioFilter ?? defaultAudioFilter();
  const duration = clipDuration(draft);
  const keyframes = draft.keyframes ?? [];
  const localTime = Math.max(0, Math.min(duration, playhead - draft.start));
  const inClip = playhead >= draft.start && playhead <= draft.start + duration;
  const nearIndex = keyframes.findIndex((point) => Math.abs(point.time - localTime) < 0.05);

  const setKeyframes = (points: ClipKeyframe[]) =>
    setDraft((value) => ({ ...value, keyframes: [...points].sort((a, b) => a.time - b.time) }));

  const applyAnim = (entrance: EntrancePreset, exit: ExitPreset) => {
    const patch = applyAnimation(draft, entrance, exit, { width: project.width, height: project.height });
    setDraft((value) => ({
      ...value,
      keyframes: patch.keyframes,
      fadeIn: patch.fadeIn,
      fadeOut: patch.fadeOut,
    }));
  };

  const applyCombo = (value: ComboPreset) => {
    const opt = ANIMATION_COMBOS.find((item) => item.value === value);
    if (!opt) return;
    setEntrancePreset(opt.entrance);
    setExitPreset(opt.exit);
    applyAnim(opt.entrance, opt.exit);
  };

  const addKeyframe = () => {
    const point: ClipKeyframe = {
      time: Number(localTime.toFixed(2)),
      x: draft.transform.x,
      y: draft.transform.y,
      scale: draft.transform.scale,
      opacity: draft.transform.opacity,
    };
    if (nearIndex >= 0) {
      const next = keyframes.map((item, index) => (index === nearIndex ? point : item));
      setKeyframes(next);
    } else {
      setKeyframes([...keyframes, point]);
    }
  };

  const volumeKeyframes = draft.volumeKeyframes ?? [];
  const nearVolumeIndex = volumeKeyframes.findIndex(
    (point) => Math.abs(point.time - localTime) < 0.05,
  );
  const setVolumeKeyframes = (points: ClipVolumeKeyframe[]) =>
    setDraft((value) => ({
      ...value,
      volumeKeyframes: [...points].sort((a, b) => a.time - b.time),
    }));
  const addVolumeKeyframe = () => {
    const point: ClipVolumeKeyframe = {
      time: Number(localTime.toFixed(2)),
      volume: Number(draft.volume.toFixed(2)),
    };
    if (nearVolumeIndex >= 0) {
      setVolumeKeyframes(
        volumeKeyframes.map((item, index) => (index === nearVolumeIndex ? point : item)),
      );
    } else {
      setVolumeKeyframes([...volumeKeyframes, point]);
    }
  };

  return (
    <ModalDialog
      title={`片段属性 · ${trackName}`}
      width={560}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={styles.danger}
            onClick={() => {
              useAppStore.getState().deleteSelected();
              onClose();
            }}
          >
            删除片段
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className={styles.button} onClick={onClose}>
            取消
          </button>
          <button type="button" className={styles.primary} onClick={apply}>
            应用
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <div className={styles.row}>
          <span className={styles.label}>名称</span>
          <input className={styles.field} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          <span className={styles.hint}>时长 {clipDuration(draft).toFixed(2)}s</span>
        </div>

        {draft.kind === 'text' && draft.text ? (
          <>
            <div className={styles.row} style={{ alignItems: 'flex-start' }}>
              <span className={styles.label}>字幕内容</span>
              <textarea
                className={styles.textarea}
                value={draft.text.content}
                onChange={(event) => setText({ content: event.target.value })}
              />
            </div>
            <div className={styles.row}>
              <span className={styles.label}>字号 / 颜色</span>
              <NumberInput
                className={styles.field}
                value={draft.text.fontSize}
                min={8}
                onChange={(n) => setText({ fontSize: Math.max(8, n) })}
              />
              <input
                type="color"
                className={styles.colorField}
                value={draft.text.color}
                onChange={(event) => setText({ color: event.target.value })}
              />
              <label className={styles.hint}>
                <input type="checkbox" checked={draft.text.bold} onChange={(event) => setText({ bold: event.target.checked })} /> 加粗
              </label>
              <label className={styles.hint}>
                <input type="checkbox" checked={draft.text.outline} onChange={(event) => setText({ outline: event.target.checked })} /> 描边
              </label>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>对齐</span>
              <select
                className={styles.select}
                value={draft.text.align}
                onChange={(event) => setText({ align: event.target.value as 'left' | 'center' | 'right' })}
              >
                <option value="left">左对齐</option>
                <option value="center">居中</option>
                <option value="right">右对齐</option>
              </select>
              <span className={styles.hint}>字幕位置由下方「位置」控制</span>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>入场动画</span>
              <select
                className={styles.select}
                value={draft.text.animation ?? 'none'}
                onChange={(event) =>
                  setText({
                    animation: event.target.value as
                      | 'none'
                      | 'fade'
                      | 'slideLeft'
                      | 'slideRight'
                      | 'slideUp'
                      | 'slideDown',
                  })
                }
              >
                <option value="none">无</option>
                <option value="fade">淡入</option>
                <option value="slideLeft">左侧滑入</option>
                <option value="slideRight">右侧滑入</option>
                <option value="slideUp">下方滑入</option>
                <option value="slideDown">上方滑入</option>
              </select>
              <span className={styles.hint}>入场动画时长 0.35 秒，预览与导出一致</span>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>描边粗细</span>
              <NumberInput
                className={styles.field}
                min={0}
                max={30}
                disabled={!draft.text.outline}
                value={draft.text.outlineWidth ?? 0}
                onChange={(n) => setText({ outlineWidth: n })}
              />
              <input
                type="color"
                className={styles.colorField}
                disabled={!draft.text.outline}
                value={draft.text.outlineColor ?? '#000000'}
                onChange={(event) => setText({ outlineColor: event.target.value })}
              />
              <span className={styles.hint}>粗细 0 为默认值</span>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>阴影</span>
              <input
                type="color"
                className={styles.colorField}
                value={draft.text.shadowColor ?? '#000000'}
                onChange={(event) => setText({ shadowColor: event.target.value })}
              />
              <NumberInput
                className={styles.field}
                min={0}
                max={50}
                placeholder="模糊"
                value={draft.text.shadowBlur ?? 0}
                onChange={(n) => setText({ shadowBlur: n })}
              />
              <NumberInput
                className={styles.field}
                min={-50}
                max={50}
                placeholder="X"
                value={draft.text.shadowOffsetX ?? 0}
                onChange={(n) => setText({ shadowOffsetX: n })}
              />
              <NumberInput
                className={styles.field}
                min={-50}
                max={50}
                placeholder="Y"
                value={draft.text.shadowOffsetY ?? 0}
                onChange={(n) => setText({ shadowOffsetY: n })}
              />
            </div>
            <div className={styles.row}>
              <span className={styles.label}>字距 / 行距</span>
              <NumberInput
                className={styles.field}
                min={-10}
                max={40}
                value={draft.text.letterSpacing ?? 0}
                onChange={(n) => setText({ letterSpacing: n })}
              />
              <NumberInput
                className={styles.field}
                min={1}
                max={2}
                step={0.05}
                value={draft.text.lineHeight ?? 1.35}
                onChange={(n) => setText({ lineHeight: n })}
              />
              <span className={styles.hint}>行距为倍数</span>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>背景条</span>
              <label className={styles.hint}>
                <input
                  type="checkbox"
                  checked={Boolean(draft.text.bgColor)}
                  onChange={(event) => setText({ bgColor: event.target.checked ? '#000000' : '' })}
                />
                启用
              </label>
              <input
                type="color"
                className={styles.colorField}
                disabled={!draft.text.bgColor}
                value={draft.text.bgColor || '#000000'}
                onChange={(event) => setText({ bgColor: event.target.value })}
              />
              <NumberInput
                className={styles.field}
                min={0}
                max={100}
                disabled={!draft.text.bgColor}
                value={Math.round((draft.text.bgOpacity ?? 1) * 100)}
                onChange={(n) => setText({ bgOpacity: n / 100 })}
              />
              <NumberInput
                className={styles.field}
                min={0}
                max={40}
                disabled={!draft.text.bgColor}
                placeholder="圆角"
                value={draft.text.bgRadius ?? 6}
                onChange={(n) => setText({ bgRadius: n })}
              />
            </div>
            <div className={styles.row}>
              <span className={styles.label}>文字渐变</span>
              <input
                type="color"
                className={styles.colorField}
                value={draft.text.gradientFrom ?? '#ffffff'}
                onChange={(event) => setText({ gradientFrom: event.target.value })}
              />
              <input
                type="color"
                className={styles.colorField}
                value={draft.text.gradientTo ?? '#ffe066'}
                onChange={(event) => setText({ gradientTo: event.target.value })}
              />
              <NumberInput
                className={styles.field}
                min={0}
                max={360}
                value={draft.text.gradientAngle ?? 180}
                onChange={(n) => setText({ gradientAngle: n })}
              />
              <span className={styles.hint}>起止同色即为纯色</span>
            </div>
          </>
        ) : null}

        {trackType === 'overlay' && (draft.kind === 'video' || draft.kind === 'image') ? (
          <div className={styles.row} style={{ alignItems: 'flex-start' }}>
            <span className={styles.label}>画中画</span>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                <button type="button" className={styles.segment} onClick={() => placePiP('topLeft')}>
                  左上
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('topCenter')}>
                  上中
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('topRight')}>
                  右上
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('middleLeft')}>
                  左中
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('center')}>
                  居中
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('middleRight')}>
                  右中
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('bottomLeft')}>
                  左下
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('bottomCenter')}>
                  下中
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('bottomRight')}>
                  右下
                </button>
              </div>
              <span className={styles.hint}>按当前缩放吸附到九宫格对应位置；缩放滑杆可调整画中画大小。</span>
              <div className={styles.row}>
                <span className={styles.label}>混合模式</span>
                <select
                  className={styles.select}
                  value={draft.blend ?? 'normal'}
                  onChange={(event) => setBlend(event.target.value as BlendMode)}
                >
                  <option value="normal">正常</option>
                  <option value="multiply">正片叠底</option>
                  <option value="screen">滤色</option>
                  <option value="overlay">叠加</option>
                  <option value="darken">变暗</option>
                  <option value="lighten">变亮</option>
                </select>
              </div>
            </div>
          </div>
        ) : null}

        <div className={styles.grid2}>
          <div className={styles.row}>
            <span className={styles.label}>水平 X</span>
            <NumberInput
              className={styles.field}
              value={Math.round(draft.transform.x)}
              onChange={(n) => setTransform({ x: n })}
            />
          </div>
          <div className={styles.row}>
            <span className={styles.label}>垂直 Y</span>
            <NumberInput
              className={styles.field}
              value={Math.round(draft.transform.y)}
              onChange={(n) => setTransform({ y: n })}
            />
          </div>
        </div>

        <div className={styles.row}>
          <span className={styles.label}>缩放</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0.05}
              max={3}
              step={0.01}
              value={draft.transform.scale}
              onChange={(event) => setTransform({ scale: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.transform.scale * 100)}%</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>不透明度</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={draft.transform.opacity}
              onChange={(event) => setTransform({ opacity: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.transform.opacity * 100)}%</span>
          </div>
        </div>

        {draft.kind === 'video' || draft.kind === 'image' || draft.kind === 'color' ? (
          <div className={styles.row}>
            <span className={styles.label}>组合动画</span>
            <select
              className={styles.select}
              value={comboFor(entrancePreset, exitPreset)}
              onChange={(event) => applyCombo(event.target.value as ComboPreset)}
            >
              {ANIMATION_COMBOS.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </div>
        ) : null}

        {draft.kind === 'video' || draft.kind === 'image' || draft.kind === 'color' ? (
          <div className={styles.grid2}>
            <div className={styles.row}>
              <span className={styles.label}>入场动画</span>
              <select
                className={styles.select}
                value={entrancePreset}
                onChange={(event) => {
                  const next = event.target.value as EntrancePreset;
                  setEntrancePreset(next);
                  applyAnim(next, exitPreset);
                }}
              >
                <option value="none">无</option>
                <option value="fade">淡入</option>
                <option value="zoomIn">缩放进入</option>
                <option value="springIn">回弹进入</option>
                <option value="slideLeft">左滑入</option>
                <option value="slideRight">右滑入</option>
                <option value="slideUp">上滑入</option>
                <option value="slideDown">下滑入</option>
              </select>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>出场动画</span>
              <select
                className={styles.select}
                value={exitPreset}
                onChange={(event) => {
                  const next = event.target.value as ExitPreset;
                  setExitPreset(next);
                  applyAnim(entrancePreset, next);
                }}
              >
                <option value="none">无</option>
                <option value="fade">淡出</option>
                <option value="zoomOut">缩放退出</option>
                <option value="springOut">回弹退出</option>
                <option value="slideLeft">左滑出</option>
                <option value="slideRight">右滑出</option>
                <option value="slideUp">上滑出</option>
                <option value="slideDown">下滑出</option>
              </select>
            </div>
          </div>
        ) : null}

        {draft.kind === 'video' || draft.kind === 'image' || draft.kind === 'color' ? (
          <div className={styles.row} style={{ alignItems: 'flex-start' }}>
            <span className={styles.label}>关键帧</span>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={styles.button}
                  disabled={!inClip}
                  onClick={addKeyframe}
                >
                  {nearIndex >= 0 ? '更新当前关键帧' : '在播放头添加关键帧'}
                </button>
                {keyframes.length ? (
                  <button
                    type="button"
                    className={styles.button}
                    onClick={() => setKeyframes([])}
                  >
                    清除关键帧
                  </button>
                ) : null}
              </div>
              <span className={styles.hint}>
                {inClip
                  ? `播放头位于片段 ${localTime.toFixed(2)}s / ${duration.toFixed(2)}s`
                  : '播放头不在该片段内，先把播放头移到片段上'}
                {keyframes.length ? '；关键帧存在时，导出按关键帧插值位置 / 缩放 / 不透明度' : ''}
                {keyframes.length ? '；每个关键帧可选线性、缓入、缓出、缓入缓出' : ''}
              </span>
              {keyframes.length ? (
                <KeyframeCurve
                  points={keyframes}
                  duration={duration}
                  onChange={setKeyframes}
                  onLoadPoint={(point) =>
                    setTransform({ x: point.x, y: point.y, scale: point.scale, opacity: point.opacity })
                  }
                />
              ) : null}
              {keyframes.length ? (
                <div className={styles.keyframeList}>
                  {keyframes.map((point, index) => (
                    <span key={`${point.time}-${index}`} className={styles.keyframeChip}>
                      <button
                        type="button"
                        className={styles.keyframeTime}
                        onClick={() =>
                          setTransform({
                            x: point.x,
                            y: point.y,
                            scale: point.scale,
                            opacity: point.opacity,
                          })
                        }
                        title="把该关键帧的数值载入下方滑块"
                      >
                        {point.time.toFixed(2)}s
                      </button>
                      <span className={styles.keyframeMeta}>
                        {Math.round(point.scale * 100)}% · {Math.round(point.opacity * 100)}%
                      </span>
                      <select
                        className={styles.keyframeEase}
                        value={point.easing ?? 'linear'}
                        title="当前关键帧到下一个关键帧的缓动方式"
                        onChange={(event) =>
                          setKeyframes(
                            keyframes.map((item, i) =>
                              i === index ? { ...item, easing: event.target.value as typeof point.easing } : item,
                            ),
                          )
                        }
                      >
                        <option value="linear">线性</option>
                        <option value="easeIn">缓入</option>
                        <option value="easeOut">缓出</option>
                        <option value="easeInOut">缓入缓出</option>
                      </select>
                      <button
                        type="button"
                        className={styles.keyframeRemove}
                        onClick={() => setKeyframes(keyframes.filter((_, i) => i !== index))}
                        title="删除这个关键帧"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {draft.kind === 'video' || draft.kind === 'image' ? (
          <>
            <div className={styles.row}>
              <span className={styles.label}>旋转</span>
              <select
                className={styles.select}
                value={draft.transform.rotation ?? 0}
                onChange={(event) =>
                  setTransform({ rotation: Number(event.target.value) as 0 | 90 | 180 | 270 })
                }
              >
                <option value={0}>0°</option>
                <option value={90}>顺时针 90°</option>
                <option value={180}>180°</option>
                <option value={270}>逆时针 90°</option>
              </select>
              <label className={styles.hint}>
                <input
                  type="checkbox"
                  checked={draft.transform.flipH === true}
                  onChange={(event) => setTransform({ flipH: event.target.checked })}
                />
                水平翻转
              </label>
              <label className={styles.hint}>
                <input
                  type="checkbox"
                  checked={draft.transform.flipV === true}
                  onChange={(event) => setTransform({ flipV: event.target.checked })}
                />
                垂直翻转
              </label>
            </div>
            {draft.kind === 'video' ? (
              <div className={styles.row}>
                <span className={styles.label}>画面稳定</span>
                <div className={styles.sliderRow} style={{ flex: 1 }}>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    value={draft.transform.stabilize ?? 0}
                    onChange={(event) => setTransform({ stabilize: Number(event.target.value) })}
                  />
                  <span className={styles.valueBadge}>
                    {draft.transform.stabilize ?? 0}
                  </span>
                </div>
                <span className={styles.hint}>0 关闭；deshake 单遍局部匹配平移防抖</span>
              </div>
            ) : null}
            {draft.kind === 'video' ? (
              <>
              <div className={styles.row}>
                <span className={styles.label}>镜头畸变</span>
                <div className={styles.sliderRow} style={{ flex: 1 }}>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={draft.filter.lensDistort ?? 0}
                    onChange={(event) => setFilter({ lensDistort: Number(event.target.value) })}
                  />
                  <span className={styles.valueBadge}>
                    {(draft.filter.lensDistort ?? 0) === 0 ? '关闭' : draft.filter.lensDistort ?? 0}
                  </span>
                </div>
              </div>
              <div className={styles.row}>
                <span className={styles.label}>畸变二次系数</span>
                <div className={styles.sliderRow} style={{ flex: 1 }}>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={draft.filter.lensK2 ?? 0}
                    onChange={(event) => setFilter({ lensK2: Number(event.target.value) })}
                  />
                  <span className={styles.valueBadge}>
                    {(draft.filter.lensK2 ?? 0) === 0 ? '关闭' : draft.filter.lensK2 ?? 0}
                  </span>
                </div>
              </div>
              </>
            ) : null}
            <div className={styles.row} style={{ alignItems: 'flex-start' }}>
              <span className={styles.label}>裁剪</span>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(
                  [
                    ['left', '左'],
                    ['right', '右'],
                    ['top', '上'],
                    ['bottom', '下'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key} className={styles.sliderRow}>
                    <span className={styles.hint} style={{ width: 20 }}>
                      {label}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={0.4}
                      step={0.01}
                      value={draft.transform.crop?.[key] ?? 0}
                      onChange={(event) => setCrop({ [key]: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>
                      {Math.round((draft.transform.crop?.[key] ?? 0) * 100)}%
                    </span>
                  </div>
                ))}
                <span className={styles.hint}>裁剪比例按素材原始画面计算，预览为近似、导出生效。</span>
              </div>
            </div>
          </>
        ) : null}

        {draft.kind === 'video' || draft.kind === 'audio' ? (
          <div className={styles.row} style={{ alignItems: 'flex-start' }}>
            <span className={styles.label}>变速</span>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className={styles.segmented}>
                {[0.5, 1, 1.5, 2, 4].map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`${styles.segment} ${
                      Math.abs(draft.speed - value) < 0.001 ? styles.segmentActive : ''
                    }`}
                    onClick={() => setDraft({ ...draft, speed: value })}
                  >
                    {value}×
                  </button>
                ))}
              </div>
              <div className={styles.sliderRow}>
                <input
                  type="range"
                  min={0.25}
                  max={4}
                  step={0.05}
                  value={draft.speed}
                  onChange={(event) => setDraft({ ...draft, speed: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>{draft.speed.toFixed(2)}×</span>
              </div>
              <span className={styles.hint}>
                原素材 {(Math.max(0.1, draft.outPoint - draft.inPoint)).toFixed(2)}s → 时间线{' '}
                {(
                  Math.max(0.1, draft.outPoint - draft.inPoint) /
                  Math.max(0.25, draft.speed || 1)
                ).toFixed(2)}
                s
              </span>
              <label className={styles.hint}>
                <input
                  type="checkbox"
                  checked={draft.reverse === true}
                  onChange={(event) => setDraft({ ...draft, reverse: event.target.checked })}
                />
                倒放（预览保持正放，导出时视频与音频反向）
              </label>
            </div>
          </div>
        ) : null}

        {draft.kind !== 'text' && draft.kind !== 'image' ? (
          <>
            <div className={styles.row}>
              <span className={styles.label}>音量</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.01}
                  value={draft.volume}
                  onChange={(event) => setDraft({ ...draft, volume: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>{Math.round(draft.volume * 100)}%</span>
              </div>
            </div>
            {draft.kind === 'audio' || (draft.kind === 'video' && draft.hasAudio) ? (
              <div className={styles.row} style={{ alignItems: 'flex-start' }}>
                <span className={styles.label}>音量关键帧</span>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className={styles.button}
                      disabled={!inClip}
                      onClick={addVolumeKeyframe}
                    >
                      {nearVolumeIndex >= 0 ? '更新当前音量关键帧' : '在播放头添加音量关键帧'}
                    </button>
                    {volumeKeyframes.length ? (
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => setVolumeKeyframes([])}
                      >
                        清除音量关键帧
                      </button>
                    ) : null}
                  </div>
                  <span className={styles.hint}>
                    {inClip
                      ? `播放头位于片段 ${localTime.toFixed(2)}s / ${duration.toFixed(2)}s`
                      : '播放头不在该片段内，先把播放头移到片段上'}
                    {volumeKeyframes.length
                      ? '；导出按关键帧线性插值音量，0% 为静音'
                      : ''}
                  </span>
                  {volumeKeyframes.length ? (
                    <>
                      <VolumeCurve
                        points={volumeKeyframes}
                        duration={duration}
                        onChange={setVolumeKeyframes}
                        onLoadPoint={(point) => setDraft({ ...draft, volume: point.volume })}
                      />
                      <div className={styles.keyframeList}>
                      {volumeKeyframes.map((point, index) => (
                        <span key={`${point.time}-${index}`} className={styles.keyframeChip}>
                          <button
                            type="button"
                            className={styles.keyframeTime}
                            onClick={() => setDraft({ ...draft, volume: point.volume })}
                            title="把该关键帧的音量载入上方滑杆"
                          >
                            {point.time.toFixed(2)}s
                          </button>
                          <span className={styles.keyframeMeta}>
                            音量 {Math.round(point.volume * 100)}%
                          </span>
                          <button
                            type="button"
                            className={styles.keyframeRemove}
                            onClick={() =>
                              setVolumeKeyframes(volumeKeyframes.filter((_, i) => i !== index))
                            }
                            title="删除这个音量关键帧"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
            <div className={styles.grid2}>
              <div className={styles.row}>
                <span className={styles.label}>淡入</span>
                <NumberInput
                  className={styles.field}
                  min={0}
                  step={0.1}
                  value={draft.fadeIn}
                  onChange={(n) => setDraft({ ...draft, fadeIn: Math.max(0, n) })}
                />
              </div>
              <div className={styles.row}>
                <span className={styles.label}>淡出</span>
                <NumberInput
                  className={styles.field}
                  min={0}
                  step={0.1}
                  value={draft.fadeOut}
                  onChange={(n) => setDraft({ ...draft, fadeOut: Math.max(0, n) })}
                />
              </div>
            </div>
            <details className={styles.audioFilters}>
              <summary>音频滤镜</summary>
              <div className={styles.audioFilterBlock}>
                <div className={styles.row}>
                  <span className={styles.label}>预设</span>
                  <div className={styles.audioPresetRow}>
                    {[
                      {
                        name: '人声',
                        value: { denoise: 45, echo: 0, compressor: 55, eqLow: -2, eqMid: 3, eqHigh: 1, normalize: true },
                      },
                      {
                        name: '音乐',
                        value: { denoise: 5, echo: 0, compressor: 20, eqLow: 0, eqMid: 0, eqHigh: 0, normalize: true },
                      },
                      {
                        name: '环境',
                        value: { denoise: 15, echo: 20, compressor: 10, eqLow: 1, eqMid: 0, eqHigh: -1, normalize: false },
                      },
                    ].map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        className={styles.audioPresetButton}
                        onClick={() => setAudio(preset.value)}
                      >
                        {preset.name}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={styles.audioPresetButton}
                      onClick={() => setAudio(defaultAudioFilter())}
                    >
                      清空
                    </button>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>降噪</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.denoise}
                      onChange={(event) => setAudio({ denoise: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{audio.denoise}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>降噪噪声底</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={-80}
                      max={-20}
                      step={1}
                      value={audio.denoiseNf ?? -25}
                      onChange={(event) => setAudio({ denoiseNf: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.denoiseNf ?? -25)} dB</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>均值降噪</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.anlmdn ?? 0}
                      onChange={(event) => setAudio({ anlmdn: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.anlmdn ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>降噪研究窗</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.002}
                      max={0.02}
                      step={0.001}
                      value={audio.anlmdnResearch ?? 0.006}
                      onChange={(event) => setAudio({ anlmdnResearch: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.anlmdnResearch ?? 0.006).toFixed(3)} s</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>小波降噪</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.wavet ?? 0}
                      onChange={(event) => setAudio({ wavet: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.wavet ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>小波层数</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={12}
                      step={1}
                      value={audio.wavetLevels ?? 10}
                      onChange={(event) => setAudio({ wavetLevels: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.wavetLevels ?? 10)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>回声</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.echo}
                      onChange={(event) => setAudio({ echo: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{audio.echo}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>回声延迟</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={20}
                      max={300}
                      step={1}
                      value={audio.echoDelay ?? 40}
                      onChange={(event) => setAudio({ echoDelay: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.echoDelay ?? 40)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>回声衰减</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.05}
                      max={0.6}
                      step={0.01}
                      value={audio.echoDecay ?? 0.3}
                      onChange={(event) => setAudio({ echoDecay: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.echoDecay ?? 0.3).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>回声直充电平</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={audio.echoInGain ?? 0.8}
                      onChange={(event) => setAudio({ echoInGain: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.echoInGain ?? 0.8).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>回声反射电平</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={audio.echoOutGain ?? 0.9}
                      onChange={(event) => setAudio({ echoOutGain: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.echoOutGain ?? 0.9).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>压缩</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.compressor}
                      onChange={(event) => setAudio({ compressor: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{audio.compressor}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>压缩阈值</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={-60}
                      max={0}
                      step={1}
                      value={audio.compThreshold ?? -20}
                      onChange={(event) => setAudio({ compThreshold: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.compThreshold ?? -20)} dB</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>压缩启动</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={200}
                      step={1}
                      value={audio.compAttack ?? 20}
                      onChange={(event) => setAudio({ compAttack: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.compAttack ?? 20)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>压缩释放</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={10}
                      max={1000}
                      step={10}
                      value={audio.compRelease ?? 250}
                      onChange={(event) => setAudio({ compRelease: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.compRelease ?? 250)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>压缩拐点</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={8}
                      step={0.1}
                      value={audio.compKnee ?? 2}
                      onChange={(event) => setAudio({ compKnee: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.compKnee ?? 2).toFixed(1)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>限幅</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.limiter ?? 0}
                      onChange={(event) => setAudio({ limiter: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.limiter ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>限幅启动</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={200}
                      step={1}
                      value={audio.limiterAttack ?? 5}
                      onChange={(event) => setAudio({ limiterAttack: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.limiterAttack ?? 5)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>限幅释放</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={10}
                      max={1000}
                      step={10}
                      value={audio.limiterRelease ?? 50}
                      onChange={(event) => setAudio({ limiterRelease: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.limiterRelease ?? 50)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>噪声门</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.gate ?? 0}
                      onChange={(event) => setAudio({ gate: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.gate ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>门限阈值</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={-60}
                      max={-10}
                      step={1}
                      value={audio.gateThreshold ?? -30}
                      onChange={(event) => setAudio({ gateThreshold: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.gateThreshold ?? -30)} dB</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>压制比</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={10}
                      step={1}
                      value={audio.gateRatio ?? 2}
                      onChange={(event) => setAudio({ gateRatio: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.gateRatio ?? 2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>启动时间</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={200}
                      step={1}
                      value={audio.gateAttack ?? 20}
                      onChange={(event) => setAudio({ gateAttack: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.gateAttack ?? 20)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>释放时间</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={20}
                      max={1000}
                      step={10}
                      value={audio.gateRelease ?? 250}
                      onChange={(event) => setAudio({ gateRelease: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.gateRelease ?? 250)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>立体声拓宽</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.stereoWiden ?? 0}
                      onChange={(event) => setAudio({ stereoWiden: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.stereoWiden ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>镶边</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.flanger ?? 0}
                      onChange={(event) => setAudio({ flanger: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.flanger ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>镶边速度</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.1}
                      max={10}
                      step={0.1}
                      value={audio.flangerSpeed ?? 0.5}
                      onChange={(event) => setAudio({ flangerSpeed: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.flangerSpeed ?? 0.5).toFixed(1)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>镶边反馈</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={-95}
                      max={95}
                      step={1}
                      value={audio.flangerRegen ?? 0}
                      onChange={(event) => setAudio({ flangerRegen: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.flangerRegen ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>镶边延迟</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={30}
                      step={1}
                      value={audio.flangerDelay ?? 0}
                      onChange={(event) => setAudio({ flangerDelay: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.flangerDelay ?? 0)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>镶边波形</span>
                  <select
                    className={styles.select}
                    value={audio.flangerShape ?? 0}
                    onChange={(event) => setAudio({ flangerShape: Number(event.target.value) })}
                  >
                    <option value={0}>正弦</option>
                    <option value={1}>三角</option>
                  </select>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>镶边相位</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={360}
                      step={1}
                      value={audio.flangerPhase ?? 25}
                      onChange={(event) => setAudio({ flangerPhase: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.flangerPhase ?? 25)}°</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>镶边插值</span>
                  <select
                    className={styles.select}
                    value={audio.flangerInterp ?? 0}
                    onChange={(event) => setAudio({ flangerInterp: Number(event.target.value) })}
                  >
                    <option value={0}>线性</option>
                    <option value={1}>二次</option>
                  </select>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>音高颤音</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.vibrato ?? 0}
                      onChange={(event) => setAudio({ vibrato: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.vibrato ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>颤音频率</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.1}
                      max={20}
                      step={0.1}
                      value={audio.vibratoRate ?? 5}
                      onChange={(event) => setAudio({ vibratoRate: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.vibratoRate ?? 5).toFixed(1)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>颤音深度</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={audio.vibratoDepth ?? 0.5}
                      onChange={(event) => setAudio({ vibratoDepth: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.vibratoDepth ?? 0.5).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>合唱</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.chorus ?? 0}
                      onChange={(event) => setAudio({ chorus: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.chorus ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>合唱延迟</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={20}
                      max={100}
                      step={1}
                      value={audio.chorusDelay ?? 40}
                      onChange={(event) => setAudio({ chorusDelay: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.chorusDelay ?? 40)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>合唱速度</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.1}
                      max={2}
                      step={0.1}
                      value={audio.chorusSpeed ?? 0.4}
                      onChange={(event) => setAudio({ chorusSpeed: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.chorusSpeed ?? 0.4).toFixed(1)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>合唱直充电平</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={audio.chorusInGain ?? 0.4}
                      onChange={(event) => setAudio({ chorusInGain: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.chorusInGain ?? 0.4).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>合唱叠加电平</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={audio.chorusOutGain ?? 0.4}
                      onChange={(event) => setAudio({ chorusOutGain: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.chorusOutGain ?? 0.4).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>相位</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.phaser ?? 0}
                      onChange={(event) => setAudio({ phaser: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.phaser ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>相位速度</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.1}
                      max={2}
                      step={0.1}
                      value={audio.phaserSpeed ?? 0.5}
                      onChange={(event) => setAudio({ phaserSpeed: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.phaserSpeed ?? 0.5).toFixed(1)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>相位延迟</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={1}
                      value={audio.phaserDelay ?? 3}
                      onChange={(event) => setAudio({ phaserDelay: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.phaserDelay ?? 3)} ms</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>相位衰减</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={0.99}
                      step={0.01}
                      value={audio.phaserDecay ?? 0.4}
                      onChange={(event) => setAudio({ phaserDecay: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.phaserDecay ?? 0.4).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>相位类型</span>
                  <select
                    className={styles.select}
                    value={audio.phaserType ?? 0}
                    onChange={(event) => setAudio({ phaserType: Number(event.target.value) })}
                  >
                    <option value={0}>三角</option>
                    <option value={1}>正弦</option>
                  </select>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>清晰度</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.crystalizer ?? 0}
                      onChange={(event) => setAudio({ crystalizer: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.crystalizer ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>去齿音</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.deesser ?? 0}
                      onChange={(event) => setAudio({ deesser: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.deesser ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>齿音频率</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.01}
                      max={0.95}
                      step={0.05}
                      value={audio.deesserFreq ?? 0.5}
                      onChange={(event) => setAudio({ deesserFreq: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.deesserFreq ?? 0.5).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>最大去齿</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={audio.deesserMax ?? 0.5}
                      onChange={(event) => setAudio({ deesserMax: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.deesserMax ?? 0.5).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>高频激励</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.exciter ?? 0}
                      onChange={(event) => setAudio({ exciter: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.exciter ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>激励频率</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={2000}
                      max={12000}
                      step={250}
                      value={audio.exciterFreq ?? 7500}
                      onChange={(event) => setAudio({ exciterFreq: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.exciterFreq ?? 7500)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>谐波量</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.1}
                      max={10}
                      step={0.1}
                      value={audio.exciterDrive ?? 8.5}
                      onChange={(event) => setAudio({ exciterDrive: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.exciterDrive ?? 8.5).toFixed(1)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>低音增强</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.subBoost ?? 0}
                      onChange={(event) => setAudio({ subBoost: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.subBoost ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>低音截止</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={20}
                      max={200}
                      step={5}
                      value={audio.subBoostCutoff ?? 100}
                      onChange={(event) => setAudio({ subBoostCutoff: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.subBoostCutoff ?? 100)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>升降调</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.1}
                      value={audio.pitch ?? 0}
                      onChange={(event) => setAudio({ pitch: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>
                      {audio.pitch ? `${audio.pitch > 0 ? '+' : ''}${Number(audio.pitch).toFixed(1)} 半音` : '原调'}
                    </span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>低切</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={400}
                      step={10}
                      value={audio.highpass ?? 0}
                      onChange={(event) => setAudio({ highpass: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{audio.highpass ? `${audio.highpass} Hz` : '关'}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>高切</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={16000}
                      step={500}
                      value={audio.lowpass ?? 0}
                      onChange={(event) => setAudio({ lowpass: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{audio.lowpass ? `${audio.lowpass} Hz` : '关'}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>带通</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={16000}
                      step={250}
                      value={audio.bandpass ?? 0}
                      onChange={(event) => setAudio({ bandpass: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{audio.bandpass ? `${audio.bandpass} Hz` : '关'}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>带阻</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={16000}
                      step={250}
                      value={audio.bandreject ?? 0}
                      onChange={(event) => setAudio({ bandreject: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{audio.bandreject ? `${audio.bandreject} Hz` : '关'}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>滤波 Q 值</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.1}
                      max={20}
                      step={0.1}
                      value={audio.bandQ ?? 1}
                      onChange={(event) => setAudio({ bandQ: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.bandQ ?? 1).toFixed(1)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>震音</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={audio.tremolo ?? 0}
                      onChange={(event) => setAudio({ tremolo: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.tremolo ?? 0)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>震音频率</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.1}
                      max={20}
                      step={0.1}
                      disabled={!audio.tremolo}
                      value={audio.tremoloRate ?? 5}
                      onChange={(event) => setAudio({ tremoloRate: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.tremoloRate ?? 5).toFixed(1)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>震音深度</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      disabled={!audio.tremolo}
                      value={audio.tremoloDepth ?? 0.5}
                      onChange={(event) => setAudio({ tremoloDepth: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.tremoloDepth ?? 0.5).toFixed(2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>均衡</span>
                  <span className={styles.hint}>低</span>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={audio.eqLow}
                    onChange={(event) => setAudio({ eqLow: Number(event.target.value) })}
                  />
                  <span className={styles.hint}>中</span>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={audio.eqMid}
                    onChange={(event) => setAudio({ eqMid: Number(event.target.value) })}
                  />
                  <span className={styles.hint}>高</span>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={audio.eqHigh}
                    onChange={(event) => setAudio({ eqHigh: Number(event.target.value) })}
                  />
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>低频频率</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={20}
                      max={500}
                      step={10}
                      value={audio.eqLowFreq ?? 250}
                      onChange={(event) => setAudio({ eqLowFreq: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.eqLowFreq ?? 250)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>中频频率</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={200}
                      max={5000}
                      step={50}
                      value={audio.eqMidFreq ?? 1000}
                      onChange={(event) => setAudio({ eqMidFreq: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.eqMidFreq ?? 1000)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>高频频率</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1000}
                      max={16000}
                      step={100}
                      value={audio.eqHighFreq ?? 4000}
                      onChange={(event) => setAudio({ eqHighFreq: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.eqHighFreq ?? 4000)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>EQ 带宽 Q</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0.1}
                      max={5}
                      step={0.1}
                      value={audio.eqQ ?? 1}
                      onChange={(event) => setAudio({ eqQ: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.eqQ ?? 1).toFixed(1)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>低频搁架</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={audio.bass ?? 0}
                      onChange={(event) => setAudio({ bass: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.bass ?? 0).toFixed(1)} dB</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>低频搁架频率</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={20}
                      max={500}
                      step={10}
                      value={audio.bassFreq ?? 100}
                      onChange={(event) => setAudio({ bassFreq: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.bassFreq ?? 100)} Hz</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>高频搁架</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={audio.treble ?? 0}
                      onChange={(event) => setAudio({ treble: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{(audio.treble ?? 0).toFixed(1)} dB</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>高频搁架频率</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1000}
                      max={16000}
                      step={100}
                      value={audio.trebleFreq ?? 3000}
                      onChange={(event) => setAudio({ trebleFreq: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.trebleFreq ?? 3000)} Hz</span>
                  </div>
                </div>
                <label className={styles.hint}>
                  <input
                    type="checkbox"
                    checked={audio.normalize}
                    onChange={(event) => setAudio({ normalize: event.target.checked })}
                  />
                  音量归一化（把这一段拉到稳定的响度）
                </label>
                <label className={styles.hint}>
                  <input
                    type="checkbox"
                    checked={audio.speechnorm ?? false}
                    onChange={(event) => setAudio({ speechnorm: event.target.checked })}
                  />
                  语音响度平稳（压大抬小，让人声更均匀）
                </label>
                <div className={styles.row}>
                  <span className={styles.label}>平稳压大</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={4}
                      step={1}
                      disabled={!(audio.speechnorm ?? false)}
                      value={audio.speechExpansion ?? 2}
                      onChange={(event) => setAudio({ speechExpansion: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.speechExpansion ?? 2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>平稳抬小</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={4}
                      step={1}
                      disabled={!(audio.speechnorm ?? false)}
                      value={audio.speechCompression ?? 2}
                      onChange={(event) => setAudio({ speechCompression: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.speechCompression ?? 2)}</span>
                  </div>
                </div>
                <label className={styles.hint}>
                  <input
                    type="checkbox"
                    checked={audio.declip ?? false}
                    onChange={(event) => setAudio({ declip: event.target.checked })}
                  />
                  削波修复（去除已削波样本的平顶失真）
                </label>
                <div className={styles.row}>
                  <span className={styles.label}>去削波窗口</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={1}
                      disabled={!(audio.declip ?? false)}
                      value={audio.declipW ?? 55}
                      onChange={(event) => setAudio({ declipW: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.declipW ?? 55)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>去削波重叠</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={50}
                      max={95}
                      step={1}
                      disabled={!(audio.declip ?? false)}
                      value={audio.declipO ?? 75}
                      onChange={(event) => setAudio({ declipO: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.declipO ?? 75)}%</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>去削波阈值</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      step={1}
                      disabled={!(audio.declip ?? false)}
                      value={audio.declipT ?? 10}
                      onChange={(event) => setAudio({ declipT: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.declipT ?? 10)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>去削波方法</span>
                  <select
                    className={styles.select}
                    disabled={!(audio.declip ?? false)}
                    value={audio.declipM ?? 0}
                    onChange={(event) => setAudio({ declipM: Number(event.target.value) })}
                  >
                    <option value={0}>叠加</option>
                    <option value={1}>重叠保存</option>
                  </select>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>去削波直方图</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={100}
                      max={9999}
                      step={100}
                      disabled={!(audio.declip ?? false)}
                      value={audio.declipN ?? 1000}
                      onChange={(event) => setAudio({ declipN: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.declipN ?? 1000)}</span>
                  </div>
                </div>
                <label className={styles.hint}>
                  <input
                    type="checkbox"
                    checked={audio.declick ?? false}
                    onChange={(event) => setAudio({ declick: event.target.checked })}
                  />
                  脉冲去噪（去除咔哒 / 突发脉冲噪声）
                </label>
              </div>
                <div className={styles.row}>
                  <span className={styles.label}>去咔哒窗口</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={1}
                      disabled={!(audio.declick ?? false)}
                      value={audio.declickW ?? 55}
                      onChange={(event) => setAudio({ declickW: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.declickW ?? 55)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>去咔哒重叠</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={50}
                      max={95}
                      step={1}
                      disabled={!(audio.declick ?? false)}
                      value={audio.declickO ?? 75}
                      onChange={(event) => setAudio({ declickO: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.declickO ?? 75)}%</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>去咔哒阈值</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      step={1}
                      disabled={!(audio.declick ?? false)}
                      value={audio.declickT ?? 2}
                      onChange={(event) => setAudio({ declickT: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.declickT ?? 2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>去咔哒融合</span>
                  <div className={styles.sliderRow} style={{ flex: 1 }}>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      step={1}
                      disabled={!(audio.declick ?? false)}
                      value={audio.declickB ?? 2}
                      onChange={(event) => setAudio({ declickB: Number(event.target.value) })}
                    />
                    <span className={styles.valueBadge}>{Math.round(audio.declickB ?? 2)}</span>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.label}>去咔哒方法</span>
                  <select
                    className={styles.select}
                    disabled={!(audio.declick ?? false)}
                    value={audio.declickM ?? 0}
                    onChange={(event) => setAudio({ declickM: Number(event.target.value) })}
                  >
                    <option value={0}>叠加</option>
                    <option value={1}>重叠保存</option>
                  </select>
                </div>
            </details>
          </>
        ) : null}

        {draft.kind === 'video' || draft.kind === 'image' || draft.kind === 'adjust' ? (
          <>
            <div className={styles.row}>
              <span className={styles.label}>调色预设</span>
              <div style={{ flex: 1, display: 'flex', gap: 8, alignItems: 'center' }}>
                <select
                  className={styles.select}
                  style={{ flex: 1 }}
                  value={presetId}
                  onChange={(event) => applyPresetFilter(event.target.value)}
                >
                  <option value="">选择预设…</option>
                  {presets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}
                    </option>
                  ))}
                </select>
                <button type="button" className={styles.button} onClick={savePreset}>
                  存为预设
                </button>
                {presetId ? (
                  <button type="button" className={styles.button} onClick={deletePreset}>
                    删除
                  </button>
                ) : null}
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>色温</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  value={draft.filter.temperature ?? 0}
                  onChange={(event) => setFilter({ temperature: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>
                  {draft.filter.temperature === 0
                    ? '中性'
                    : `${draft.filter.temperature! > 0 ? '暖' : '冷'} ${Math.abs(draft.filter.temperature!)}`}
                </span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>色调</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  value={draft.filter.tint ?? 0}
                  onChange={(event) => setFilter({ tint: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>
                  {draft.filter.tint === 0
                    ? '中性'
                    : `${draft.filter.tint! > 0 ? '品红' : '绿'} ${Math.abs(draft.filter.tint!)}`}
                </span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>色相</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  value={draft.filter.hue ?? 0}
                  onChange={(event) => setFilter({ hue: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>{draft.filter.hue ?? 0}°</span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>定向颜色</span>
              <select
                className={styles.select}
                value={draft.filter.hslColor ?? ''}
                onChange={(event) =>
                  setFilter({
                    hslColor: (event.target.value || undefined) as ClipFilter['hslColor'],
                  })
                }
              >
                <option value="">不定向</option>
                <option value="r">红</option>
                <option value="y">黄</option>
                <option value="g">绿</option>
                <option value="c">青</option>
                <option value="b">蓝</option>
                <option value="m">品红</option>
              </select>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>定向饱和</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  disabled={!draft.filter.hslColor}
                  value={draft.filter.hslSaturation ?? 0}
                  onChange={(event) => setFilter({ hslSaturation: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>{draft.filter.hslSaturation ?? 0}</span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>定向明度</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  disabled={!draft.filter.hslColor}
                  value={draft.filter.hslLightness ?? 0}
                  onChange={(event) => setFilter({ hslLightness: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>{draft.filter.hslLightness ?? 0}</span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>定向色相</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  disabled={!draft.filter.hslColor}
                  value={draft.filter.hslHue ?? 0}
                  onChange={(event) => setFilter({ hslHue: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>{draft.filter.hslHue ?? 0}°</span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>阴影冷暖</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  value={draft.filter.balanceShadow ?? 0}
                  onChange={(event) => setFilter({ balanceShadow: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>
                  {draft.filter.balanceShadow === 0
                    ? '中性'
                    : `${draft.filter.balanceShadow! > 0 ? '暖' : '冷'} ${Math.abs(draft.filter.balanceShadow!)}`}
                </span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>中间调冷暖</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  value={draft.filter.balanceMid ?? 0}
                  onChange={(event) => setFilter({ balanceMid: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>
                  {draft.filter.balanceMid === 0
                    ? '中性'
                    : `${draft.filter.balanceMid! > 0 ? '暖' : '冷'} ${Math.abs(draft.filter.balanceMid!)}`}
                </span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>高光冷暖</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  value={draft.filter.balanceHighlight ?? 0}
                  onChange={(event) => setFilter({ balanceHighlight: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>
                  {draft.filter.balanceHighlight === 0
                    ? '中性'
                    : `${draft.filter.balanceHighlight! > 0 ? '暖' : '冷'} ${Math.abs(draft.filter.balanceHighlight!)}`}
                </span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>Gamma</span>
              <div className={styles.sliderRow} style={{ flex: 1 }}>
                <input
                  type="range"
                  min={0.5}
                  max={2.5}
                  step={0.01}
                  value={draft.filter.gamma ?? 1}
                  onChange={(event) => setFilter({ gamma: Number(event.target.value) })}
                />
                <span className={styles.valueBadge}>{(draft.filter.gamma ?? 1).toFixed(2)}</span>
              </div>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>LUT</span>
              <span className={styles.hint} style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {draft.filter.lut ? draft.filter.lut.split(/[\\/]/).pop() : '未选择 .cube 文件'}
              </span>
              <button
                type="button"
                className={styles.button}
                onClick={() =>
                  void pickLutPath().then((path) => {
                    if (path) setFilter({ lut: path });
                  })
                }
              >
                选择
              </button>
              {draft.filter.lut ? (
                <button type="button" className={styles.button} onClick={() => setFilter({ lut: undefined })}>
                  清除
                </button>
              ) : null}
            </div>
            <span className={styles.hint}>色温 / 色调 / Gamma 预览为近似，LUT 仅导出时生效。</span>
            <div className={styles.row}>
              <span className={styles.label}>RGB 曲线</span>
              <div className={styles.curveTabs}>
                {(
                  [
                    ['all', '亮度', '#E2791E'],
                    ['r', 'R', '#ff6b6b'],
                    ['g', 'G', '#4fd07a'],
                    ['b', 'B', '#5b9dff'],
                  ] as const
                ).map(([channel, label, color]) => (
                  <button
                    key={channel}
                    type="button"
                    className={`${styles.curveTab} ${curveChannel === channel ? styles.curveTabActive : ''}`}
                    style={curveChannel === channel ? { color, borderColor: color } : undefined}
                    onClick={() => setCurveChannel(channel)}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  className={styles.curveTab}
                  onClick={() =>
                    setCurve(curveChannel, [
                      { x: 0, y: 0 },
                      { x: 1, y: 1 },
                    ])
                  }
                >
                  重置
                </button>
              </div>
            </div>
            <CurveEditor
              points={(draft.filter.curves ?? defaultCurves())[curveChannel]}
              color={
                curveChannel === 'all'
                  ? '#E2791E'
                  : curveChannel === 'r'
                    ? '#ff6b6b'
                    : curveChannel === 'g'
                      ? '#4fd07a'
                      : '#5b9dff'
              }
              onChange={(points) => setCurve(curveChannel, points)}
            />
            <span className={styles.hint}>曲线仅导出时生效，预览不实时应用。</span>
            <div className={styles.row}>
              <span className={styles.label}>绿幕抠像</span>
              <label className={styles.hint}>
                <input
                  type="checkbox"
                  checked={Boolean(draft.key)}
                  onChange={(event) =>
                    setDraft({ ...draft, key: event.target.checked ? defaultChromaKey() : undefined })
                  }
                />
                启用
              </label>
              {draft.key ? (
                <>
                  <input
                    type="color"
                    className={styles.colorField}
                    value={draft.key.color}
                    onChange={(event) => setKey({ color: event.target.value })}
                  />
                  <span className={styles.hint}>预览不实时抠像，以导出结果为准</span>
                </>
              ) : null}
            </div>
            {draft.key ? (
              <>
                {(
                  [
                    ['similarity', '相似度'],
                    ['blend', '边缘'],
                    ['spill', '溢色'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key} className={styles.row}>
                    <span className={styles.label}>{label}</span>
                    <div className={styles.sliderRow} style={{ flex: 1 }}>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={draft.key?.[key] ?? 0}
                        onChange={(event) => setKey({ [key]: Number(event.target.value) })}
                      />
                      <span className={styles.valueBadge}>
                        {Math.round((draft.key?.[key] ?? 0) * 100)}%
                      </span>
                    </div>
                  </div>
                ))}
              </>
            ) : null}
          </>
        ) : null}

        <div className={styles.row}>
          <span className={styles.label}>曝光</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={-3}
              max={3}
              step={0.1}
              value={draft.filter.exposure ?? 0}
              onChange={(event) => setFilter({ exposure: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{(draft.filter.exposure ?? 0).toFixed(1)} EV</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>亮度</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={-0.5}
              max={0.5}
              step={0.01}
              value={draft.filter.brightness}
              onChange={(event) => setFilter({ brightness: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.brightness * 100)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>对比度</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={-0.5}
              max={0.5}
              step={0.01}
              value={draft.filter.contrast}
              onChange={(event) => setFilter({ contrast: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.contrast * 100)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>自动对比</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.autoContrast ?? 0}
              onChange={(event) => setFilter({ autoContrast: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.autoContrast ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>饱和度</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={-0.5}
              max={0.5}
              step={0.01}
              value={draft.filter.saturation}
              onChange={(event) => setFilter({ saturation: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.saturation * 100)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>自然饱和</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.vibrance ?? 0}
              onChange={(event) => setFilter({ vibrance: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.vibrance ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>模糊</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={20}
              step={0.5}
              value={draft.filter.blur ?? 0}
              onChange={(event) => setFilter({ blur: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.blur ?? 0)}px</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>保边模糊</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.edgeBlur ?? 0}
              onChange={(event) => setFilter({ edgeBlur: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.edgeBlur ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>余晖拖影</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.trail ?? 0}
              onChange={(event) => setFilter({ trail: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.trail ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>发光</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.glow ?? 0}
              onChange={(event) => setFilter({ glow: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.glow ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>锐化</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.sharpen ?? 0}
              onChange={(event) => setFilter({ sharpen: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.sharpen ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>自适应锐化</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.cas ?? 0}
              onChange={(event) => setFilter({ cas: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.cas ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>颗粒</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.grain ?? 0}
              onChange={(event) => setFilter({ grain: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.grain ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>降噪</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.denoise ?? 0}
              onChange={(event) => setFilter({ denoise: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.denoise ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>色彩降噪</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.denoiseChroma ?? 0}
              onChange={(event) => setFilter({ denoiseChroma: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{draft.filter.denoiseChroma ? Math.round(draft.filter.denoiseChroma) : '跟随'}</span>
          </div>
        </div>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.denoiseStrong ?? false}
            onChange={(event) => setFilter({ denoiseStrong: event.target.checked })}
          />
          <span className={styles.checkText}>
            强降噪（nlmeans）
            <span>在常规降噪后再叠加非局部均值降噪，适合高噪点素材。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.bm3d ?? false}
            onChange={(event) => setFilter({ bm3d: event.target.checked })}
          />
          <span className={styles.checkText}>
            三维块匹配降噪（bm3d）
            <span>降噪强度高，编码耗时较长；basic 估计模式，仅导出生效。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.deband ?? false}
            onChange={(event) => setFilter({ deband: event.target.checked })}
          />
          <span className={styles.checkText}>
            去色带（deband）
            <span>消除渐变天空、暗部出现的阶梯状色带。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.deblock ?? false}
            onChange={(event) => setFilter({ deblock: event.target.checked })}
          />
          <span className={styles.checkText}>
            去块效应（deblock）
            <span>消除压缩宏块边缘的方块伪影。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.deblockWeak ?? false}
            disabled={!(draft.filter.deblock ?? false)}
            onChange={(event) => setFilter({ deblockWeak: event.target.checked })}
          />
          <span className={styles.checkText}>
            去块弱档（weak）
            <span>轻微去块，保留边缘细节；关闭则用 strong 强去块。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.deinterlace ?? false}
            onChange={(event) => setFilter({ deinterlace: event.target.checked })}
          />
          <span className={styles.checkText}>
            去隔行（yadif）
            <span>隔行素材转逐行，消除上下场梳齿纹。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.chromaDenoise ?? false}
            onChange={(event) => setFilter({ chromaDenoise: event.target.checked })}
          />
          <span className={styles.checkText}>
            色度降噪（chromanr）
            <span>压制彩色噪点，与亮度降噪互补，适合肤色 / 渐变背景。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.gradfun ?? false}
            onChange={(event) => setFilter({ gradfun: event.target.checked })}
          />
          <span className={styles.checkText}>
            梯度抑制（gradfun）
            <span>去除压缩伪影与大块平滑区域的色带、波纹。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.temporalDenoise ?? false}
            onChange={(event) => setFilter({ temporalDenoise: event.target.checked })}
          />
          <span className={styles.checkText}>
            时域降噪（atadenoise）
            <span>跨帧自适应平滑时序噪点，适合固定机位的视频。</span>
          </span>
        </label>
        <div className={styles.row}>
          <span className={styles.label}>中值降噪</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.tmedian ?? 0}
              onChange={(event) => setFilter({ tmedian: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.tmedian ?? 0)}</span>
          </div>
        </div>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.negative ?? false}
            onChange={(event) => setFilter({ negative: event.target.checked })}
          />
          <span className={styles.checkText}>
            反色（negate）
            <span>对画面取补色，负片效果。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.blackWhite ?? false}
            onChange={(event) => setFilter({ blackWhite: event.target.checked })}
          />
          <span className={styles.checkText}>
            黑白去色（monochrome）
            <span>去除颜色，转为中性黑白片。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.autoWhite ?? false}
            onChange={(event) => setFilter({ autoWhite: event.target.checked })}
          />
          <span className={styles.checkText}>
            自动白平衡（grayworld）
            <span>按灰度世界假设校正画面整体偏色。</span>
          </span>
        </label>
        <div className={styles.row}>
          <span className={styles.label}>色温</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={-100}
              max={100}
              step={1}
              value={draft.filter.colorTemp ?? 0}
              onChange={(event) => setFilter({ colorTemp: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>
              {((draft.filter.colorTemp ?? 0) === 0 ? '中性' : (draft.filter.colorTemp ?? 0) < 0 ? '偏暖' : '偏冷')}
            </span>
          </div>
        </div>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={draft.filter.deFlicker ?? false}
            onChange={(event) => setFilter({ deFlicker: event.target.checked })}
          />
          <span className={styles.checkText}>
            去闪烁（deflicker）
            <span>帧窗均值平滑曝光与灯光频闪。</span>
          </span>
        </label>
        <div className={styles.row}>
          <span className={styles.label}>故障</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.glitch ?? 0}
              onChange={(event) => setFilter({ glitch: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.glitch ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>暗角</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.vignette ?? 0}
              onChange={(event) => setFilter({ vignette: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.vignette ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>像素化</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.pixelize ?? 0}
              onChange={(event) => setFilter({ pixelize: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.pixelize ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>色调分离</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.posterize ?? 0}
              onChange={(event) => setFilter({ posterize: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.posterize ?? 0)}</span>
          </div>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>运动模糊</span>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft.filter.motionBlur ?? 0}
              onChange={(event) => setFilter({ motionBlur: Number(event.target.value) })}
            />
            <span className={styles.valueBadge}>{Math.round(draft.filter.motionBlur ?? 0)}</span>
          </div>
        </div>

        {clip.missing ? (
          <p className={styles.hint} style={{ color: 'var(--danger)' }}>
            这个片段的素材文件找不到了，导出前需要重新定位素材。
          </p>
        ) : null}
      </div>
    </ModalDialog>
  );
}

const SUBTITLE_STYLE_PRESETS: Array<{
  name: string;
  hint: string;
  patch: Partial<ClipText>;
}> = [
  {
    name: '标准白字',
    hint: '白字 + 黑色描边',
    patch: { fontFamily: 'Microsoft YaHei', fontSize: 56, color: '#ffffff', bold: false, outline: true, align: 'center' },
  },
  {
    name: '醒目标题',
    hint: '大号加粗 + 黄色',
    patch: { fontFamily: 'Microsoft YaHei', fontSize: 84, color: '#ffe066', bold: true, outline: true, align: 'center' },
  },
  {
    name: '强调黄字',
    hint: '中等字号 + 加粗',
    patch: { fontFamily: 'Microsoft YaHei', fontSize: 64, color: '#ffd43b', bold: true, outline: true, align: 'center' },
  },
  {
    name: '简洁无描边',
    hint: '小字 + 无描边',
    patch: { fontFamily: 'Microsoft YaHei', fontSize: 42, color: '#ffffff', bold: false, outline: false, align: 'center' },
  },
  {
    name: '字幕条',
    hint: '半透明黑底 + 白字',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 48,
      color: '#ffffff',
      bold: false,
      outline: false,
      align: 'center',
      bgColor: '#000000',
      bgOpacity: 0.6,
      bgPaddingX: 14,
      bgPaddingY: 6,
      bgRadius: 6,
    },
  },
  {
    name: '渐变标题',
    hint: '白到黄渐变 + 加粗',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 72,
      color: '#ffffff',
      bold: true,
      outline: false,
      align: 'center',
      gradientFrom: '#ffffff',
      gradientTo: '#ffe066',
      gradientAngle: 180,
    },
  },
  {
    name: '霓虹粉字',
    hint: '粉色发光阴影',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 64,
      color: '#ff6b9d',
      bold: true,
      outline: false,
      align: 'center',
      shadowColor: '#ff6b9d',
      shadowBlur: 14,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
    },
  },
  {
    name: '对话气泡',
    hint: '深底圆角 + 白字',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 48,
      color: '#ffffff',
      bold: false,
      outline: false,
      align: 'center',
      bgColor: '#1f1f1f',
      bgOpacity: 0.85,
      bgPaddingX: 16,
      bgPaddingY: 8,
      bgRadius: 14,
    },
  },
  {
    name: '青绿科技',
    hint: '浅绿 + 宽字距',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 52,
      color: '#63e6be',
      bold: true,
      outline: false,
      align: 'center',
      letterSpacing: 2,
    },
  },
  {
    name: '新闻粗描边',
    hint: '白字 + 粗黑描边',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 56,
      color: '#ffffff',
      bold: true,
      outline: true,
      outlineColor: '#000000',
      outlineWidth: 4,
      align: 'center',
    },
  },
  {
    name: '橙红渐变',
    hint: '橙到红渐变 + 加粗',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 72,
      color: '#ff922b',
      bold: true,
      outline: false,
      align: 'center',
      gradientFrom: '#ff922b',
      gradientTo: '#e8590c',
      gradientAngle: 180,
    },
  },
  {
    name: '鎏金标题',
    hint: '金到深金渐变 + 宽字距',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 76,
      color: '#ffd43b',
      bold: true,
      outline: false,
      align: 'center',
      letterSpacing: 3,
      gradientFrom: '#ffe066',
      gradientTo: '#e8a30c',
      gradientAngle: 180,
    },
  },
  {
    name: '冷蓝描边',
    hint: '白字 + 蓝色粗描边',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 56,
      color: '#ffffff',
      bold: true,
      outline: true,
      outlineColor: '#1c7ed6',
      outlineWidth: 3,
      align: 'center',
    },
  },
  {
    name: '紫色霓虹',
    hint: '紫色发光阴影',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 64,
      color: '#9775fa',
      bold: true,
      outline: false,
      align: 'center',
      shadowColor: '#9775fa',
      shadowBlur: 16,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
    },
  },
  {
    name: '天青渐变',
    hint: '青到蓝渐变 + 加粗宽字距',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 72,
      color: '#63e6be',
      bold: true,
      outline: false,
      align: 'center',
      letterSpacing: 2,
      gradientFrom: '#63e6be',
      gradientTo: '#1c7ed6',
      gradientAngle: 180,
    },
  },
  {
    name: '奶油气泡',
    hint: '暖米底圆角 + 深棕字',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 48,
      color: '#5c3d1e',
      bold: false,
      outline: false,
      align: 'center',
      bgColor: '#ffe8cc',
      bgOpacity: 0.92,
      bgPaddingX: 16,
      bgPaddingY: 8,
      bgRadius: 14,
    },
  },
  {
    name: '墨绿字幕条',
    hint: '深绿半透底 + 白字',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 48,
      color: '#ffffff',
      bold: false,
      outline: false,
      align: 'center',
      bgColor: '#1b4332',
      bgOpacity: 0.72,
      bgPaddingX: 14,
      bgPaddingY: 6,
      bgRadius: 6,
    },
  },
  {
    name: '柠檬气泡',
    hint: '浅黄底 + 深棕字圆角',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 48,
      color: '#5f3d00',
      bold: false,
      outline: false,
      align: 'center',
      bgColor: '#fff3bf',
      bgOpacity: 0.92,
      bgPaddingX: 16,
      bgPaddingY: 8,
      bgRadius: 14,
    },
  },
  {
    name: '冰蓝描边',
    hint: '白字 + 冰蓝粗描边',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 56,
      color: '#ffffff',
      bold: true,
      outline: true,
      outlineColor: '#74c0fc',
      outlineWidth: 3,
      align: 'center',
    },
  },
  {
    name: '珊瑚霓虹',
    hint: '珊瑚粉发光阴影',
    patch: {
      fontFamily: 'Microsoft YaHei',
      fontSize: 64,
      color: '#ff8787',
      bold: true,
      outline: false,
      align: 'center',
      shadowColor: '#ff8787',
      shadowBlur: 16,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
    },
  },
];

function formatCueTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = (safe % 60).toFixed(1).padStart(4, '0');
  return `${minutes}:${rest}`;
}

function SubtitleListDialog({ onClose }: { onClose: () => void }) {
  const project = useAppStore((state) => state.project);
  const tracks = project.tracks.filter((track) => track.type === 'subtitle');
  const clips = tracks.flatMap((track) =>
    track.clips
      .filter((clip) => clip.kind === 'text')
      .map((clip) => ({ clip, trackId: track.id, trackName: track.name })),
  );
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(clips.map(({ clip }) => [clip.id, clip.text?.content ?? ''])),
  );
  const [timing, setTiming] = useState<Record<string, { start: string; duration: string }>>(() =>
    Object.fromEntries(
      clips.map(({ clip }) => [
        clip.id,
        { start: clip.start.toFixed(1), duration: clipDuration(clip).toFixed(1) },
      ]),
    ),
  );
  const [trackFilter, setTrackFilter] = useState('all');
  const [styleSize, setStyleSize] = useState(56);
  const [styleColor, setStyleColor] = useState('#ffffff');
  const [status, setStatus] = useState<string | null>(null);

  const visible = trackFilter === 'all' ? clips : clips.filter((item) => item.trackId === trackFilter);
  const changed = clips.filter(({ clip }) => {
    const contentChanged = (draft[clip.id] ?? '') !== (clip.text?.content ?? '');
    const entry = timing[clip.id];
    if (!entry) return contentChanged;
    const startChanged = Math.abs(Number(entry.start) - clip.start) > 0.05;
    const durationChanged = Math.abs(Number(entry.duration) - clipDuration(clip)) > 0.05;
    return contentChanged || startChanged || durationChanged;
  });

  const saveItems = () => {
    if (!changed.length) {
      setStatus('没有需要保存的修改');
      return;
    }
    const state = useAppStore.getState();
    const adjusted = state.updateSubtitleItems(
      changed.map(({ clip }) => {
        const entry = timing[clip.id];
        return {
          id: clip.id,
          content: draft[clip.id] ?? '',
          start: entry ? Number(entry.start) : clip.start,
          duration: entry ? Number(entry.duration) : clipDuration(clip),
        };
      }),
    );

    const latest = useAppStore.getState().project;
    const nextTiming: Record<string, { start: string; duration: string }> = { ...timing };
    for (const track of latest.tracks) {
      if (track.type !== 'subtitle') continue;
      for (const clip of track.clips) {
        if (!changed.some((item) => item.clip.id === clip.id)) continue;
        nextTiming[clip.id] = {
          start: clip.start.toFixed(1),
          duration: clipDuration(clip).toFixed(1),
        };
      }
    }
    setTiming(nextTiming);
    setStatus(
      adjusted
        ? `已保存 ${changed.length} 条字幕，其中 ${adjusted} 条因重叠被自动错开或截短`
        : `已保存 ${changed.length} 条字幕`,
    );
  };

  const applyPreset = (patch: Partial<ClipText>) => {
    useAppStore.getState().applySubtitleStyle(patch);
    if (patch.fontSize) setStyleSize(patch.fontSize);
    if (patch.color) setStyleColor(patch.color);
    setStatus('已把样式应用到全部字幕');
  };

  const tidyOverlaps = () => {
    const adjusted = useAppStore.getState().tidySubtitles();
    const latest = useAppStore.getState().project;
    const nextTiming: Record<string, { start: string; duration: string }> = { ...timing };
    for (const track of latest.tracks) {
      if (track.type !== 'subtitle') continue;
      for (const clip of track.clips) {
        nextTiming[clip.id] = {
          start: clip.start.toFixed(1),
          duration: clipDuration(clip).toFixed(1),
        };
      }
    }
    setTiming(nextTiming);
    setStatus(adjusted ? `已整理 ${adjusted} 条字幕，消除时间重叠` : '字幕之间没有时间重叠');
  };

  return (
    <ModalDialog
      title="字幕列表与批量样式"
      width={780}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={styles.button} onClick={onClose}>
            关闭
          </button>
          <button type="button" className={styles.primary} disabled={!changed.length} onClick={saveItems}>
            保存修改
          </button>
        </>
      }
    >
      <div className={styles.subtitleDialog}>
        <div className={styles.subtitleStyleBar}>
          <div className={styles.subtitleStyleTitle}>
            <span>统一字幕样式</span>
            <span className={styles.hint}>立即应用到全部字幕片段</span>
          </div>
          <div className={styles.subtitlePresets}>
            {SUBTITLE_STYLE_PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                className={styles.subtitlePreset}
                title={preset.hint}
                onClick={() => applyPreset(preset.patch)}
              >
                <span className={styles.subtitlePresetName}>{preset.name}</span>
                <span className={styles.subtitlePresetHint}>{preset.hint}</span>
              </button>
            ))}
          </div>
          <div className={styles.subtitleCustomRow}>
            <span className={styles.label}>字号</span>
            <NumberInput
              className={styles.field}
              min={12}
              max={200}
              value={styleSize}
              onChange={setStyleSize}
            />
            <span className={styles.label}>颜色</span>
            <input
              type="color"
              className={styles.colorInput}
              value={styleColor}
              onChange={(event) => setStyleColor(event.target.value)}
            />
            <button
              type="button"
              className={styles.primary}
              onClick={() => applyPreset({ fontSize: styleSize, color: styleColor })}
            >
              应用字号与颜色
            </button>
          </div>
        </div>

        <div className={styles.subtitleListHeader}>
          <span>字幕内容</span>
          <span className={styles.hint}>
            共 {clips.length} 条；可直接改开始时间和时长（秒），重叠时会自动错开或截短
          </span>
          {tracks.length > 1 ? (
            <select
              className={styles.select}
              value={trackFilter}
              onChange={(event) => setTrackFilter(event.target.value)}
            >
              <option value="all">全部字幕轨</option>
              {tracks.map((track) => (
                <option key={track.id} value={track.id}>
                  {track.name}
                </option>
              ))}
            </select>
          ) : null}
          <button
            type="button"
            className={styles.button}
            disabled={!clips.length}
            onClick={tidyOverlaps}
          >
            整理重叠
          </button>
        </div>

        {visible.length ? (
          <div className={styles.subtitleList}>
            <div className={styles.subtitleColumns}>
              <span>序号</span>
              <span>开始 / 时长（秒）</span>
              <span>内容</span>
              <span>操作</span>
            </div>
            {visible.map(({ clip }, index) => {
              const entry = timing[clip.id] ?? {
                start: clip.start.toFixed(1),
                duration: clipDuration(clip).toFixed(1),
              };
              return (
              <div key={clip.id} className={styles.subtitleRow}>
                <span className={styles.subtitleIndex}>{index + 1}</span>
                <div className={styles.subtitleTimeCol}>
                  <div className={styles.subtitleTimeInputs}>
                    <input
                      type="number"
                      className={styles.timeField}
                      min={0}
                      step={0.1}
                      value={entry.start}
                      title="开始时间（秒）"
                      onChange={(event) =>
                        setTiming((value) => ({
                          ...value,
                          [clip.id]: { ...entry, start: event.target.value },
                        }))
                      }
                    />
                    <input
                      type="number"
                      className={styles.timeField}
                      min={0.1}
                      step={0.1}
                      value={entry.duration}
                      title="时长（秒）"
                      onChange={(event) =>
                        setTiming((value) => ({
                          ...value,
                          [clip.id]: { ...entry, duration: event.target.value },
                        }))
                      }
                    />
                  </div>
                  <button
                    type="button"
                    className={styles.subtitleTime}
                    title="跳到这条字幕"
                    onClick={() => {
                      useAppStore.getState().selectClip(clip.id);
                      useAppStore.getState().setPlayhead(clip.start + 0.02);
                    }}
                  >
                    {formatCueTime(Number(entry.start))} · {Number(entry.duration).toFixed(1)}s
                  </button>
                </div>
                <textarea
                  className={styles.subtitleInput}
                  rows={1}
                  value={draft[clip.id] ?? ''}
                  placeholder="输入字幕内容"
                  onChange={(event) =>
                    setDraft((value) => ({ ...value, [clip.id]: event.target.value }))
                  }
                  onKeyDown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                      event.preventDefault();
                      saveItems();
                    }
                  }}
                />
                <button
                  type="button"
                  className={styles.subtitleDelete}
                  title="删除这条字幕"
                  onClick={() => {
                    const state = useAppStore.getState();
                    state.selectClip(clip.id);
                    state.deleteSelected();
                    setStatus('已删除 1 条字幕');
                  }}
                >
                  删除
                </button>
              </div>
              );
            })}
          </div>
        ) : (
          <div className={styles.subtitleEmpty}>
            {clips.length
              ? '当前字幕轨没有字幕'
              : '工程里还没有字幕，先用工具栏的「插入字幕」或导入 SRT 添加。'}
          </div>
        )}

        {status ? <div className={styles.subtitleStatus}>{status}</div> : null}
      </div>
    </ModalDialog>
  );
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useAppStore((state) => state.settings);

  return (
    <ModalDialog
      title="设置"
      width={520}
      onClose={onClose}
      footer={
        <button type="button" className={styles.primary} onClick={onClose}>
          完成
        </button>
      }
    >
      <div className={styles.form}>
        <div className={styles.row}>
          <span className={styles.label}>界面主题</span>
          <div className={styles.segmented} style={{ flex: 1 }}>
            {(['dark', 'light', 'system'] as const).map((theme) => (
              <button
                key={theme}
                type="button"
                className={`${styles.segment} ${settings.theme === theme ? styles.segmentActive : ''}`}
                onClick={() => useAppStore.getState().setTheme(theme)}
              >
                {theme === 'dark' ? '暗色' : theme === 'light' ? '亮色' : '跟随系统'}
              </button>
            ))}
          </div>
        </div>

        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={settings.snap}
            onChange={(event) => useAppStore.getState().setSetting('snap', event.target.checked)}
          />
          <span className={styles.checkText}>
            片段吸附
            <span>拖动片段或播放头时，自动对齐到相邻片段边界。</span>
          </span>
        </label>

        <div className={styles.row}>
          <label className={styles.label}>吸附灵敏度</label>
          <select
            className={styles.select}
            value={settings.snapStrength}
            disabled={!settings.snap}
            onChange={(event) =>
              useAppStore
                .getState()
                .setSetting('snapStrength', event.target.value as 'low' | 'medium' | 'high' | 'custom')
            }
          >
            <option value="low">低（窄窗口）</option>
            <option value="medium">中（默认）</option>
            <option value="high">高（宽窗口）</option>
            <option value="custom">自定义…</option>
          </select>
          {settings.snapStrength === 'custom' && (
            <NumberInput
              className={styles.field}
              value={settings.snapCustomPx}
              min={2}
              max={30}
              step={1}
              disabled={!settings.snap}
              placeholder="吸附窗口像素"
              onChange={(n) => useAppStore.getState().setSetting('snapCustomPx', n)}
            />
          )}
        </div>

        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={settings.askSplitAudio}
            onChange={(event) => useAppStore.getState().setSetting('askSplitAudio', event.target.checked)}
          />
          <span className={styles.checkText}>
            导入视频时询问分离音频
            <span>含音轨的视频导入后，询问是否把声音抽成独立音频素材。</span>
          </span>
        </label>

        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={settings.autosave}
            onChange={(event) => useAppStore.getState().setSetting('autosave', event.target.checked)}
          />
          <span className={styles.checkText}>
            自动保存
            <span>编辑后自动保存一份快照，异常退出后可在下次启动时恢复。</span>
          </span>
        </label>

        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={settings.showSafeFrame}
            onChange={(event) => useAppStore.getState().setSetting('showSafeFrame', event.target.checked)}
          />
          <span className={styles.checkText}>
            预览安全框
            <span>在预览画面叠加 90% 动作安全框虚线，提醒关键内容不要贴边。</span>
          </span>
        </label>

        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={settings.showGrid}
            onChange={(event) => useAppStore.getState().setSetting('showGrid', event.target.checked)}
          />
          <span className={styles.checkText}>
            预览三分网格
            <span>在预览画面叠加九宫格参考线，便于按三分法构图。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={settings.showScope}
            onChange={(event) => useAppStore.getState().setSetting('showScope', event.target.checked)}
          />
          <span className={styles.checkText}>
            示波器
            <span>在预览下方显示直方图、亮度波形与矢量图仪表。</span>
          </span>
        </label>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={settings.useProxy}
            onChange={(event) => useAppStore.getState().setSetting('useProxy', event.target.checked)}
          />
          <span className={styles.checkText}>
            预览使用代理
            <span>对已生成代理的视频用低清代理解码；关闭后预览与导出均走原片。</span>
          </span>
        </label>

        <div className={styles.row}>
          <span className={styles.label}>撤销步数</span>
          <NumberInput
            className={styles.field}
            min={10}
            max={500}
            step={10}
            value={settings.historyLimit}
            onChange={(n) =>
              useAppStore.getState().setSetting('historyLimit', Math.max(10, Math.min(500, Math.round(n))))
            }
          />
          <span className={styles.hint}>可撤销 / 重做的历史条数，范围 10–500。</span>
        </div>

        <div className={styles.row}>
          <span className={styles.label}>视频引擎</span>
          <span className={styles.checkText}>
            内置 ffmpeg
            <span>随安装包提供，导出与音频分离自动使用，无需安装或配置。</span>
          </span>
        </div>

        <div className={styles.row}>
          <span className={styles.label}>素材缓存</span>
          <button
            type="button"
            className={styles.button}
            onClick={() => {
              void clearMediaCache()
                .then(() => useAppStore.getState().setNotice('已清理打包工程的素材缓存'))
                .catch((error: Error) => useAppStore.getState().setNotice(`清理失败：${error.message}`));
            }}
          >
            清理缓存
          </button>
          <span className={styles.hint}>打开「包含素材」的工程时会解压到应用缓存目录。</span>
        </div>

        <p className={styles.hint}>
          内置 ffmpeg 为 GPL 构建，许可信息见「关于」。
        </p>
      </div>
    </ModalDialog>
  );
}

const SHORTCUTS: { keys: string; label: string }[] = [
  { keys: 'Ctrl+N', label: '新建工程' },
  { keys: 'Ctrl+O', label: '打开工程' },
  { keys: 'Ctrl+S', label: '保存工程' },
  { keys: 'Ctrl+Shift+S', label: '另存为' },
  { keys: 'Ctrl+I', label: '导入媒体' },
  { keys: 'Ctrl+E', label: '导出' },
  { keys: 'Ctrl+Z', label: '撤销' },
  { keys: 'Ctrl+Y / Ctrl+Shift+Z', label: '重做' },
  { keys: 'Ctrl+K', label: '在播放头分割' },
  { keys: 'Ctrl+C / Ctrl+V', label: '复制 / 粘贴片段' },
  { keys: 'Ctrl+D', label: '再制片段' },
  { keys: 'Delete / Backspace', label: '删除选中片段' },
  { keys: 'Shift+Delete', label: '波纹删除（补齐空隙）' },
  { keys: 'M', label: '在播放头添加标记' },
  { keys: 'Space', label: '播放 / 暂停' },
  { keys: '← / →', label: '前后一帧' },
  { keys: 'Home', label: '回到开头' },
  { keys: 'End', label: '跳到结尾' },
  { keys: 'Ctrl+= / Ctrl+-', label: '时间线放大 / 缩小' },
  { keys: 'Ctrl+Shift+F', label: '时间线适配窗口' },
  { keys: 'T', label: '插入字幕片段' },
];

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <ModalDialog
      title="快捷键"
      width={560}
      onClose={onClose}
      footer={
        <button type="button" className={styles.button} onClick={onClose}>
          关闭
        </button>
      }
    >
      <div className={styles.shortcutGrid}>
        {SHORTCUTS.map((item) => (
          <div key={item.keys} className={styles.listRow}>
            <span>{item.label}</span>
            <span className={styles.kbd}>{item.keys}</span>
          </div>
        ))}
      </div>
    </ModalDialog>
  );
}

const QUEUE_STATUS_META: Record<ExportTask['status'], { label: string; className?: string }> = {
  queued: { label: '排队中' },
  rendering: { label: '渲染中' },
  done: { label: '完成', className: styles.statusOk },
  failed: { label: '失败', className: styles.statusBad },
  canceled: { label: '已取消' },
};

function QueueDialog({ onClose }: { onClose: () => void }) {
  const queueTasks = useAppStore((state) => state.queueTasks);
  const queueRunning = useAppStore((state) => state.queueRunning);
  const cancelQueueTask = useAppStore((state) => state.cancelQueueTask);
  const retryQueueTask = useAppStore((state) => state.retryQueueTask);
  const clearFinishedQueue = useAppStore((state) => state.clearFinishedQueue);
  const startQueueRender = useAppStore((state) => state.startQueueRender);

  const hasPending = queueTasks.some((task) => task.status === 'queued');
  const hasFinished = queueTasks.some(
    (task) => task.status === 'done' || task.status === 'failed' || task.status === 'canceled',
  );

  return (
    <ModalDialog
      title="导出队列"
      width={560}
      blocking={queueRunning}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={styles.button} onClick={clearFinishedQueue} disabled={!hasFinished}>
            清理已结束
          </button>
          <button type="button" className={styles.button} onClick={onClose} disabled={queueRunning}>
            关闭
          </button>
          <button
            type="button"
            className={styles.primary}
            onClick={() => void startQueueRender()}
            disabled={queueRunning || !hasPending}
          >
            {queueRunning ? '渲染中…' : '开始渲染'}
          </button>
        </>
      }
    >
      <div className={styles.form}>
        {queueTasks.length === 0 ? (
          <p className={styles.hint}>队列为空：在导出对话框中选择「加入队列」，可把多个导出任务排队后台串行渲染。</p>
        ) : (
          <div className={styles.list}>
            {queueTasks.map((task) => {
              const meta = QUEUE_STATUS_META[task.status];
              const progress = task.status === 'done' ? 1 : task.progress;
              return (
                <div
                  key={task.id}
                  className={styles.listRow}
                  style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ fontWeight: 600 }}>{task.project.name || '未命名工程'}</span>
                    <span className={meta.className}>{meta.label}</span>
                  </div>
                  <div className={styles.stageText}>{task.options.outputPath}</div>
                  <div className={styles.progressTrack}>
                    <div className={styles.progressFill} style={{ width: `${Math.round(progress * 100)}%` }} />
                  </div>
                  {task.error ? <div className={styles.statusBad}>{task.error.split('\n').slice(-2).join('\n')}</div> : null}
                  <div style={{ display: 'flex', gap: 8 }}>
                    {(task.status === 'failed' || task.status === 'canceled') && (
                      <button type="button" className={styles.button} onClick={() => retryQueueTask(task.id)}>
                        重试
                      </button>
                    )}
                    {(task.status === 'queued' || task.status === 'rendering') && (
                      <button type="button" className={styles.button} onClick={() => cancelQueueTask(task.id)}>
                        取消
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}

function HistoryDialog({ onClose }: { onClose: () => void }) {
  const past = useAppStore((state) => state.past);
  const jumpHistory = useAppStore((state) => state.jumpHistory);

  // 倒序展示：最近一步在最上；row.index 为 past 正序索引，供回跳使用
  const rows = past.map((_, reverseK) => {
    const index = past.length - 1 - reverseK;
    const entry = past[index];
    return { index, summary: summarizeProject(entry.project), meta: entry.meta };
  });

  return (
    <ModalDialog
      title="撤销历史"
      width={520}
      onClose={onClose}
      footer={
        <button type="button" className={styles.button} onClick={onClose}>
          关闭
        </button>
      }
    >
      <div className={styles.form}>
        {rows.length === 0 ? (
          <p className={styles.hint}>暂无历史记录，编辑工程后这里会留下可回跳的步骤。</p>
        ) : (
          <div className={styles.list}>
            {rows.map((row, reverseK) => (
              <button
                key={row.index}
                type="button"
                className={styles.listRow}
                style={{ width: '100%', textAlign: 'left' }}
                onClick={() => jumpHistory(row.index)}
              >
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontWeight: 600 }}>{row.summary.name || '未命名工程'}</span>
                  <span className={styles.stageText}>
                    {row.meta.label} ·{' '}
                    {new Date(row.meta.time).toLocaleString('zh-CN', { hour12: false })}
                  </span>
                </span>
                <span className={reverseK === 0 ? styles.statusOk : styles.stageText}>
                  {reverseK === 0 ? '最近一步' : `第 ${row.index + 1} 步`}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}

function WelcomeDialog({ onClose }: { onClose: () => void }) {
  const openDialog = useAppStore((state) => state.openDialog);
  const [recent] = useState<RecentProject[]>(() => readRecent());

  const openRecent = (path: string) => {
    if (confirmDiscardChanges()) void openProjectFile(path);
  };

  return (
    <ModalDialog title="欢迎使用 OkVideo" width={560} onClose={onClose}>
      <div className={styles.welcomeHero}>
        <span className={styles.welcomeLogo}>
          <Logo size={34} />
        </span>
        <span className={styles.welcomeTitle}>OkVideo</span>
        <span className={styles.welcomeSub}>多轨道视频编辑器</span>
      </div>
      <div className={styles.welcomeActions}>
        <button
          type="button"
          className={styles.welcomePrimary}
          onClick={() => openDialog('new')}
        >
          <Icon name="plus" size={16} />
          新建工程
        </button>
        <button
          type="button"
          className={styles.welcomeSecondary}
          onClick={() => void openProjectDialog()}
        >
          <Icon name="folder" size={16} />
          打开工程…
        </button>
      </div>
      <div className={styles.welcomeRecent}>
        <span className={styles.welcomeRecentLabel}>最近工程</span>
        {recent.length === 0 ? (
          <p className={styles.hint}>暂无最近工程，打开或保存过的工程会列在这里。</p>
        ) : (
          <div className={styles.list}>
            {recent.map((entry) => (
              <button
                key={entry.path}
                type="button"
                className={styles.listRow}
                style={{ width: '100%', textAlign: 'left' }}
                title={entry.path}
                onClick={() => openRecent(entry.path)}
              >
                <span style={{ fontWeight: 600 }}>{entry.name}</span>
                <span className={styles.stageText}>{entry.path}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}

function VersionHistoryDialog({ onClose }: { onClose: () => void }) {
  const filePath = useAppStore((state) => state.filePath);
  const packMedia = useAppStore((state) => state.packMedia);
  const setLoadedProject = useAppStore((state) => state.setLoadedProject);
  const [versions, setVersions] = useState<ProjectVersion[]>(() => readVersions(filePath ?? ''));

  const refresh = () => setVersions(readVersions(filePath ?? ''));

  const rollback = (version: ProjectVersion) => {
    if (!confirmDiscardChanges()) return;
    const loaded: LoadedProject = {
      project: version.snapshot,
      filePath: filePath ?? '',
      packMedia,
    };
    setLoadedProject(loaded);
    onClose();
  };

  const remove = (id: string) => {
    removeVersion(filePath ?? '', id);
    refresh();
  };

  const clear = () => {
    clearVersions(filePath ?? '');
    refresh();
  };

  const formatTime = (t: number) =>
    new Date(t).toLocaleString('zh-CN', { hour12: false });

  return (
    <ModalDialog
      title="版本历史"
      width={560}
      onClose={onClose}
      footer={
        <>
          {versions.length > 0 ? (
            <button type="button" className={styles.button} onClick={clear}>
              清空历史
            </button>
          ) : null}
          <button type="button" className={styles.button} onClick={onClose}>
            关闭
          </button>
        </>
      }
    >
      <div className={styles.form}>
        {versions.length === 0 ? (
          <p className={styles.hint}>暂无版本历史，保存工程后会自动留下可回溯的快照。</p>
        ) : (
          <div className={styles.list}>
            {versions.map((version, index) => (
              <div key={version.id} className={styles.listRow} style={{ width: '100%', gap: 10 }}>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: 600 }}>{version.projectName || '未命名工程'}</span>
                  <span className={styles.stageText}>
                    {version.clips} 个片段 · {formatDuration(version.duration)}
                    {version.note ? ` · ${version.note}` : ''}
                  </span>
                  <span className={styles.stageText}>{formatTime(version.savedAt)}</span>
                </span>
                {index === 0 ? <span className={styles.statusOk}>当前之前</span> : null}
                <button type="button" className={styles.button} onClick={() => rollback(version)}>
                  回滚到此版本
                </button>
                <button type="button" className={styles.button} onClick={() => void saveVersionCopy(version)}>
                  另存副本
                </button>
                <button type="button" className={styles.button} onClick={() => remove(version.id)}>
                  移除
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}

function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <ModalDialog
      title="关于 OkVideo"
      width={440}
      onClose={onClose}
      footer={
        <button type="button" className={styles.button} onClick={onClose}>
          关闭
        </button>
      }
    >
      <div className={styles.about}>
        <div className={styles.aboutBrand}>
          <span className={styles.aboutLogo}>
            <Logo size={26} />
          </span>
          <span className={styles.aboutBrandText}>
            <span className={styles.aboutName}>OkVideo</span>
            <span className={styles.aboutBadge}>
              v{__APP_VERSION__} · MIT
            </span>
          </span>
        </div>
        <p className={styles.aboutDesc}>
          多轨道视频编辑器：视频轨、叠加轨（画中画）、字幕轨、音频轨，支持分割、复制、删除、
          裁剪变速、转场与吸附。工程文件 `.okvideo` 是 zip 压缩包，可选择是否包含素材。
        </p>
        <div className={styles.aboutMeta}>
          <span className={styles.aboutMetaLabel}>项目地址</span>
          <a
            className={styles.aboutLink}
            href="https://github.com/LL-Store/OkVideo"
            onClick={(event) => {
              event.preventDefault();
              void openProjectPage().catch((error) =>
                useAppStore.getState().setNotice(`打开项目主页失败：${(error as Error).message}`),
              );
            }}
          >
            https://github.com/LL-Store/OkVideo
          </a>
        </div>
        <p className={styles.aboutLegal}>
          内置 FFmpeg 为 GPL v3 构建，许可证全文随安装包分发（resources/ffmpeg/COPYING.GPLv3.txt），
          来源与源码获取方式见 THIRD_PARTY_NOTICES.md。
        </p>
      </div>
    </ModalDialog>
  );
}

/** 缺失素材重新链接：按原始路径分组，每组选择一个替换文件 */
function RelinkDialog({ onClose }: { onClose: () => void }) {
  const project = useAppStore((state) => state.project);
  const [working, setWorking] = useState<string | null>(null);

  const groups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; path: string; kind: Clip['kind']; clipIds: string[] }
    >();
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.kind === 'text' || clip.kind === 'color') continue;
        if (!clip.missing && clip.source) continue;
        const key = clip.source || `clip:${clip.id}`;
        const group = map.get(key) ?? {
          key,
          name: clip.name,
          path: clip.source,
          kind: clip.kind,
          clipIds: [],
        };
        group.clipIds.push(clip.id);
        map.set(key, group);
      }
    }
    return Array.from(map.values());
  }, [project]);

  return (
    <ModalDialog
      title="重新链接缺失素材"
      width={640}
      onClose={onClose}
      footer={
        <button type="button" className={styles.button} onClick={onClose}>
          关闭
        </button>
      }
    >
      <div className={styles.form}>
        {groups.length ? (
          <>
            <p className={styles.hint}>
              下面这些片段的素材找不到了。为每项选择一个新文件，所有引用同一路径的片段会一起更新。
            </p>
            <div className={styles.relinkList}>
              {groups.map((group) => (
                <div key={group.key} className={styles.relinkRow}>
                  <div className={styles.relinkInfo}>
                    <span className={styles.relinkName}>
                      {group.name}
                      <span className={styles.relinkKind}>
                        {group.kind === 'video'
                          ? '视频'
                          : group.kind === 'audio'
                            ? '音频'
                            : '图片'}
                      </span>
                      {group.clipIds.length > 1 ? (
                        <span className={styles.relinkKind}>{group.clipIds.length} 个片段</span>
                      ) : null}
                    </span>
                    <span className={styles.relinkPath} title={group.path}>
                      {group.path || '（工程里没有记录路径）'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={working !== null}
                    onClick={() => {
                      setWorking(group.key);
                      void relinkClips(group.clipIds).finally(() => setWorking(null));
                    }}
                  >
                    {working === group.key ? '读取中…' : '重新定位…'}
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className={styles.hint}>所有素材都已就位，没有需要重新链接的片段。</p>
        )}
      </div>
    </ModalDialog>
  );
}

/** 批量换源：为选中的多个媒体片段逐段选择新素材，互不联动 */
function BatchReplaceDialog({ onClose }: { onClose: () => void }) {
  const project = useAppStore((state) => state.project);
  const selection = useAppStore((state) => state.selection);
  const [working, setWorking] = useState<string | null>(null);

  const clips = useMemo(
    () => selectBatchReplaceable(project, selection),
    [project, selection],
  );

  const kindLabel = (clip: Clip): string =>
    clip.kind === 'video' ? '视频' : clip.kind === 'audio' ? '音频' : '图片';

  return (
    <ModalDialog
      title="批量替换素材"
      width={640}
      onClose={onClose}
      footer={
        <button type="button" className={styles.button} onClick={onClose}>
          关闭
        </button>
      }
    >
      <div className={styles.form}>
        {clips.length ? (
          <>
            <p className={styles.hint}>
              为选中的每个片段分别选择新文件；各段独立替换，不联动其他同源片段。
            </p>
            <div className={styles.relinkList}>
              {clips.map((clip) => (
                <div key={clip.id} className={styles.relinkRow}>
                  <div className={styles.relinkInfo}>
                    <span className={styles.relinkName}>
                      {clip.name}
                      <span className={styles.relinkKind}>{kindLabel(clip)}</span>
                    </span>
                    <span className={styles.relinkPath} title={clip.source}>
                      {clip.source || '（工程里没有记录路径）'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={working !== null}
                    onClick={() => {
                      setWorking(clip.id);
                      void replaceClipOne(clip.id).finally(() => setWorking(null));
                    }}
                  >
                    {working === clip.id ? '读取中…' : '选择…'}
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className={styles.hint}>先在时间线选中要替换的媒体片段，再打开批量替换。</p>
        )}
      </div>
    </ModalDialog>
  );
}

/** 启动时恢复自动保存 */
function RecoveryDialog({ onClose }: { onClose: () => void }) {
  const snapshot = useAppStore((state) => state.recovery);
  if (!snapshot) return null;

  const clips = snapshot.project.tracks.reduce((sum, track) => sum + track.clips.length, 0);
  const when = snapshot.savedAt
    ? new Date(snapshot.savedAt).toLocaleString('zh-CN', { hour12: false })
    : '未知时间';
  const original = snapshot.filePath;

  return (
    <ModalDialog
      title="发现未保存的自动保存"
      width={520}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={styles.button}
            onClick={() => useAppStore.getState().discardAutosave()}
          >
            丢弃
          </button>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className={styles.primary}
            onClick={() => void recoverAutosaveProject()}
          >
            恢复工程
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <p className={styles.hint} style={{ lineHeight: 1.8 }}>
          上次编辑「{snapshot.project.name}」时留下了自动保存快照：
          <br />
          {snapshot.project.tracks.length} 条轨道 · {clips} 个片段 · 保存于 {when}
        </p>
        {original ? (
          <p className={styles.hint}>
            原工程：<span className={styles.relinkPath}>{original}</span>
            <br />
            恢复后会作为未保存工程打开，不会直接覆盖原文件，请另存为新工程。
          </p>
        ) : null}
      </div>
    </ModalDialog>
  );
}

function SplitAudioDialog({ onClose }: { onClose: () => void }) {
  const candidates = useAppStore((state) => state.splitAudioCandidates);
  const [remember, setRemember] = useState(false);
  const [working, setWorking] = useState(false);

  const finish = () => {
    const store = useAppStore.getState();
    store.closeDialog();
    store.setSplitAudioCandidates([]);
  };

  const keepTogether = () => {
    if (remember) useAppStore.getState().setSetting('askSplitAudio', false);
    finish();
  };

  const splitAudio = async () => {
    if (working) return;
    setWorking(true);
    const store = useAppStore.getState();
    if (remember) store.setSetting('askSplitAudio', false);
    store.setBusy('正在分离音频…');
    try {
      const { audioAssets, failures } = await extractAudioFromVideos(candidates, (done, total, name) => {
        useAppStore.getState().setBusy(`正在分离音频 ${Math.min(done + 1, total)}/${total}：${name}`);
      });
      const ids = new Set(candidates.map((asset) => asset.id));
      const current = useAppStore.getState().assets;
      const updated = current.map((asset) => (ids.has(asset.id) ? { ...asset, hasAudio: false } : asset));
      useAppStore.getState().setAssets([...updated, ...audioAssets]);
      useAppStore
        .getState()
        .setNotice(
          [
            audioAssets.length ? `已分离出 ${audioAssets.length} 个音频素材` : '',
            failures.length ? `${failures.length} 个失败：${failures[0]}` : '',
          ]
            .filter(Boolean)
            .join('；') || '没有分离出音频',
        );
    } catch (error) {
      useAppStore.getState().setNotice(`分离音频失败：${(error as Error).message}`);
    } finally {
      useAppStore.getState().setBusy(null);
      setWorking(false);
      finish();
    }
  };

  return (
    <ModalDialog
      title="分离视频里的声音？"
      width={480}
      blocking={working}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={styles.button} onClick={keepTogether} disabled={working}>
            保留原样
          </button>
          <button type="button" className={styles.primary} onClick={() => void splitAudio()} disabled={working}>
            {working ? '正在分离…' : '分离音频'}
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <p className={styles.hint} style={{ lineHeight: 1.8 }}>
          检测到 {candidates.length} 个视频含音轨。分离后视频会静音，声音变成独立音频素材放进素材库，
          可以单独放到音频轨上调整音量、裁剪或替换。
        </p>
        <div className={styles.list}>
          {candidates.slice(0, 6).map((asset) => (
            <div key={asset.id} className={styles.listRow}>
              <span>{asset.name}</span>
              <span className={styles.hint}>{formatDuration(asset.duration)}</span>
            </div>
          ))}
          {candidates.length > 6 ? (
            <div className={styles.hint}>还有 {candidates.length - 6} 个视频…</div>
          ) : null}
        </div>
        <label className={styles.checkRow}>
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          <span className={styles.checkText}>
            记住我的选择
            <span>之后导入视频不再询问，可在「设置」里改回来</span>
          </span>
        </label>
      </div>
    </ModalDialog>
  );
}

function MergeDialog({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<string[]>([]);
  const [output, setOutput] = useState('');
  const [working, setWorking] = useState(false);

  const addFiles = async () => {
    const picked = await pickVideoPaths();
    if (!picked.length) return;
    setFiles((prev) => [...prev, ...picked.filter((path) => !prev.includes(path))]);
  };

  const move = (index: number, delta: -1 | 1) => {
    setFiles((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const removeAt = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const chooseOutput = async () => {
    const base = files.length ? stripExtension(baseName(files[0])) : '合并视频';
    const picked = await pickSavePath(
      `${base}-合并.mp4`,
      [{ name: 'MP4 视频', extensions: ['mp4'] }],
      '选择合并后保存位置',
    );
    if (picked) setOutput(picked);
  };

  const merge = async () => {
    if (working) return;
    if (files.length < 2) {
      useAppStore.getState().setNotice('请至少选择两个视频文件');
      return;
    }
    const target = output.trim();
    if (!target) {
      useAppStore.getState().setNotice('请选择合并后的保存位置');
      return;
    }

    setWorking(true);
    const store = useAppStore.getState();
    store.setBusy('正在合并视频…');
    try {
      const result = await mergeVideos(files, target);
      store.setNotice(result.ok ? `已合并为：${result.outputPath}` : result.log);
      if (result.ok) onClose();
    } catch (error) {
      store.setNotice(`合并失败：${(error as Error).message}`);
    } finally {
      store.setBusy(null);
      setWorking(false);
    }
  };

  return (
    <ModalDialog
      title="合并多文件"
      width={520}
      blocking={working}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={styles.button} onClick={onClose} disabled={working}>
            取消
          </button>
          <button type="button" className={styles.primary} onClick={() => void merge()} disabled={working || files.length < 2}>
            {working ? '正在合并…' : '合并'}
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <p className={styles.hint} style={{ lineHeight: 1.8 }}>
          按下方顺序把多个视频首尾拼接成一个成片；顺序可上下调整，本操作不影响当前工程与素材库。
        </p>

        <div className={styles.row}>
          <button type="button" className={styles.button} onClick={() => void addFiles()} disabled={working}>
            <Icon name="plus" size={13} /> 添加视频…
          </button>
          <span className={styles.hint}>已选 {files.length} 个</span>
        </div>

        <div className={styles.list}>
          {files.length === 0 ? (
            <div className={styles.hint}>还没有选择视频，点击「添加视频…」从磁盘多选文件。</div>
          ) : (
            files.map((path, index) => (
              <div key={path} className={styles.mergeRow}>
                <span className={styles.mergeOrder}>{index + 1}</span>
                <span className={styles.mergeName} title={path}>{baseName(path)}</span>
                <span className={styles.mergeActions}>
                  <button
                    type="button"
                    className={styles.mergeIconBtn}
                    title="上移"
                    disabled={index === 0 || working}
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className={styles.mergeIconBtn}
                    title="下移"
                    disabled={index === files.length - 1 || working}
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className={styles.mergeIconBtn}
                    title="移除"
                    disabled={working}
                    onClick={() => removeAt(index)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </span>
              </div>
            ))
          )}
        </div>

        <div className={styles.row}>
          <label className={styles.label}>保存到</label>
          <input
            type="text"
            className={styles.field}
            placeholder="选择合并后视频的保存位置"
            value={output}
            disabled={working}
            onChange={(event) => setOutput(event.target.value)}
          />
          <button type="button" className={styles.button} onClick={() => void chooseOutput()} disabled={working}>
            选择…
          </button>
        </div>
        {output ? <div className={styles.mergePath}>{output}</div> : null}
      </div>
    </ModalDialog>
  );
}

function ConvertDialog({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<string[]>([]);
  const [format, setFormat] = useState<ConvertFormat>('mp4');
  const [outDir, setOutDir] = useState('');
  const [working, setWorking] = useState(false);

  const addFiles = async () => {
    const picked = await pickMediaPaths();
    if (!picked.length) return;
    setFiles((prev) => [...prev, ...picked.filter((path) => !prev.includes(path))]);
  };

  const removeAt = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const chooseDir = async () => {
    const picked = await pickDirectoryPath('选择转格式输出目录');
    if (picked) setOutDir(picked);
  };

  const convert = async () => {
    if (working) return;
    if (files.length === 0) {
      useAppStore.getState().setNotice('请至少选择一个媒体文件');
      return;
    }
    const dir = outDir.trim();
    if (!dir) {
      useAppStore.getState().setNotice('请选择输出目录');
      return;
    }

    setWorking(true);
    const store = useAppStore.getState();
    store.setBusy('正在转格式…');
    try {
      const report = await convertMedia(files, dir, format);
      if (report.okCount === files.length) {
        store.setNotice(`已转换 ${report.okCount} 个文件到：${dir}`);
        onClose();
      } else {
        const failed = report.items.filter((item) => !item.ok).map((item) => baseName(item.input));
        store.setNotice(`完成 ${report.okCount}/${files.length}；失败：${failed.join('、')}`);
      }
    } catch (error) {
      store.setNotice(`转格式失败：${(error as Error).message}`);
    } finally {
      store.setBusy(null);
      setWorking(false);
    }
  };

  return (
    <ModalDialog
      title="转格式"
      width={520}
      blocking={working}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={styles.button} onClick={onClose} disabled={working}>
            取消
          </button>
          <button type="button" className={styles.primary} onClick={() => void convert()} disabled={working || files.length === 0}>
            {working ? '正在转换…' : '开始转换'}
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <p className={styles.hint} style={{ lineHeight: 1.8 }}>
          批量把媒体文件重编码为目标格式；输出文件沿用源文件主名，不影响当前工程与素材库。
        </p>

        <div className={styles.row}>
          <button type="button" className={styles.button} onClick={() => void addFiles()} disabled={working}>
            <Icon name="plus" size={13} /> 添加媒体…
          </button>
          <span className={styles.hint}>已选 {files.length} 个</span>
        </div>

        <div className={styles.list}>
          {files.length === 0 ? (
            <div className={styles.hint}>还没有选择文件，点击「添加媒体…」从磁盘多选文件。</div>
          ) : (
            files.map((path, index) => (
              <div key={path} className={styles.mergeRow}>
                <span className={styles.mergeOrder}>{index + 1}</span>
                <span className={styles.mergeName} title={path}>{baseName(path)}</span>
                <span className={styles.mergeActions}>
                  <button
                    type="button"
                    className={styles.mergeIconBtn}
                    title="移除"
                    disabled={working}
                    onClick={() => removeAt(index)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </span>
              </div>
            ))
          )}
        </div>

        <div className={styles.row}>
          <label className={styles.label}>目标格式</label>
          <select
            className={styles.select}
            value={format}
            disabled={working}
            onChange={(event) => setFormat(event.target.value as ConvertFormat)}
          >
            {CONVERT_FORMATS.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </div>

        <div className={styles.row}>
          <label className={styles.label}>输出到</label>
          <input
            type="text"
            className={styles.field}
            placeholder="选择转换后文件的保存目录"
            value={outDir}
            disabled={working}
            onChange={(event) => setOutDir(event.target.value)}
          />
          <button type="button" className={styles.button} onClick={() => void chooseDir()} disabled={working}>
            选择…
          </button>
        </div>
        {outDir ? <div className={styles.mergePath}>{outDir}</div> : null}
      </div>
    </ModalDialog>
  );
}

function ThumbDialog({ onClose }: { onClose: () => void }) {
  const [files, setFiles] = useState<string[]>([]);
  const [outDir, setOutDir] = useState('');
  const [cols, setCols] = useState(4);
  const [frames, setFrames] = useState(8);
  const [thumbW, setThumbW] = useState(320);
  const [working, setWorking] = useState(false);

  const addFiles = async () => {
    const picked = await pickMediaPaths();
    if (!picked.length) return;
    setFiles((prev) => [...prev, ...picked.filter((path) => !prev.includes(path))]);
  };

  const removeAt = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const chooseDir = async () => {
    const picked = await pickDirectoryPath('选择缩略图输出目录');
    if (picked) setOutDir(picked);
  };

  const generate = async () => {
    if (working) return;
    if (files.length === 0) {
      useAppStore.getState().setNotice('请至少选择一个视频文件');
      return;
    }
    const dir = outDir.trim();
    if (!dir) {
      useAppStore.getState().setNotice('请选择输出目录');
      return;
    }

    setWorking(true);
    const store = useAppStore.getState();
    store.setBusy('正在生成缩略图网格…');
    try {
      const report = await thumbMedia(files, dir, { cols, frames, thumbW });
      if (report.okCount === files.length) {
        store.setNotice(`已生成 ${report.okCount} 张缩略图网格到：${dir}`);
        onClose();
      } else {
        const failed = report.items.filter((item) => !item.ok).map((item) => baseName(item.input));
        store.setNotice(`完成 ${report.okCount}/${files.length}；失败：${failed.join('、')}`);
      }
    } catch (error) {
      store.setNotice(`缩略图生成失败：${(error as Error).message}`);
    } finally {
      store.setBusy(null);
      setWorking(false);
    }
  };

  return (
    <ModalDialog
      title="缩略图网格"
      width={520}
      blocking={working}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={styles.button} onClick={onClose} disabled={working}>
            取消
          </button>
          <button type="button" className={styles.primary} onClick={() => void generate()} disabled={working || files.length === 0}>
            {working ? '正在生成…' : '生成'}
          </button>
        </>
      }
    >
      <div className={styles.form}>
        <p className={styles.hint} style={{ lineHeight: 1.8 }}>
          把每个视频按时长均匀抽帧，拼成一张网格预览图（JPG）；不影响当前工程与素材库。
        </p>

        <div className={styles.row}>
          <button type="button" className={styles.button} onClick={() => void addFiles()} disabled={working}>
            <Icon name="plus" size={13} /> 添加视频…
          </button>
          <span className={styles.hint}>已选 {files.length} 个</span>
        </div>

        <div className={styles.list}>
          {files.length === 0 ? (
            <div className={styles.hint}>还没有选择视频，点击「添加视频…」从磁盘多选文件。</div>
          ) : (
            files.map((path, index) => (
              <div key={path} className={styles.mergeRow}>
                <span className={styles.mergeOrder}>{index + 1}</span>
                <span className={styles.mergeName} title={path}>{baseName(path)}</span>
                <span className={styles.mergeActions}>
                  <button
                    type="button"
                    className={styles.mergeIconBtn}
                    title="移除"
                    disabled={working}
                    onClick={() => removeAt(index)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </span>
              </div>
            ))
          )}
        </div>

        <div className={styles.row}>
          <label className={styles.label}>网格列数</label>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={2}
              max={8}
              step={1}
              value={cols}
              disabled={working}
              onChange={(event) => setCols(Number(event.target.value))}
            />
            <span className={styles.valueBadge}>{cols}</span>
          </div>
        </div>
        <div className={styles.row}>
          <label className={styles.label}>抽帧数量</label>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={4}
              max={24}
              step={1}
              value={frames}
              disabled={working}
              onChange={(event) => setFrames(Number(event.target.value))}
            />
            <span className={styles.valueBadge}>{frames}</span>
          </div>
        </div>
        <div className={styles.row}>
          <label className={styles.label}>单帧宽度</label>
          <div className={styles.sliderRow} style={{ flex: 1 }}>
            <input
              type="range"
              min={160}
              max={640}
              step={20}
              value={thumbW}
              disabled={working}
              onChange={(event) => setThumbW(Number(event.target.value))}
            />
            <span className={styles.valueBadge}>{thumbW} px</span>
          </div>
        </div>

        <div className={styles.row}>
          <label className={styles.label}>输出到</label>
          <input
            type="text"
            className={styles.field}
            placeholder="选择缩略图网格的保存目录"
            value={outDir}
            disabled={working}
            onChange={(event) => setOutDir(event.target.value)}
          />
          <button type="button" className={styles.button} onClick={() => void chooseDir()} disabled={working}>
            选择…
          </button>
        </div>
        {outDir ? <div className={styles.mergePath}>{outDir}</div> : null}
      </div>
    </ModalDialog>
  );
}
