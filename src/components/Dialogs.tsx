/**
 * 全部弹框：新建工程、保存工程（含「包含素材」勾选）、导出、片段属性、
 * 设置、快捷键、关于。统一由 DialogHost 按 store 里的 dialog 字段挂载。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { Clip, ClipKeyframe, ClipText, ClipVolumeKeyframe, CurvePoint, TrackType, VideoEncoder } from '@/types';
import { ModalDialog } from './ModalDialog';
import { Logo } from './Icons';
import styles from './Dialogs.module.css';
import { useAppStore } from '@/store';
import { findClip, clipDuration, projectDuration } from '@/timeline/ops';
import {
  saveProjectTo,
  suggestedProjectName,
  relinkClips,
  recoverAutosaveProject,
  confirmDiscardChanges,
} from '@/io/actions';
import { cancelFfmpeg, clearMediaCache, isNative, openProjectPage, pickDirectoryPath, pickLutPath, pickSavePath, runFfmpeg } from '@/io/native';
import { resolveToolchain } from '@/io/tools';
import { extractAudioFromVideos } from '@/media/splitAudio';
import { loadWaveform } from '@/media/waveform';
import { formatDuration } from '@/utils/time';
import { defaultAudioFilter, defaultChromaKey, defaultCurves, defaultTransform } from '@/constants';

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
    case 'recover':
      return <RecoveryDialog onClose={close} />;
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
            <input
              type="number"
              className={styles.field}
              value={width}
              min={16}
              onChange={(event) => {
                setPreset('custom');
                setWidth(Number(event.target.value) || 0);
              }}
            />
          </div>
          <div className={styles.row}>
            <span className={styles.label}>高</span>
            <input
              type="number"
              className={styles.field}
              value={height}
              min={16}
              onChange={(event) => {
                setPreset('custom');
                setHeight(Number(event.target.value) || 0);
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
            <input
              type="number"
              className={styles.field}
              value={width}
              min={16}
              onChange={(event) => setWidth(Number(event.target.value) || 0)}
            />
          </div>
          <div className={styles.row}>
            <span className={styles.label}>高</span>
            <input
              type="number"
              className={styles.field}
              value={height}
              min={16}
              onChange={(event) => setHeight(Number(event.target.value) || 0)}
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

function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useAppStore((state) => state.project);
  const [format, setFormat] = useState<'mp4' | 'mp3' | 'wav' | 'gif'>('mp4');
  const [resolution, setResolution] = useState('project');
  const [fps, setFps] = useState(project.fps);
  const [qualityPreset, setQualityPreset] = useState('balanced');
  const [crf, setCrf] = useState(20);
  const [encoderPreset, setEncoderPreset] = useState<'ultrafast' | 'veryfast' | 'fast' | 'medium' | 'slow' | 'veryslow'>('medium');
  const [audioBitrate, setAudioBitrate] = useState(192);
  const [encoder, setEncoder] = useState<VideoEncoder>('x264');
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
      try {
        const tool = await resolveToolchain();
        const result = await runFfmpeg(tool.ffmpeg, ['-hide_banner', '-encoders']);
        if (!active || result.code !== 0) return;
        const next: VideoEncoder[] = ['x264'];
        const candidates: Array<[string, VideoEncoder]> = [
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

  const choosePath = async () => {
    if (!isNative()) {
      useAppStore.getState().setNotice('浏览器预览模式不支持导出，请使用桌面版');
      return;
    }
    const extension = format === 'mp4' ? 'mp4' : format === 'gif' ? 'gif' : format;
    const filter =
      format === 'mp4'
        ? { name: 'MP4 视频', extensions: ['mp4'] }
        : format === 'gif'
          ? { name: 'GIF 动图', extensions: ['gif'] }
          : format === 'wav'
            ? { name: 'WAV 音频', extensions: ['wav'] }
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

  const qualityOptions = () => ({
    crf: Math.max(12, Math.min(35, crf)),
    preset: encoderPreset,
    audioBitrate: Math.max(64, Math.min(320, audioBitrate)),
    encoder,
  });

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
          ...(format === 'mp4' ? { quality: qualityOptions() } : {}),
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
                setPath((value) => value.replace(/\.(mp4|gif|mp3|wav)$/i, '.mp4'));
              }}
            >
              MP4 视频
            </button>
            <button
              type="button"
              className={`${styles.segment} ${format === 'mp3' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('mp3');
                setBatch(false);
                setPath((value) => value.replace(/\.(mp4|gif|mp3|wav)$/i, '.mp3'));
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
                setPath((value) => value.replace(/\.(mp4|gif|mp3|wav)$/i, '.wav'));
              }}
            >
              WAV 音频
            </button>
            <button
              type="button"
              className={`${styles.segment} ${format === 'gif' ? styles.segmentActive : ''}`}
              onClick={() => {
                setFormat('gif');
                setBatch(false);
                setPath((value) => value.replace(/\.(mp4|gif|mp3|wav)$/i, '.gif'));
              }}
            >
              GIF 动图
            </button>
          </div>
        </div>

        {format === 'mp4' || format === 'gif' ? (
          <>
            <div className={styles.row}>
              <span className={styles.label}>分辨率</span>
              <select className={styles.select} value={resolution} onChange={(event) => setResolution(event.target.value)}>
                {options.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>帧率</span>
              <select className={styles.select} value={fps} onChange={(event) => setFps(Number(event.target.value))}>
                {[project.fps, 30, 25, 24]
                  .filter((value, index, list) => list.indexOf(value) === index)
                  .map((value) => (
                    <option key={value} value={value}>
                      {value} fps
                    </option>
                  ))}
              </select>
            </div>
            {format === 'mp4' ? (
              <>
                <div className={styles.row}>
                  <span className={styles.label}>质量</span>
                  <select
                    className={styles.select}
                    value={qualityPreset}
                    onChange={(event) => {
                      const id = event.target.value;
                      setQualityPreset(id);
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
                <div className={styles.row}>
                  <span className={styles.label}>编码器</span>
                  <select
                    className={styles.select}
                    value={encoder}
                    onChange={(event) => setEncoder(event.target.value as VideoEncoder)}
                  >
                    {encoders.map((item) => (
                      <option key={item} value={item}>
                        {item === 'x264'
                          ? 'CPU · x264（兼容性最好）'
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
                {qualityPreset === 'custom' ? (
                  <>
                    <div className={styles.row}>
                      <span className={styles.label}>CRF</span>
                      <div className={styles.sliderRow} style={{ flex: 1 }}>
                        <input
                          type="range"
                          min={12}
                          max={35}
                          step={1}
                          value={crf}
                          onChange={(event) => setCrf(Number(event.target.value))}
                        />
                        <span className={styles.valueBadge}>{crf}</span>
                      </div>
                    </div>
                    <div className={styles.grid2}>
                      <div className={styles.row}>
                        <span className={styles.label}>编码速度</span>
                        <select
                          className={styles.select}
                          value={encoderPreset}
                          onChange={(event) =>
                            setEncoderPreset(event.target.value as typeof encoderPreset)
                          }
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
                          onChange={(event) => setAudioBitrate(Number(event.target.value))}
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
            {format === 'wav' ? 'WAV 导出无损 PCM 立体声：' : 'MP3 只导出混音后的音频：'}
            所有音频轨与带声音的视频片段都会混在一起。
          </p>
        )}

        {format === 'gif' ? (
          <>
            <div className={styles.row}>
              <span className={styles.label}>导出区间</span>
              <input
                type="number"
                className={`${styles.field} ${styles.numField}`}
                min={0}
                max={Math.round(projectDuration(project) * 10) / 10}
                step={0.1}
                value={gifStart}
                onChange={(event) => setGifStart(Math.max(0, Number(event.target.value) || 0))}
              />
              <span className={styles.hint}>至</span>
              <input
                type="number"
                className={`${styles.field} ${styles.numField}`}
                min={0.1}
                max={Math.round(projectDuration(project) * 10) / 10}
                step={0.1}
                value={gifEnd}
                onChange={(event) => setGifEnd(Math.max(0.1, Number(event.target.value) || 0))}
              />
              <span className={styles.hint}>秒</span>
            </div>
            <div className={styles.row}>
              <span className={styles.label}>循环次数</span>
              <input
                type="number"
                className={`${styles.field} ${styles.numField}`}
                min={0}
                max={100}
                step={1}
                value={gifLoop}
                onChange={(event) =>
                  setGifLoop(Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0))))
                }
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
            <input className={styles.field} value={path} readOnly placeholder="选择导出文件" />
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
        void loadWaveform(clip.source).then((peaks) => {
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
  const playhead = useAppStore((state) => state.playhead);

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
      ...(draft.text ? { text: { ...draft.text } } : {}),
    });
    onClose();
  };

  const setTransform = (patch: Partial<typeof draft.transform>) =>
    setDraft((value) => ({ ...value, transform: { ...value.transform, ...patch } }));

  /** 把当前叠加轨片段吸附到画中画的某个角落，保持现有缩放 */
  const placePiP = (position: 'topLeft' | 'topRight' | 'center' | 'bottomLeft' | 'bottomRight') => {
    const scale = Math.max(0.05, Math.min(1, draft.transform.scale || 1));
    const freeX = Math.max(0, (project.width - project.width * scale) / 2 - project.width * 0.025);
    const freeY = Math.max(0, (project.height - project.height * scale) / 2 - project.height * 0.025);
    const x =
      position === 'center' ? 0 : position.endsWith('Left') ? -freeX : position.endsWith('Right') ? freeX : 0;
    const y =
      position === 'center' ? 0 : position.startsWith('top') ? -freeY : position.startsWith('bottom') ? freeY : 0;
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
              <input
                type="number"
                className={styles.field}
                value={draft.text.fontSize}
                min={8}
                onChange={(event) => setText({ fontSize: Math.max(8, Number(event.target.value) || 8) })}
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
                    animation: event.target.value as 'none' | 'fade' | 'slideLeft' | 'slideUp',
                  })
                }
              >
                <option value="none">无</option>
                <option value="fade">淡入</option>
                <option value="slideLeft">左侧滑入</option>
                <option value="slideUp">下方滑入</option>
              </select>
              <span className={styles.hint}>入场动画时长 0.35 秒，预览与导出一致</span>
            </div>
          </>
        ) : null}

        {trackType === 'overlay' && (draft.kind === 'video' || draft.kind === 'image') ? (
          <div className={styles.row} style={{ alignItems: 'flex-start' }}>
            <span className={styles.label}>画中画</span>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className={styles.segmented}>
                <button type="button" className={styles.segment} onClick={() => placePiP('topLeft')}>
                  左上
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('topRight')}>
                  右上
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('center')}>
                  居中
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('bottomLeft')}>
                  左下
                </button>
                <button type="button" className={styles.segment} onClick={() => placePiP('bottomRight')}>
                  右下
                </button>
              </div>
              <span className={styles.hint}>按当前缩放吸附到对应角落；缩放滑杆可调整画中画大小。</span>
            </div>
          </div>
        ) : null}

        <div className={styles.grid2}>
          <div className={styles.row}>
            <span className={styles.label}>水平 X</span>
            <input
              type="number"
              className={styles.field}
              value={Math.round(draft.transform.x)}
              onChange={(event) => setTransform({ x: Number(event.target.value) || 0 })}
            />
          </div>
          <div className={styles.row}>
            <span className={styles.label}>垂直 Y</span>
            <input
              type="number"
              className={styles.field}
              value={Math.round(draft.transform.y)}
              onChange={(event) => setTransform({ y: Number(event.target.value) || 0 })}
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
                <span className={styles.hint}>0 关闭；导出时两遍分析，耗时更长</span>
              </div>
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
                  ) : null}
                </div>
              </div>
            ) : null}
            <div className={styles.grid2}>
              <div className={styles.row}>
                <span className={styles.label}>淡入</span>
                <input
                  type="number"
                  className={styles.field}
                  min={0}
                  step={0.1}
                  value={draft.fadeIn}
                  onChange={(event) => setDraft({ ...draft, fadeIn: Math.max(0, Number(event.target.value) || 0) })}
                />
              </div>
              <div className={styles.row}>
                <span className={styles.label}>淡出</span>
                <input
                  type="number"
                  className={styles.field}
                  min={0}
                  step={0.1}
                  value={draft.fadeOut}
                  onChange={(event) => setDraft({ ...draft, fadeOut: Math.max(0, Number(event.target.value) || 0) })}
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
                <label className={styles.hint}>
                  <input
                    type="checkbox"
                    checked={audio.normalize}
                    onChange={(event) => setAudio({ normalize: event.target.checked })}
                  />
                  音量归一化（把这一段拉到稳定的响度）
                </label>
              </div>
            </details>
          </>
        ) : null}

        {draft.kind === 'video' || draft.kind === 'image' ? (
          <>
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
            <input
              type="number"
              className={styles.field}
              min={12}
              max={200}
              value={styleSize}
              onChange={(event) => setStyleSize(Number(event.target.value))}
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
  { keys: 'Ctrl+Y', label: '重做' },
  { keys: 'Ctrl+K', label: '在播放头分割' },
  { keys: 'Ctrl+C / Ctrl+V', label: '复制 / 粘贴片段' },
  { keys: 'Ctrl+D', label: '再制片段' },
  { keys: 'Delete', label: '删除选中片段' },
  { keys: 'Shift+Delete', label: '波纹删除（补齐空隙）' },
  { keys: 'M', label: '在播放头添加标记' },
  { keys: 'Space', label: '播放 / 暂停' },
  { keys: '← / →', label: '前后一帧' },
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

function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <ModalDialog
      title="关于 OkVideo"
      width={420}
      onClose={onClose}
      footer={
        <button type="button" className={styles.button} onClick={onClose}>
          关闭
        </button>
      }
    >
      <div className={styles.form} style={{ alignItems: 'center', textAlign: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-strong)' }}>
          <Logo size={22} /> OkVideo
        </div>
        <p className={styles.hint} style={{ lineHeight: 1.8 }}>
          多轨道视频编辑器：视频轨、叠加轨（画中画）、字幕轨、音频轨，支持切割、复制、删除、
          拉伸与吸附。工程文件 `.okvideo` 是 zip 压缩包，可选择是否包含素材。
        </p>
        <p className={styles.hint}>版本 {__APP_VERSION__} · MIT License</p>
        <p className={styles.hint}>
          项目地址：{' '}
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
        </p>
        <p className={styles.hint} style={{ lineHeight: 1.7 }}>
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
