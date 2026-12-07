/**
 * 领域模型：OkVideo 的工程 / 轨道 / 片段是前后端共享的唯一契约。
 *
 * 时间单位统一为秒（浮点），帧率只用于时间码显示与导出，避免整数时间码换算错位。
 */

/** 工程文件内部标识（zip 内 project.json 的 format 字段） */
export const PROJECT_FORMAT = 'OKVIDEO';
export const PROJECT_VERSION = 1;

export type TrackType = 'video' | 'overlay' | 'subtitle' | 'audio';

export type ClipKind = 'video' | 'image' | 'audio' | 'text' | 'color';

export type MediaKind = 'video' | 'audio' | 'image' | 'color';

export type ThemeMode = 'dark' | 'light' | 'system';

/** 转场类型：叠化（交叉溶解）、黑场、白场 */
export type TransitionKind =
  | 'dissolve'
  | 'black'
  | 'white'
  | 'slideLeft'
  | 'slideRight'
  | 'slideUp'
  | 'slideDown';

export interface ClipTransition {
  kind: TransitionKind;
  /** 转场时长（秒），以拼接点为中点 */
  duration: number;
}

export interface ClipCrop {
  /** 四边裁掉的相对比例，0–0.45；导出按素材像素裁切 */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ClipKeyframe {
  /** 相对片段入点的时间（秒） */
  time: number;
  x: number;
  y: number;
  scale: number;
  opacity: number;
  /** 到下一个关键帧的缓动方式，缺省线性 */
  easing?: 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
}

export interface ClipVolumeKeyframe {
  /** 相对片段入点的时间（秒） */
  time: number;
  /** 0–2，1 为原始音量，0 为静音 */
  volume: number;
}

export interface ClipTransform {
  /** 画面中心相对舞台中心的偏移，0 为居中；单位是工程像素 */
  x: number;
  y: number;
  /** 相对工程尺寸的缩放，1 为铺满 */
  scale: number;
  opacity: number;
  /** 顺时针旋转角度 */
  rotation?: 0 | 90 | 180 | 270;
  flipH?: boolean;
  flipV?: boolean;
  crop?: ClipCrop;
  /** 视频稳定强度 0（关闭）…10；导出时两遍 vidstab */
  stabilize?: number;
}

/** RGB 曲线控制点，x/y 均为 0–1，按 x 递增 */
export interface CurvePoint {
  x: number;
  y: number;
}

/** 四组曲线：all 为亮度曲线，r/g/b 为单通道；空数组表示线性 */
export interface ClipCurves {
  all: CurvePoint[];
  r: CurvePoint[];
  g: CurvePoint[];
  b: CurvePoint[];
}

export interface ClipFilter {
  brightness: number;
  contrast: number;
  saturation: number;
  /** 色温 -100（冷）…100（暖），0 为原始 */
  temperature?: number;
  /** 色调 -100（绿）…100（品红），0 为原始 */
  tint?: number;
  /** 伽马，1 为原始 */
  gamma?: number;
  /** 3D LUT（.cube）绝对路径；仅导出应用 */
  lut?: string;
  /** RGB / 亮度曲线；仅导出应用 */
  curves?: ClipCurves;
}

/** 片段级音频滤镜；0 表示关闭，数值为强度 */
export interface ClipAudioFilter {
  /** 降噪强度 0–100 */
  denoise: number;
  /** 回声强度 0–100 */
  echo: number;
  /** 音量归一化 */
  normalize: boolean;
  /** 三段 EQ 增益（dB），范围 -12–12 */
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  /** 压缩强度 0–100 */
  compressor: number;
}

export interface ClipText {
  content: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  bold: boolean;
  /** 黑底描边，保证浅色画面上也看得清 */
  outline: boolean;
  /** 水平对齐；位置仍由片段的 transform 控制 */
  align: 'left' | 'center' | 'right';
  /** 入场动画：淡入 / 左侧滑入 / 下方滑入 */
  animation?: 'none' | 'fade' | 'slideLeft' | 'slideUp';
}

/** 绿幕抠像参数；仅导出应用，预览不实时抠像 */
export interface ClipChromaKey {
  /** 键色，十六进制 #rrggbb */
  color: string;
  /** 相似度 0–1 */
  similarity: number;
  /** 边缘混合 0–1 */
  blend: number;
  /** 溢色抑制 0–1，0 为关闭 */
  spill: number;
}

export interface Clip {
  id: string;
  kind: ClipKind;
  name: string;
  /** 运行时是本地绝对路径；保存工程时改写为相对路径或 media/ 内部路径 */
  source: string;
  /** 纯色背景片段的颜色 */
  color?: string;
  /** 素材原始时长（秒）；图片 / 纯色 / 字幕为 0 */
  sourceDuration: number;
  /** 素材内入点、出点（秒） */
  inPoint: number;
  outPoint: number;
  /** 时间线起点（秒） */
  start: number;
  /** 片段时长（秒） */
  duration: number;
  speed: number;
  /** 倒放：预览保持正放，导出时视频与音频反向 */
  reverse?: boolean;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  transform: ClipTransform;
  /** 位置/缩放/不透明度关键帧；存在时导出按时间插值 */
  keyframes?: ClipKeyframe[];
  /** 音量关键帧（相对片段本地的秒）：导出与预览按时间线性插值 */
  volumeKeyframes?: ClipVolumeKeyframe[];
  filter: ClipFilter;
  /** 绿幕抠像参数 */
  key?: ClipChromaKey;
  /** 音频滤镜（对素材里的声音生效） */
  audioFilter?: ClipAudioFilter;
  /** 素材是否含音轨；导出时决定要不要接音频链 */
  hasAudio: boolean;
  text?: ClipText;
  /** 与前一相邻片段之间的转场（拼接点在自身起点） */
  transition?: ClipTransition;
  /** 编组标识：同一组的片段会一起移动、一起选中、一起删除 */
  groupId?: string;
  /** 打开工程时素材没找到 */
  missing?: boolean;
}

export interface Track {
  id: string;
  type: TrackType;
  name: string;
  /** 视频轨：是否显示；音频轨：是否出声 */
  enabled: boolean;
  /** 混音静音；只影响音频，不影响画面 */
  muted?: boolean;
  locked: boolean;
  /** 轨道行高（px），默认由主题变量决定 */
  height?: number;
  /** 轨道增益，1 为原始音量 */
  volume?: number;
  /** 声道平衡 -1 全左 / 0 居中 / 1 全右 */
  pan?: number;
  /** 独奏：有声轨道中存在独奏时，其余轨道的音频静音 */
  solo?: boolean;
  /** 自动闪避：其他画面片段有声音时自动降低本轨音量 */
  ducking?: boolean;
  /** 闪避时保留的音量比例 0–1 */
  duckLevel?: number;
  /** 闪避压低的过渡时间（秒） */
  duckAttack?: number;
  /** 闪避恢复的过渡时间（秒） */
  duckRelease?: number;
  /** 作为闪避触发源的轨道 id；空数组表示所有带原声的画面轨 */
  duckTriggers?: string[];
  clips: Clip[];
}

export interface Marker {
  id: string;
  time: number;
  label: string;
  color: string;
}

export interface Project {
  format: string;
  version: number;
  name: string;
  width: number;
  height: number;
  fps: number;
  tracks: Track[];
  /** 时间线标记点：便于定位与剪辑段落 */
  markers?: Marker[];
  createdAt: number;
  modified: boolean;
}

/** 素材库条目：导入后缓存的探测结果与缩略图 */
export interface MediaAsset {
  id: string;
  name: string;
  path: string;
  kind: MediaKind;
  /** 纯色条目的色值 */
  color?: string;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  /** 缩略图 data URL；音频与纯色可能为空 */
  thumb: string | null;
}

export interface Settings {
  theme: ThemeMode;
  /** 拖动片段时吸附到相邻片段 / 播放头 */
  snap: boolean;
  /** 导入含音轨视频时是否询问「把声音分离成独立音频素材」 */
  askSplitAudio: boolean;
  /** 编辑过程中自动保存一份可恢复的工程快照 */
  autosave: boolean;
}

/** 自动保存快照：只包含工程结构，不包含素材二进制 */
export interface AutosaveSnapshot {
  savedAt: number;
  /** 自动保存时的工程文件路径；恢复时作为参考，不直接覆盖原文件 */
  filePath: string | null;
  packMedia: boolean;
  project: Project;
}

export interface NewProjectInput {
  name: string;
  width: number;
  height: number;
  fps: number;
}

/** 创建后可在「项目设置」里修改的工程属性 */
export interface ProjectSettingsInput {
  name: string;
  width: number;
  height: number;
  fps: number;
}

export type ExportFormat = 'mp4' | 'mp3' | 'wav' | 'gif';

export type VideoEncoder = 'x264' | 'nvenc' | 'qsv' | 'amf';

export interface ExportQuality {
  /** H.264 CRF，越小越清晰 */
  crf: number;
  /** x264 preset */
  preset: 'ultrafast' | 'veryfast' | 'fast' | 'medium' | 'slow' | 'veryslow';
  /** AAC 码率（kbps） */
  audioBitrate: number;
  /** 编码器：默认 CPU x264；硬件编码需本机支持 */
  encoder?: VideoEncoder;
}

export interface ExportOptions {
  format: ExportFormat;
  width: number;
  height: number;
  fps: number;
  outputPath: string;
  /** MP4 质量参数；缺省为 crf 20 / veryfast / 192k */
  quality?: ExportQuality;
  /** 仅 GIF：导出区间与循环次数（0 = 无限循环） */
  gif?: { start: number; end: number; loop: number };
}

/** 保存工程时由序列化逻辑返回的打包信息 */
export interface SerializeResult {
  json: string;
  /** 需要打进 zip 的素材绝对路径（已去重） */
  mediaFiles: string[];
}

/** 打开 `.okvideo` 后交给 store 的工程数据 */
export interface LoadedProject {
  project: Project;
  /** 工程文件绝对路径 */
  filePath: string;
  /** 工程是否内嵌素材 */
  packMedia: boolean;
  /** 缺失素材数量（0 表示全部就绪） */
  missing?: number;
}
