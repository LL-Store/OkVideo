/**
 * 领域模型：OkVideo 的工程 / 轨道 / 片段是前后端共享的唯一契约。
 *
 * 时间单位统一为秒（浮点），帧率只用于时间码显示与导出，避免整数时间码换算错位。
 */

/** 工程文件内部标识（zip 内 project.json 的 format 字段） */
export const PROJECT_FORMAT = 'OKVIDEO';
export const PROJECT_VERSION = 1;

export type TrackType = 'video' | 'overlay' | 'subtitle' | 'audio';

export type ClipKind = 'video' | 'image' | 'audio' | 'text' | 'color' | 'adjust';

/** 图层混合模式；normal 为不混合。预览走 CSS mix-blend-mode，导出走 ffmpeg blend 滤镜 */
export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten';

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
  | 'slideDown'
  | 'wipeLeft'
  | 'wipeRight'
  | 'wipeUp'
  | 'wipeDown'
  | 'circleCrop'
  | 'circleOpen'
  | 'circleClose'
  | 'zoomIn'
  | 'pixelize'
  | 'blurTransition'
  | 'diagTL'
  | 'diagBR'
  | 'smoothLeft'
  | 'smoothRight'
  | 'smoothUp'
  | 'smoothDown'
  | 'rectCrop'
  | 'distance'
  | 'radial'
  | 'vertOpen'
  | 'vertClose'
  | 'horzOpen'
  | 'horzClose'
  | 'wipeTL'
  | 'wipeTR'
  | 'wipeBL'
  | 'wipeBR'
  | 'diagTR'
  | 'diagBL'
  | 'hlSlice'
  | 'hrSlice'
  | 'vuSlice'
  | 'vdSlice'
  | 'squeezeH'
  | 'squeezeV'
  | 'coverLeft'
  | 'coverRight'
  | 'coverUp'
  | 'coverDown'
  | 'revealLeft'
  | 'revealRight'
  | 'revealUp'
  | 'revealDown'
  | 'hlWind'
  | 'hrWind'
  | 'vuWind'
  | 'vdWind'
  | 'fadeGrays'
  | 'fadeFast'
  | 'fadeSlow';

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
  /** 阴影冷暖 -100（冷蓝）…100（暖红），0 为原始；colorbalance shadow */
  balanceShadow?: number;
  /** 中间调冷暖 -100（冷蓝）…100（暖红），0 为原始；colorbalance midtone */
  balanceMid?: number;
  /** 高光冷暖 -100（冷蓝）…100（暖红），0 为原始；colorbalance highlight */
  balanceHighlight?: number;
  /** 色相旋转 -180…180 度，0 为原始；仅导出应用，hue 通道旋转 */
  hue?: number;
  /** HSL 定向调色目标色组：r 红 / y 黄 / g 绿 / c 青 / b 蓝 / m 品红 */
  hslColor?: 'r' | 'y' | 'g' | 'c' | 'b' | 'm';
  /** 定向饱和度 -100…100，0 为原始，作用于 hslColor 指定色组 */
  hslSaturation?: number;
  /** 定向明度 -100…100，0 为原始，作用于 hslColor 指定色组 */
  hslLightness?: number;
  /** 定向色相偏移 -180…180 度，0 为原始，作用于 hslColor 指定色组 */
  hslHue?: number;
  /** 伽马，1 为原始 */
  gamma?: number;
  /** 3D LUT（.cube）绝对路径；仅导出应用 */
  lut?: string;
  /** RGB / 亮度曲线；仅导出应用 */
  curves?: ClipCurves;
  /** 模糊半径 px，0 为关闭；预览 CSS blur，导出 gblur（sigma=半径/2） */
  blur?: number;
  /** 发光强度 0–100，0 为关闭；预览 drop-shadow；导出叠加轨非文字片段双层 gblur 提亮光晕合成，主轨铺满/文字/动画片段回退普通叠加 */
  glow?: number;
  /** 锐化强度 0–100，0 为关闭；仅导出应用，unsharp 亮度与色度同量 */
  sharpen?: number;
  /** 胶片颗粒 0–100，0 为关闭；仅导出应用，noise 时域均匀噪点 */
  grain?: number;
  /** 降噪强度 0–100，0 为关闭；仅导出应用，hqdn3d 空域 + 时域降噪（亮度通道） */
  denoise?: number;
  /** 色彩降噪强度 0–100，0 为跟随亮度降噪；hqdn3d 色彩通道空间/时域强度 */
  denoiseChroma?: number;
  /** 强降噪开关：在常规降噪后再叠加 nlmeans 非局部均值降噪，适合高噪点素材 */
  denoiseStrong?: boolean;
  /** bm3d 三维块匹配降噪开关：basic 估计模式，降噪强度高、编码耗时较长，仅导出应用 */
  bm3d?: boolean;
  /** 去色带开关：deband 消除渐变天空 / 暗部的阶梯状色带 */
  deband?: boolean;
  /** 去块效应开关：deblock 消除压缩宏块边缘方块 */
  deblock?: boolean;
  /** 去块弱档：true 用 weak 轻微去块，默认 false 用 strong 强去块 */
  deblockWeak?: boolean;
  /** 去隔行开关：yadif 把隔行扫描素材转为逐行，消除梳齿纹 */
  deinterlace?: boolean;
  /** 镜头畸变校正 -100…100，0 关闭；负值校正桶形（广角鼓出）、正值校正枕形，lenscorrection */
  lensDistort?: number;
  /** 镜头畸变二次径向系数 -100…100，0 默认；叠加 k1 的高阶畸变校正，lenscorrection k2 */
  lensK2?: number;
  /** 色度降噪开关：chromanr 压制彩色噪点（与亮度降噪互补） */
  chromaDenoise?: boolean;
  /** 梯度抑制开关：gradfun 去除压缩伪影与大块平滑区的色带 */
  gradfun?: boolean;
  /** 时域降噪开关：atadenoise 跨帧自适应降噪，抑制时序噪点 */
  temporalDenoise?: boolean;
  /** 故障强度 0–100，0 为关闭；仅导出应用，rgbashift 红蓝通道错位色差 */
  glitch?: number;
  /** 暗角强度 0–100，0 为关闭；仅导出应用，vignette 四周压暗 */
  vignette?: number;
  /** 像素化强度 0–100，0 为关闭；仅导出应用，pixelize 块像素马赛克 */
  pixelize?: number;
  /** 色调分离强度 0–100，0 为关闭；仅导出应用，elbg 颜色量化复古调色板 */
  posterize?: number;
  /** 方向运动模糊 0–100，0 为关闭；仅导出应用，dblur 沿固定方向径向模糊 */
  motionBlur?: number;
  /** 反色开关；仅导出应用，negate 取补色 */
  negative?: boolean;
  /** 黑白去色开关；仅导出应用，monochrome 转中性黑白片 */
  blackWhite?: boolean;
  /** 自适应锐化 0–100，0 为关闭；仅导出应用，cas 对比自适应锐化 */
  cas?: number;
  /** 时域中值降噪 0–100，0 为关闭；仅导出应用，tmedian 跨帧取中值抑制椒盐/时序噪点 */
  tmedian?: number;
  /** 保边模糊 0–100，0 为关闭；仅导出应用，smartblur 平滑色块同时保留边缘 */
  edgeBlur?: number;
  /** 余晖拖影 0–100，0 为关闭；仅导出应用，lagfun 帧间衰减残留运动拖尾 */
  trail?: number;
  /** 自动对比度 0–100，0 为关闭；仅导出应用，histeq 直方图均衡提升低对比画面 */
  autoContrast?: number;
  /** 自然饱和度 0–100，0 为关闭；仅导出应用，vibrance 智能提升低饱和像素避免过艳 */
  vibrance?: number;
  /** 自动白平衡开关；仅导出应用，grayworld 按灰度世界假设校正偏色 */
  autoWhite?: boolean;
  /** 去闪烁开关；仅导出应用，deflicker 帧窗均值平滑曝光/灯光频闪 */
  deFlicker?: boolean;
  /** 手动色温 -100…100，0 为中性（6500K）；负值偏暖、正值偏冷，colortemperature */
  colorTemp?: number;
  /** 曝光补偿 -3…3 EV，0 为中性；正值提亮、负值压暗，exposure */
  exposure?: number;
}

/** 片段级音频滤镜；0 表示关闭，数值为强度 */
export interface ClipAudioFilter {
  /** 降噪强度 0–100 */
  denoise: number;
  /** FFT 降噪噪声底 dB，范围 -80…-20，默认 -25；判定为噪声的电平门槛，afftdn nf */
  denoiseNf?: number;
  /** 回声强度 0–100 */
  echo: number;
  /** 回声延迟 ms，范围 20…300，默认 40；反射声距直达声的间隔，aecho delay */
  echoDelay?: number;
  /** 回声衰减系数 0.05…0.6，默认 0.3；反射声相对直达声的余量，aecho decay */
  echoDecay?: number;
  /** 回声输入增益 0…1，默认 0.8；直达声电平，aecho in_gain */
  echoInGain?: number;
  /** 回声输出增益 0…1，默认 0.9；反射声电平，aecho out_gain */
  echoOutGain?: number;
  /** 音量归一化 */
  normalize: boolean;
  /** 语音响度平稳开关：压缩大信号、抬升小信号让人声更均匀，speechnorm */
  speechnorm?: boolean;
  /** 语音平稳压大系数，范围 1…4，默认 2；越大压低响段越狠，speechnorm expansion */
  speechExpansion?: number;
  /** 语音平稳抬小系数，范围 1…4，默认 2；越大抬升轻段越明显，speechnorm compression */
  speechCompression?: number;
  /** 三段 EQ 增益（dB），范围 -12–12 */
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  /** 低频中心频率 Hz，范围 20…500，默认 250；equalizer f */
  eqLowFreq?: number;
  /** 中频中心频率 Hz，范围 200…5000，默认 1000；equalizer f */
  eqMidFreq?: number;
  /** 高频中心频率 Hz，范围 1000…16000，默认 4000；equalizer f */
  eqHighFreq?: number;
  /** 三段峰值带宽 Q，范围 0.1…5，默认 1；equalizer w */
  eqQ?: number;
  /** 压缩强度 0–100 */
  compressor: number;
  /** 压缩阈值 dB，范围 -60…0，默认 -20；高于该电平的信号被压，acompressor threshold */
  compThreshold?: number;
  /** 压缩启动时间 ms，范围 1…200，默认 20；信号越过阈值后进入压缩的快慢，acompressor attack */
  compAttack?: number;
  /** 压缩释放时间 ms，范围 10…1000，默认 250；信号回落后退出压缩的快慢，acompressor release */
  compRelease?: number;
  /** 压缩拐点 1…8，默认 2；阈值附近的平滑过渡宽度，acompressor knee */
  compKnee?: number;
  /** 升降调半音（支持小数，可做音分微调），范围 -12…12，0 为原始；变调不变速 */
  pitch?: number;
  /** 低切频率 Hz，0 为关闭；切除低于该频率的低频隆隆声，范围 20–400 */
  highpass?: number;
  /** 高切频率 Hz，0 为关闭；切除高于该频率的高频嘶声，范围 2000–16000 */
  lowpass?: number;
  /** 带通中心频率 Hz，0 为关闭；只保留该频段附近声音（bandpass），范围 50–16000 */
  bandpass?: number;
  /** 带阻中心频率 Hz，0 为关闭；切除该频段附近声音（bandreject，陷波），范围 50–16000 */
  bandreject?: number;
  /** 带通/带阻带宽 Q，范围 0.1…20，默认 1；Q 越高带宽越窄，两者共用，bandpass/bandreject 的 width */
  bandQ?: number;
  /** 震音强度 0–100，0 为关闭；音量周期性起伏（tremolo） */
  tremolo?: number;
  /** 震音频率 Hz，范围 0.1–20，默认 5；仅在 tremolo > 0 时生效 */
  tremoloRate?: number;
  /** 震音深度 0…1，默认 0.5；tremolo d */
  tremoloDepth?: number;
  /** 限幅强度 0–100，0 为关闭；压缩后防爆音削波，alimiter */
  limiter?: number;
  /** 限幅启动时间 ms，范围 1…200，默认 5；信号超阈值后进入限幅的快慢，alimiter attack */
  limiterAttack?: number;
  /** 限幅释放时间 ms，范围 10…1000，默认 50；信号回落之后退出限幅的快慢，alimiter release */
  limiterRelease?: number;
  /** 噪声门强度 0–100，0 为关闭；低于阈值的底噪静音，agate */
  gate?: number;
  /** 噪声门阈值 dB，范围 -60…-10，默认 -30；gate>0 时生效，导出换算为线性幅度 */
  gateThreshold?: number;
  /** 噪声门压制比，范围 1…10，默认 2；越高低于阈值的信号关闭越狠，agate ratio */
  gateRatio?: number;
  /** 噪声门启动时间 ms，范围 1…200，默认 20；信号越过阈值后开门的快慢，agate attack */
  gateAttack?: number;
  /** 噪声门释放时间 ms，范围 20…1000，默认 250；信号跌回阈值后关门的快慢，agate release */
  gateRelease?: number;
  /** 非局部均值降噪强度 0–100，0 为关闭；叠加在 FFT 降噪之后，anlmdn */
  anlmdn?: number;
  /** 非局部均值降噪研究窗时长 s，范围 0.002…0.02，默认 0.006；anlmdn r */
  anlmdnResearch?: number;
  /** 削波修复开关；去除已削波样本的平顶失真，adeclip */
  declip?: boolean;
  /** 去削波窗口大小 10…100，默认 55；adeclip w */
  declipW?: number;
  /** 去削波窗口重叠 50…95，默认 75；adeclip o */
  declipO?: number;
  /** 去削波检测阈值 1…100，默认 10；adeclip t */
  declipT?: number;
  /** 去削波叠加方法 0 叠加 / 1 重叠保存，默认 0；adeclip m */
  declipM?: number;
  /** 去削波直方图尺寸 100…9999，默认 1000；adeclip n */
  declipN?: number;
  /** 脉冲去噪开关；去除咔哒 / 脉冲式突发噪声，adeclick */
  declick?: boolean;
  /** 去咔哒窗口大小 10…100，默认 55；adeclick w */
  declickW?: number;
  /** 去咔哒窗口重叠 50…95，默认 75；adeclick o */
  declickO?: number;
  /** 去咔哒检测阈值 1…100，默认 2；adeclick t */
  declickT?: number;
  /** 去咔哒 burst 融合 0…10，默认 2；adeclick b */
  declickB?: number;
  /** 去咔哒叠加方法 0 叠加 / 1 重叠保存，默认 0；adeclick m */
  declickM?: number;
  /** 立体声拓宽 0–100；增大左右声道差异，extrastereo */
  stereoWiden?: number;
  /** 镶边特效 0–100；扫频延迟调制，flanger */
  flanger?: number;
  /** 镶边调制速度 Hz，范围 0.1…10，默认 0.5；仅在 flanger > 0 时生效，flanger speed */
  flangerSpeed?: number;
  /** 镶边再生反馈 -95…95，默认 0；延迟信号回授量，flanger regen */
  flangerRegen?: number;
  /** 镶边基础延迟 ms，范围 0…30，默认 0；flanger delay */
  flangerDelay?: number;
  /** 镶边波形 0 正弦 / 1 三角，默认 0；flanger shape */
  flangerShape?: number;
  /** 镶边扫频相位 0…360°，默认 25；flanger phase */
  flangerPhase?: number;
  /** 镶边插值 0 线性 / 1 二次，默认 0；flanger interp */
  flangerInterp?: number;
  /** 低频搁架提升 -12..12 dB，bass */
  bass?: number;
  /** 低频搁架截止频率 Hz，范围 20…500，默认 100；bass f */
  bassFreq?: number;
  /** 高频搁架提升 -12..12 dB，treble */
  treble?: number;
  /** 高频搁架截止频率 Hz，范围 1000…16000，默认 3000；treble f */
  trebleFreq?: number;
  /** 小波降噪 0–100；小波阈值降噪，afwtdn */
  wavet?: number;
  /** 小波分解层数 1…12，默认 10；afwtdn levels */
  wavetLevels?: number;
  /** 音高颤音 0–100；周期性音高摆动，vibrato */
  vibrato?: number;
  /** 颤音频率 Hz，范围 0.1…20，默认 5；仅在 vibrato > 0 时生效，vibrato f */
  vibratoRate?: number;
  /** 颤音深度 0…1，默认 0.5；vibrato d */
  vibratoDepth?: number;
  /** 合唱 0–100；多声部延迟叠加加厚，chorus */
  chorus?: number;
  /** 合唱延迟基准 ms，范围 20…100，默认 40；双声部按 1:1.5 展开，chorus delays */
  chorusDelay?: number;
  /** 合唱扫频速度 Hz，范围 0.1…2，默认 0.4；仅在 chorus > 0 时生效，chorus speeds */
  chorusSpeed?: number;
  /** 合唱输入增益 0…1，默认 0.4；直达声部电平，chorus in_gain */
  chorusInGain?: number;
  /** 合唱输出增益 0…1，默认 0.4；叠加后声部电平，chorus out_gain */
  chorusOutGain?: number;
  /** 相位调制 0–100；梳状滤波扫频，aphaser */
  phaser?: number;
  /** 相位扫频速度 Hz，范围 0.1…2，默认 0.5；仅在 phaser > 0 时生效，aphaser speed */
  phaserSpeed?: number;
  /** 相位延迟 ms，范围 0…5，默认 3；梳状滤波偏移量，aphaser delay */
  phaserDelay?: number;
  /** 相位反馈衰减 0…0.99，默认 0.4；aphaser decay */
  phaserDecay?: number;
  /** 相位类型 0 三角/1 正弦，默认 0；aphaser type */
  phaserType?: number;
  /** 清晰度增强 0–100；谐波/细节锐化，crystalizer */
  crystalizer?: number;
  /** 去齿音 0–100；压制人声高频嘶齿，deesser */
  deesser?: number;
  /** 去齿音归一化频率 0.01…0.95，默认 0.5；齿音中心频段，deesser f */
  deesserFreq?: number;
  /** 去齿音最大去齿音量 0…1，默认 0.5；deesser m */
  deesserMax?: number;
  /** 高频激励 0–100；添加高频谐波空气感，aexciter */
  exciter?: number;
  /** 高频激励起始频率 Hz，范围 2000…12000，默认 7500；高于该频率叠加谐波，aexciter freq */
  exciterFreq?: number;
  /** 高频激励谐波量 0.1…10，默认 8.5；谐波丰满度，aexciter drive */
  exciterDrive?: number;
  /** 低音增强 0–100；提升低频量感，asubboost */
  subBoost?: number;
  /** 低音增强截止频率 Hz，范围 20…200，默认 100；低于该频率的低音被提升，asubboost cutoff */
  subBoostCutoff?: number;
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
  /** 入场动画：淡入 / 左右滑入 / 上下滑入 */
  animation?: 'none' | 'fade' | 'slideLeft' | 'slideRight' | 'slideUp' | 'slideDown';

  /** 描边颜色，#rrggbb；缺省 #000000 */
  outlineColor?: string;
  /** 描边粗细（工程坐标 px）；<=0 或缺省走默认 max(2, fontSize*0.07) */
  outlineWidth?: number;

  /** 阴影颜色；缺省透明（无阴影） */
  shadowColor?: string;
  /** 阴影模糊半径 px，缺省 0 */
  shadowBlur?: number;
  /** 阴影水平偏移 px，缺省 0 */
  shadowOffsetX?: number;
  /** 阴影垂直偏移 px，缺省 0 */
  shadowOffsetY?: number;

  /** 字距 px（工程坐标），缺省 0 */
  letterSpacing?: number;
  /** 行距倍数，缺省 1.35，建议范围 1.0–2.0 */
  lineHeight?: number;

  /** 背景条颜色 #rrggbb；空串或缺省 = 无背景 */
  bgColor?: string;
  /** 背景条不透明度 0–1，缺省 1 */
  bgOpacity?: number;
  /** 背景条左右内边距 px，缺省 12 */
  bgPaddingX?: number;
  /** 背景条上下内边距 px，缺省 6 */
  bgPaddingY?: number;
  /** 背景条圆角 px，缺省 6 */
  bgRadius?: number;

  /** 渐变起始色 #rrggbb；与 gradientTo 同时有值才启用渐变，否则用纯色 color */
  gradientFrom?: string;
  /** 渐变结束色 #rrggbb */
  gradientTo?: string;
  /** 渐变角度 deg，缺省 180（自上而下） */
  gradientAngle?: number;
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
  /** 视音频链接标识：配对的视频 / 音频片段共享同一 linkId，一起选中、一起移动 */
  linkId?: string;
  /** 叠放层级，越大越在上；缺省 0，仅叠加类片段之间有意义 */
  zIndex?: number;
  /** 图层混合模式，缺省 normal */
  blend?: BlendMode;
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

export type SnapStrength = 'low' | 'medium' | 'high' | 'custom';

export interface Settings {
  theme: ThemeMode;
  /** 拖动片段时吸附到相邻片段 / 播放头 */
  snap: boolean;
  /** 吸附灵敏度档位：低 / 中 / 高 / 自定义，对应吸附窗口像素阈值 */
  snapStrength: SnapStrength;
  /** 自定义吸附窗口（像素），仅 snapStrength === 'custom' 时生效 */
  snapCustomPx: number;
  /** 导入含音轨视频时是否询问「把声音分离成独立音频素材」 */
  askSplitAudio: boolean;
  /** 编辑过程中自动保存一份可恢复的工程快照 */
  autosave: boolean;
  /** 预览叠加 90% 动作安全框 */
  showSafeFrame: boolean;
  /** 预览叠加三分网格参考线 */
  showGrid: boolean;
  /** 预览下方显示示波器（直方图 / 波形 / 矢量图） */
  showScope: boolean;
  /** 撤销 / 重做历史步数上限，范围 10–500 */
  historyLimit: number;
  /** 预览期对已有代理的视频挂低清代理减轻解码负担；关闭后预览与导出均走原片 */
  useProxy: boolean;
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

export type ExportFormat = 'mp4' | 'mov' | 'mkv' | 'webm' | 'mp3' | 'wav' | 'flac' | 'gif';

export type VideoEncoder = 'x264' | 'hevc' | 'prores' | 'nvenc' | 'qsv' | 'amf';

export interface ExportQuality {
  /** H.264 CRF，越小越清晰 */
  crf: number;
  /** x264 preset */
  preset: 'ultrafast' | 'veryfast' | 'fast' | 'medium' | 'slow' | 'veryslow';
  /** AAC 码率（kbps） */
  audioBitrate: number;
  /** 编码器：默认 CPU x264；硬件编码需本机支持 */
  encoder?: VideoEncoder;
  /** 码率控制：crf 质量模式（默认）/ cbr 定码率；仅 x264 接 CBR */
  rateControl?: 'crf' | 'cbr';
  /** CBR 目标视频码率（kbps） */
  targetBitrate?: number;
  /** 二次编码（two-pass）：仅 x264 视频，先统计再按目标码率编码；忽略 CRF */
  twoPass?: boolean;
  /** ProRes 档位：0 Proxy / 1 LT / 2 Normal / 3 HQ（默认）/ 4 4444 / 5 4444 XQ；仅 prores 编码生效 */
  proresProfile?: number;
}

export type WatermarkPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface WatermarkOptions {
  /** 水印图片绝对路径（建议透明 PNG） */
  path: string;
  position: WatermarkPosition;
  /** 水印宽度相对画面宽度的比例，0.05–0.5 */
  scale: number;
  /** 不透明度，0.1–1 */
  opacity: number;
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
  /** 全程叠加的角落水印；仅视频容器导出应用 */
  watermark?: WatermarkOptions;
  /** 随片导出封面帧 PNG；仅视频容器应用，at 为时间点（秒） */
  cover?: { enabled: boolean; at: number };
}

/** 保存工程时由序列化逻辑返回的打包信息 */
export interface SerializeResult {
  json: string;
  /** 需要打进 zip 的素材绝对路径（已去重） */
  mediaFiles: string[];
  /**
   * 素材 → zip 内部路径的映射。
   * 保存时直接照着它流式复制，不用再从 json 里逐个查（那是 O(n²)）。
   */
  mediaEntries: SerializeMediaEntry[];
}

export interface SerializeMediaEntry {
  absPath: string;
  innerPath: string;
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
