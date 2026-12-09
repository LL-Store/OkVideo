/** 状态栏：工程概况 + ffmpeg 可用性 + 缩放。 */

import { useEffect, useState } from 'react';
import { useAppStore } from '@/store';
import { projectDuration } from '@/timeline/ops';
import { ffmpegVersion, isNative } from '@/io/native';
import { resolveToolchain } from '@/io/tools';
import { formatTimecode } from '@/utils/time';
import { readPreviewMeter } from '@/preview/audioGraph';
import styles from './StatusBar.module.css';

type FfmpegState = 'checking' | 'ok' | 'missing' | 'browser';

/** 实时播放电平条：仅在播放时用 rAF 读取 WebAudio 混音峰值，暂停即停表归零 */
function MeterBar() {
  const playing = useAppStore((state) => state.playing);
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (!playing) {
      setLevel(0);
      return;
    }
    let raf = 0;
    let last = -1;
    const tick = () => {
      const next = Math.round(readPreviewMeter() * 100) / 100;
      if (next !== last) {
        last = next;
        setLevel(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const tone = level > 0.85 ? styles.meterHot : level > 0.6 ? styles.meterWarm : styles.meterCool;
  return (
    <span className={styles.meter} title="播放电平">
      <span className={`${styles.meterFill} ${tone}`} style={{ width: `${Math.round(level * 100)}%` }} />
    </span>
  );
}

export function StatusBar() {
  const project = useAppStore((state) => state.project);
  const zoom = useAppStore((state) => state.zoom);
  const filePath = useAppStore((state) => state.filePath);
  const modified = useAppStore((state) => state.project.modified);
  const [ffmpeg, setFfmpeg] = useState<FfmpegState>('checking');
  const [ffmpegText, setFfmpegText] = useState('');

  useEffect(() => {
    if (!isNative()) {
      setFfmpeg('browser');
      setFfmpegText('浏览器预览模式');
      return;
    }
    let alive = true;
    setFfmpeg('checking');
    const timer = window.setTimeout(() => {
      resolveToolchain()
        .then((tool) =>
          ffmpegVersion(tool.ffmpeg).then((version) => {
            if (!alive) return;
            setFfmpeg('ok');
            setFfmpegText(`${version.split(' ').slice(0, 3).join(' ')} · 内置`);
          }),
        )
        .catch((error: Error) => {
          if (!alive) return;
          setFfmpeg('missing');
          setFfmpegText(error.message || '内置 ffmpeg 组件异常，请重新安装 OkVideo');
        });
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  const clipCount = project.tracks.reduce((sum, track) => sum + track.clips.length, 0);

  return (
    <footer className={styles.bar}>
      <span className={styles.item}>
        {filePath ? filePath.split(/[\\/]/).pop() : '未保存的工程'}
        {modified ? ' *' : ''}
      </span>
      <span className={styles.sep} />
      <span className={styles.item}>
        {project.width}×{project.height} · {project.fps}fps
      </span>
      <span className={styles.sep} />
      <span className={styles.item}>
        {project.tracks.length} 条轨道 · {clipCount} 个片段 · 时长{' '}
        {formatTimecode(projectDuration(project), project.fps)}
      </span>

      <span className={styles.spacer} />

      <MeterBar />
      <span className={styles.sep} />

      <span className={styles.item} title={ffmpegText}>
        <i
          className={`${styles.dot} ${
            ffmpeg === 'ok'
              ? styles.dotOk
              : ffmpeg === 'missing'
                ? styles.dotBad
                : styles.dotIdle
          }`}
        />
        {ffmpeg === 'ok'
          ? '内置 ffmpeg 就绪'
          : ffmpeg === 'missing'
            ? '内置组件异常'
            : ffmpeg === 'browser'
              ? '浏览器模式'
              : '检测 ffmpeg…'}
      </span>
      <span className={styles.sep} />
      <span className={styles.item}>{Math.round(zoom)} px/s</span>
    </footer>
  );
}
