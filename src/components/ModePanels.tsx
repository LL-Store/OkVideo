/** 捕获 / 编辑 / 输出与共享 / 快捷工具 工作区标签。 */

import { useEffect, useRef, useState } from 'react';
import type { MediaAsset } from '@/types';
import { useAppStore, type WorkTab } from '@/store';
import { projectDuration } from '@/timeline/ops';
import { runCommand } from '@/commands';
import { importMediaDialog } from '@/io/actions';
import { importBrowserFiles, importMediaFiles } from '@/media/library';
import { ensureDir, isNative, joinPath, openPrivacySettings, pickSavePath, tempRoot, writeBinary, type PrivacyKind } from '@/io/native';
import { formatTimecode } from '@/utils/time';
import { Icon } from './Icons';
import styles from './ModePanels.module.css';

export type { WorkTab };

export function TabStrip({ tab, onChange }: { tab: WorkTab; onChange: (tab: WorkTab) => void }) {
  const tabs: { id: WorkTab; label: string }[] = [
    { id: 'capture', label: '捕获' },
    { id: 'edit', label: '编辑' },
    { id: 'share', label: '输出与共享' },
    { id: 'tools', label: '快捷工具' },
  ];

  return (
    <div className={styles.tabs}>
      {tabs.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`${styles.tab} ${tab === item.id ? styles.tabActive : ''}`}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
      <div className={styles.tabsHint}>多轨道剪辑 · 画中画 · 字幕 · 音视频导出</div>
    </div>
  );
}

type CaptureMode = 'camera' | 'screen' | 'audio';

interface DeviceOption {
  deviceId: string;
  label: string;
}

function pickRecorderMime(audioOnly: boolean): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = audioOnly
    ? [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ]
    : [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4',
      ];
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime)) ?? '';
}

function stamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(
    now.getMinutes(),
  )}${pad(now.getSeconds())}`;
}

interface CaptureError {
  message: string;
  /** 需要引导到系统设置授权的权限；为空则不显示「打开系统设置」 */
  setting?: PrivacyKind;
}

function settingForMode(mode: CaptureMode): PrivacyKind {
  if (mode === 'audio') return 'microphone';
  if (mode === 'screen') return 'screen';
  return 'camera';
}

function classifyMediaError(error: unknown, mode: CaptureMode): CaptureError {
  const name = (error as { name?: string })?.name ?? '';
  const setting = settingForMode(mode);
  const subject = mode === 'audio' ? '麦克风' : mode === 'screen' ? '屏幕录制' : '摄像头和麦克风';
  switch (name) {
    case 'NotAllowedError':
      return { message: `权限被拒绝：请到系统设置允许本应用使用${subject}`, setting };
    case 'NotFoundError':
      return { message: '没有找到可用的采集设备' };
    case 'NotReadableError':
      return { message: '设备被其他程序占用，先关闭占用摄像头 / 麦克风的应用' };
    case 'OverconstrainedError':
      return { message: '所选设备参数不可用，换一个设备试试' };
    case 'NotSupportedError':
      return { message: '当前环境不支持该采集方式' };
    default:
      return { message: (error as Error)?.message ?? '采集失败' };
  }
}

export function CapturePanel() {
  const [mode, setMode] = useState<CaptureMode>('camera');
  const [devices, setDevices] = useState<DeviceOption[]>([]);
  const [audioDevices, setAudioDevices] = useState<DeviceOption[]>([]);
  const [deviceId, setDeviceId] = useState<string>('');
  const [audioDeviceId, setAudioDeviceId] = useState<string>('');
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<CaptureError | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const mimeRef = useRef('video/webm');
  const startAtRef = useRef(0);

  const releaseStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  useEffect(() => {
    return () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // 卸载时忽略
        }
      }
      releaseStream();
    };
  }, []);

  useEffect(() => {
    void refreshDevices();
  }, []);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  const refreshDevices = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const list = await navigator.mediaDevices.enumerateDevices();
    const cameras = list
      .filter((device) => device.kind === 'videoinput')
      .map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `摄像头 ${index + 1}`,
      }));
    const microphones = list
      .filter((device) => device.kind === 'audioinput')
      .map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `麦克风 ${index + 1}`,
      }));
    setDevices(cameras);
    setAudioDevices(microphones);
    if (!deviceId && cameras[0]) setDeviceId(cameras[0].deviceId);
    if (!audioDeviceId && microphones[0]) setAudioDeviceId(microphones[0].deviceId);
  };

  /** 录音完成后直接落到播放头：优先当前可用音频轨，没有就新建一条 */
  const insertRecordedAudio = (asset: MediaAsset, start: number) => {
    const state = useAppStore.getState();
    let track = state.project.tracks.find((item) => item.type === 'audio' && !item.locked);
    if (!track) {
      if (state.project.tracks.some((item) => item.type === 'audio' && item.locked)) {
        state.setNotice(`录音已加入素材库：${asset.name}；音频轨已锁定，未自动插入`);
        return;
      }
      state.addTrack('audio');
      track = useAppStore
        .getState()
        .project.tracks.filter((item) => item.type === 'audio')
        .slice(-1)[0];
    }
    if (!track) {
      state.setNotice(`录音已加入素材库：${asset.name}`);
      return;
    }
    useAppStore.getState().insertAssetClip(track.id, asset, Math.max(0, start));
    useAppStore.getState().setNotice(`录音完成，已插入到音频轨 ${start.toFixed(1)}s 处`);
  };

  const saveBlob = async (blob: Blob) => {
    const baseType = blob.type.split(';')[0] || 'video/webm';
    const audioOnly = baseType.startsWith('audio/');
    const ext = audioOnly
      ? baseType.includes('mp4')
        ? 'm4a'
        : baseType.includes('ogg')
          ? 'ogg'
          : 'webm'
      : baseType.includes('mp4')
        ? 'mp4'
        : 'webm';
    const fileName = `${audioOnly ? '录音' : '录制'}-${stamp()}.${ext}`;
    setSaving(true);
    useAppStore.getState().setBusy('正在保存录制结果…');
    try {
      if (isNative()) {
        const chosen = await pickSavePath(fileName, [
          {
            name: audioOnly ? '音频' : '视频',
            extensions: audioOnly ? [ext] : [ext === 'm4a' ? 'mp4' : ext],
          },
        ]);
        let path = chosen;
        if (!path) {
          const dir = await tempRoot();
          await ensureDir(dir);
          path = joinPath(dir, fileName);
        }
        await writeBinary(path, new Uint8Array(await blob.arrayBuffer()));
        const { assets, failures } = await importMediaFiles(
          [path],
          audioOnly ? 'audio' : undefined,
        );
        if (assets.length) {
          useAppStore.getState().setAssets([...useAppStore.getState().assets, ...assets]);
          if (audioOnly) {
            insertRecordedAudio(assets[0], startAtRef.current);
          } else {
            useAppStore.getState().setNotice(`录制完成，已加入素材库：${assets[0].name}`);
          }
        } else {
          useAppStore.getState().setNotice(failures[0] ?? '录制文件读取失败');
        }
      } else {
        const assets = await importBrowserFiles(
          [new File([blob], fileName, { type: baseType })],
          audioOnly ? 'audio' : undefined,
        );
        if (assets.length) {
          useAppStore.getState().setAssets([...useAppStore.getState().assets, ...assets]);
          if (audioOnly) {
            insertRecordedAudio(assets[0], startAtRef.current);
          } else {
            useAppStore.getState().setNotice('录制完成，已加入素材库');
          }
        }
      }
    } catch (err) {
      setError({ message: `保存录制失败：${(err as Error).message}` });
    } finally {
      useAppStore.getState().setBusy(null);
      setSaving(false);
    }
  };

  const start = async () => {
    setError(null);
    if (!navigator.mediaDevices) {
      setError(
        isNative()
          ? {
              message:
                'WebView 未暴露媒体设备：请确认应用已重新打包（含摄像头 / 麦克风权限声明），并在系统设置中允许授权',
              setting: settingForMode(mode),
            }
          : { message: '当前浏览器环境不支持采集，请使用桌面版，或在 HTTPS / localhost 环境下打开' },
      );
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setError({ message: '当前环境不支持 MediaRecorder 录制' });
      return;
    }
    try {
      setPreviewUrl(null);
      const stream =
        mode === 'camera'
          ? await navigator.mediaDevices.getUserMedia({
              video: deviceId ? { deviceId: { exact: deviceId } } : true,
              audio: true,
            })
          : mode === 'screen'
            ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
            : await navigator.mediaDevices.getUserMedia({
                audio: audioDeviceId ? { deviceId: { exact: audioDeviceId } } : true,
                video: false,
              });
      streamRef.current = stream;
      if (mode !== 'audio' && videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => {});
      }

      const mime = pickRecorderMime(mode === 'audio');
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      mimeRef.current = (recorder.mimeType || mime || (mode === 'audio' ? 'audio/webm' : 'video/webm')).split(';')[0];
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeRef.current });
        chunksRef.current = [];
        setRecording(false);
        releaseStream();
        if (blob.size > 0) {
          setPreviewUrl(URL.createObjectURL(blob));
          void saveBlob(blob);
        }
      };
      recorderRef.current = recorder;
      startAtRef.current = useAppStore.getState().playhead;
      recorder.start(1000);
      setSeconds(0);
      setRecording(true);

      void refreshDevices();
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) videoTrack.onended = () => stop();
    } catch (err) {
      setError(classifyMediaError(err, mode));
      releaseStream();
    }
  };

  const stop = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      setRecording(false);
      releaseStream();
    }
  };

  const switchMode = (next: CaptureMode) => {
    if (recording) return;
    setMode(next);
    setError(null);
    setPreviewUrl(null);
    releaseStream();
  };

  return (
    <div className={styles.capturePanel}>
      <div className={styles.captureMain}>
        <div className={styles.captureStage}>
          <video ref={videoRef} className={styles.captureVideo} muted playsInline />
          {previewUrl && !recording && mode === 'audio' ? (
            <div className={styles.audioPreview}>
              <Icon name="music" size={30} />
              <audio src={previewUrl} controls />
            </div>
          ) : previewUrl && !recording ? (
            <video className={styles.captureVideo} src={previewUrl} controls />
          ) : null}
          {!previewUrl && !recording ? (
            <div className={styles.capturePlaceholder}>
              <Icon name={mode === 'audio' ? 'music' : mode === 'camera' ? 'video' : 'film'} size={34} />
              <span>
                {mode === 'camera'
                  ? '摄像头预览会显示在这里'
                  : mode === 'screen'
                    ? '选择屏幕或窗口后开始录制'
                    : '选择麦克风后开始录音'}
              </span>
            </div>
          ) : null}
          {recording ? (
            <div className={styles.recBadge}>
              <i /> REC {formatTimecode(seconds, 30)}
            </div>
          ) : null}
        </div>

        <div className={styles.captureBar}>
          <div className={styles.captureModes}>
            <button
              type="button"
              className={`${styles.captureMode} ${mode === 'camera' ? styles.captureModeActive : ''}`}
              onClick={() => switchMode('camera')}
              disabled={recording}
            >
              摄像头
            </button>
            <button
              type="button"
              className={`${styles.captureMode} ${mode === 'screen' ? styles.captureModeActive : ''}`}
              onClick={() => switchMode('screen')}
              disabled={recording}
            >
              屏幕录制
            </button>
            <button
              type="button"
              className={`${styles.captureMode} ${mode === 'audio' ? styles.captureModeActive : ''}`}
              onClick={() => switchMode('audio')}
              disabled={recording}
            >
              录音 / 配音
            </button>
          </div>

          {mode === 'camera' ? (
            <select
              className={styles.captureSelect}
              value={deviceId}
              onChange={(event) => setDeviceId(event.target.value)}
              disabled={recording}
            >
              {devices.length === 0 ? <option value="">默认摄像头</option> : null}
              {devices.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label}
                </option>
              ))}
            </select>
          ) : mode === 'audio' ? (
            <select
              className={styles.captureSelect}
              value={audioDeviceId}
              onChange={(event) => setAudioDeviceId(event.target.value)}
              disabled={recording}
            >
              {audioDevices.length === 0 ? <option value="">默认麦克风</option> : null}
              {audioDevices.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label}
                </option>
              ))}
            </select>
          ) : null}

          <button
            type="button"
            className={`${styles.recordButton} ${recording ? styles.recordButtonStop : ''}`}
            onClick={() => (recording ? stop() : void start())}
            disabled={saving}
          >
            {recording ? '停止录制' : saving ? '正在保存…' : '开始录制'}
          </button>
          <span className={styles.captureElapsed}>{formatTimecode(seconds, 30)}</span>
        </div>

        {error ? (
          <div className={styles.captureError}>
            <span>{error.message}</span>
            <div className={styles.captureErrorActions}>
              {error.setting ? (
                <button
                  type="button"
                  className={styles.link}
                  onClick={() => void openPrivacySettings(error.setting as PrivacyKind)}
                >
                  打开系统设置
                </button>
              ) : null}
              <button type="button" className={styles.link} onClick={() => void start()}>
                重试
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className={styles.captureSide}>
        <h2>
          <Icon name="video" size={16} /> 捕获
        </h2>
        <p>录完会自动存成文件并加入素材库；录音会直接插到播放头所在的音频轨。</p>
        <ul>
          <li>摄像头：调用本机摄像头和麦克风，适合口播、讲解。</li>
          <li>屏幕录制：录制整个屏幕或单个窗口，适合演示、教程。</li>
          <li>录音 / 配音：只采集麦克风，选择设备后按播放头位置插入时间线，适合旁白和补录。</li>
          <li>视频录制格式为 WebM，录音为 WebM / M4A；需要其他格式时可用导出功能转码。</li>
        </ul>
        <button type="button" className={styles.primary} onClick={() => void importMediaDialog()}>
          <Icon name="import" size={14} /> 导入已有媒体
        </button>
        <p className={styles.note}>
          首次使用需要授权摄像头 / 麦克风 / 屏幕录制；系统拒绝后请到「设置 - 隐私」里重新允许。
        </p>
      </div>
    </div>
  );
}

export function SharePanel() {
  const project = useAppStore((state) => state.project);
  const assets = useAppStore((state) => state.assets);
  const filePath = useAppStore((state) => state.filePath);
  const [showDetails, setShowDetails] = useState(false);

  const clipCount = project.tracks.reduce((sum, track) => sum + track.clips.length, 0);

  return (
    <div className={styles.panel}>
      <div className={styles.card}>
        <h2>
          <Icon name="export" size={18} /> 输出与共享
        </h2>
        <div className={styles.summary}>
          <div>
            <span>工程</span>
            <strong>{project.name}</strong>
          </div>
          <div>
            <span>时长</span>
            <strong>{formatTimecode(projectDuration(project), project.fps)}</strong>
          </div>
          <div>
            <span>轨道 / 片段</span>
            <strong>
              {project.tracks.length} / {clipCount}
            </strong>
          </div>
          <div>
            <span>素材库</span>
            <strong>{assets.length}</strong>
          </div>
        </div>
        <p className={styles.note}>
          {filePath ? `工程文件：${filePath}` : '工程还没保存，建议先保存为 .okvideo'}
        </p>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={() => runCommand('file.export')}>
            <Icon name="export" size={14} /> 导出视频 / 音频
          </button>
          <button type="button" className={styles.secondary} onClick={() => runCommand('file.save')}>
            <Icon name="folder" size={14} /> 保存工程
          </button>
          <button type="button" className={styles.secondary} onClick={() => runCommand('file.saveAs')}>
            另存为…
          </button>
        </div>
        <button type="button" className={styles.link} onClick={() => setShowDetails((value) => !value)}>
          {showDetails ? '收起说明' : '工程文件怎么存？'}
        </button>
        {showDetails ? (
          <p className={styles.note}>
            `.okvideo` 是 zip 压缩包：默认只包含 `project.json`，记录每条轨道的片段、剪辑点、
            转场、滤镜与字幕参数；保存时勾选「包含素材」才会把素材放进 `media/`，
            换电脑也能直接打开。
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function ToolsPanel() {
  const openDialog = useAppStore((state) => state.openDialog);

  return (
    <div className={styles.panel}>
      <div className={styles.card}>
        <h2>
          <Icon name="film" size={18} /> 快捷工具
        </h2>
        <p className={styles.note}>
          面向成片之外的批量媒体处理；以下操作不影响当前工程、时间线与素材库。
        </p>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={() => openDialog('merge')}>
            <Icon name="film" size={14} /> 合并多文件
          </button>
          <button type="button" className={styles.secondary} onClick={() => openDialog('convert')}>
            <Icon name="export" size={14} /> 转格式
          </button>
          <button type="button" className={styles.secondary} onClick={() => openDialog('thumb')}>
            <Icon name="film" size={14} /> 缩略图网格
          </button>
        </div>
        <ul>
          <li>合并多文件：按顺序把多个视频首尾拼接成一个成片，可调整顺序。</li>
          <li>转格式：批量把媒体文件重编码为 MP4 / MOV / MKV / WebM / MP3 / WAV / FLAC。</li>
          <li>缩略图网格：把每个视频均匀抽帧拼成一张网格预览图（JPG）。</li>
        </ul>
      </div>
    </div>
  );
}
