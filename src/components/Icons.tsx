/**
 * 图标：内联 SVG，避免额外的图片资源与打包路径问题。
 * 统一 16px 视框、currentColor 描边，跟随主题变化。
 */

import type { CSSProperties } from 'react';

export type IconName =
  | 'undo'
  | 'redo'
  | 'scissors'
  | 'copy'
  | 'clipboard'
  | 'duplicate'
  | 'trash'
  | 'play'
  | 'pause'
  | 'skipBack'
  | 'skipForward'
  | 'volume'
  | 'zoomIn'
  | 'zoomOut'
  | 'import'
  | 'export'
  | 'folder'
  | 'plus'
  | 'settings'
  | 'text'
  | 'list'
  | 'video'
  | 'audio'
  | 'image'
  | 'eye'
  | 'eyeOff'
  | 'lock'
  | 'unlock'
  | 'snap'
  | 'close'
  | 'chevronDown'
  | 'check'
  | 'film'
  | 'music'
  | 'layers'
  | 'link'
  | 'linkOff'
  | 'warn'
  | 'properties'
  | 'flag'
  | 'ripple'
  | 'fit'
  | 'sun'
  | 'moon'
  | 'monitor';

const PATHS: Record<IconName, string[]> = {
  // 撤销 / 重做：U 形回钩 + 明确的三角箭头，缩小后也不会糊成一团
  undo: ['M11.6 3.2v3.4a4 4 0 0 1-4 4H3.4', 'M6.6 7.6L3.4 10.6l3.2 3'],
  redo: ['M4.4 3.2v3.4a4 4 0 0 0 4 4h4.2', 'M9.4 7.6l3.2 3-3.2 3'],
  // 剪刀：两个完整圆环手柄 + 交叉刀片 + 中心轴点
  scissors: [
    'M12.2 3L4.9 11.2',
    'M3.8 3L11.1 11.2',
    'M2.6 12.6a1.6 1.6 0 1 1 3.2 0a1.6 1.6 0 1 1-3.2 0',
    'M10.2 12.6a1.6 1.6 0 1 1 3.2 0a1.6 1.6 0 1 1-3.2 0',
  ],
  copy: ['M5.8 5.8h7.4v7.4H5.8z', 'M2.8 10.2V2.8h7.4'],
  clipboard: ['M3.6 4.2h8.8v9.2H3.6z', 'M5.8 2.4h4.4v3.4H5.8z'],
  duplicate: ['M2.8 2.8h7.2v7.2H2.8z', 'M6 6h7.2v7.2H6z'],
  trash: ['M2.8 4.4h10.4', 'M6.2 4.4V2.6h3.6v1.8', 'M4.4 4.4l.6 9h6l.6-9'],
  play: ['M4.8 2.9l8 5.1-8 5.1z'],
  pause: ['M5.2 3h1.8v10H5.2z', 'M9 3h1.8v10H9z'],
  skipBack: ['M3.4 3.4v9.2', 'M12.4 3.4L5.6 8l6.8 4.6z'],
  skipForward: ['M12.6 3.4v9.2', 'M3.6 3.4L10.4 8 3.6 12.6z'],
  volume: [
    'M2.8 6h2.6l3.2-2.6v9.2L5.4 10H2.8z',
    'M11 6.2a3.4 3.4 0 0 1 0 3.6',
    'M12.9 4.6a6 6 0 0 1 0 6.8',
  ],
  zoomIn: [
    'M2.6 6.8a4.2 4.2 0 1 1 8.4 0a4.2 4.2 0 1 1-8.4 0',
    'M10.6 10.6l2.8 2.8',
    'M5.1 6.8h3.4',
    'M6.8 5.1v3.4',
  ],
  zoomOut: [
    'M2.6 6.8a4.2 4.2 0 1 1 8.4 0a4.2 4.2 0 1 1-8.4 0',
    'M10.6 10.6l2.8 2.8',
    'M5.1 6.8h3.4',
  ],
  import: ['M8 2.6v7.4', 'M5.2 7.2l2.8 2.8 2.8-2.8', 'M2.8 12.6h10.4'],
  export: ['M8 9.8V2.4', 'M5.2 5.2l2.8-2.8 2.8 2.8', 'M2.8 12.6h10.4'],
  folder: ['M2.4 12.8V3.6h4.2l1.4 2h5.6v7.2z'],
  plus: ['M8 3.2v9.6', 'M3.2 8h9.6'],
  settings: [
    'M2.8 4.8h10.4',
    'M2.8 11.2h10.4',
    'M5.2 3.4v2.8',
    'M10.8 9.8v2.8',
  ],
  text: ['M3.4 4.2h9.2', 'M8 4.2v8.4', 'M5.9 12.6h4.2'],
  list: ['M3 4.4h.1', 'M5.4 4.4h6.6', 'M3 8h.1', 'M5.4 8h6.6', 'M3 11.6h.1', 'M5.4 11.6h6.6'],
  video: ['M2.6 4.2h7.2v7.6H2.6z', 'M9.8 6.8l3.6-2.4v7.2l-3.6-2.4z'],
  audio: [
    'M3.2 11.4a1.9 1.9 0 1 1 3.8 0a1.9 1.9 0 1 1-3.8 0',
    'M7 11.4V4.4l6.2-1.4v6',
    'M10.6 9a1.8 1.8 0 1 1 3.6 0a1.8 1.8 0 1 1-3.6 0',
  ],
  image: ['M2.6 3.4h10.8v9.2H2.6z', 'M2.6 11l3.6-3.6 2.4 2.4 2-2 3 3'],
  eye: [
    'M1.6 8S4.1 4.2 8 4.2s6.4 3.8 6.4 3.8S11.9 11.8 8 11.8 1.6 8 1.6 8',
    'M6.2 8a1.8 1.8 0 1 1 3.6 0a1.8 1.8 0 1 1-3.6 0',
  ],
  eyeOff: [
    'M1.6 8S4.1 4.2 8 4.2s6.4 3.8 6.4 3.8S11.9 11.8 8 11.8 1.6 8 1.6 8',
    'M2.4 2.4l11.2 11.2',
  ],
  lock: ['M3.8 7h8.4v6.2H3.8z', 'M5.8 7V5.2a2.2 2.2 0 0 1 4.4 0V7'],
  unlock: ['M3.8 7h8.4v6.2H3.8z', 'M5.8 7V5.2a2.2 2.2 0 0 1 4.4 0'],
  // 吸附：磁铁轮廓，两极用短横线收口
  snap: [
    'M3.2 3.2v4.6a4.8 4.8 0 0 0 9.6 0V3.2',
    'M3.2 6.6h2.6',
    'M10.2 6.6h2.6',
    'M2 3.2h2.4',
    'M11.6 3.2H14',
  ],
  close: ['M3.4 3.4l9.2 9.2', 'M12.6 3.4l-9.2 9.2'],
  chevronDown: ['M4.2 6.2L8 10l3.8-3.8'],
  check: ['M2.8 8.4l3.2 3.2 7.2-7.2'],
  film: [
    'M2.4 3.4h11.2v9.2H2.4z',
    'M2.4 6.4h11.2',
    'M2.4 9.6h11.2',
    'M4.8 3.4v9.2',
    'M11.2 3.4v9.2',
  ],
  music: [
    'M3.6 11.4a2 2 0 1 1 4 0a2 2 0 1 1-4 0',
    'M7.6 11.4V4l6-1.4v5.6',
    'M11.4 8.6a1.9 1.9 0 1 1 3.8 0a1.9 1.9 0 1 1-3.8 0',
  ],
  layers: ['M8 2.3l5.5 2.8L8 7.9l-5.5-2.8z', 'M2.5 8.3L8 11.1l5.5-2.8', 'M2.5 11.2L8 14l5.5-2.8'],
  link: [
    'M10.4 13.6a3 3 0 0 1-4.24 0l-2.83-2.83a3 3 0 0 1 4.24-4.24l1.41 1.41',
    'M5.6 2.4a3 3 0 0 1 4.24 0l2.83 2.83a3 3 0 0 1-4.24 4.24l-1.41-1.41',
  ],
  linkOff: [
    'M10.4 13.6a3 3 0 0 1-4.24 0l-2.83-2.83a3 3 0 0 1 1.02-2.24',
    'M5.6 2.4a3 3 0 0 1 4.24 0l2.83 2.83a3 3 0 0 1-1.02 2.24',
    'M3 3l10 10',
  ],
  warn: ['M8 2.4l5.6 10.6H2.4z', 'M8 6.2v3.6', 'M8 11.4h.01'],
  properties: [
    'M2.8 4.4h10.4',
    'M2.8 8h10.4',
    'M2.8 11.6h10.4',
    'M4.6 3.1v2.6',
    'M9.4 6.7v2.6',
    'M6.6 10.3v2.6',
  ],
  // 标记：旗杆 + 三角旗
  flag: ['M3.4 2.4v11.2', 'M3.6 3.1h8.2l-1.8 2.4 1.8 2.4H3.6z'],
  // 波纹删除：向左收拢的箭头 + 后方片段
  ripple: ['M7.2 3.6L3.8 8l3.4 4.4', 'M10 5.4h3.2v5.2h-3.2'],
  // 自适配：四角向外展开
  fit: ['M2.6 6.2V2.6h3.6', 'M13.4 6.2V2.6h-3.6', 'M2.6 9.8v3.6h3.6', 'M13.4 9.8v3.6h-3.6'],
  // 主题：太阳（亮）、月亮（暗）、显示器（跟随系统）
  sun: [
    'M5.4 8a2.6 2.6 0 1 1 5.2 0a2.6 2.6 0 1 1-5.2 0',
    'M8 1.8v1.5',
    'M8 12.7v1.5',
    'M1.8 8h1.5',
    'M12.7 8h1.5',
    'M3.6 3.6l1.1 1.1',
    'M11.3 11.3l1.1 1.1',
    'M12.4 3.6l-1.1 1.1',
    'M4.7 11.3l-1.1 1.1',
  ],
  moon: ['M12.6 9.2A5.2 5.2 0 0 1 6.4 3a5.2 5.2 0 1 0 6.2 6.2z'],
  monitor: ['M2.2 3.2h11.6v7.2H2.2z', 'M6 13.2h4', 'M8 10.4v2.8'],
};

interface IconProps {
  name: IconName;
  size?: number;
  style?: CSSProperties;
  className?: string;
}

export function Icon({ name, size = 16, style, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      className={className}
      aria-hidden="true"
    >
      {PATHS[name].map((path, index) => (
        <path key={index} d={path} />
      ))}
    </svg>
  );
}

/** 品牌标：简洁的播放三角 + 轨道线 */
export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <defs>
        <clipPath id="okvideo-logo-clip">
          <rect width="20" height="20" rx="4.6" />
        </clipPath>
      </defs>
      <rect width="20" height="20" rx="4.6" fill="#E2791E" />
      <g clipPath="url(#okvideo-logo-clip)">
        <path d="M8.2 20L20 8.2V20Z" fill="#000000" opacity="0.14" />
      </g>
      <rect x="4.3" y="5.15" width="5.9" height="1.75" rx="0.875" fill="#FFFFFF" />
      <rect x="4.3" y="9.1" width="5.9" height="1.75" rx="0.875" fill="#FFFFFF" />
      <rect x="4.3" y="13.05" width="5.9" height="1.75" rx="0.875" fill="#FFFFFF" />
      <path d="M11.9 5.2L16 9.95L11.9 14.8Z" fill="#FFFFFF" />
    </svg>
  );
}
