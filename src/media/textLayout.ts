/** 字幕绘制：预览与导出共用同一套排版规则，保证所见即所得。 */

import type { Clip, ClipText } from '@/types';

/** 归一化后的确定值；canvas 与面板/预览都从这里读，避免默认值散落多处。 */
export interface ResolvedText {
  outlineColor: string;
  outlineWidth: number;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  letterSpacing: number;
  lineHeight: number;
  bgColor: string;
  bgOpacity: number;
  bgPaddingX: number;
  bgPaddingY: number;
  bgRadius: number;
  gradientFrom: string;
  gradientTo: string;
  gradientAngle: number;
}

const HEX_RE = /^#[0-9a-f]{6}$/i;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

/** #rrggbb + 0–1 透明度 -> rgba() 字符串；非法颜色回退全透明。 */
export function hexToRgba(hex: string, alpha: number): string {
  if (!HEX_RE.test(hex)) return 'rgba(0,0,0,0)';
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const a = clamp(alpha, 0, 1);
  return `rgba(${r},${g},${b},${a})`;
}

/** 把可选样式字段补成确定值并做 clamp；fontSize 用于描边粗细默认值。 */
export function resolveText(text: ClipText, fontSize: number): ResolvedText {
  const outlineWidth =
    typeof text.outlineWidth === 'number' && text.outlineWidth > 0
      ? clamp(text.outlineWidth, 0, fontSize * 0.3)
      : Math.max(2, fontSize * 0.07);

  return {
    outlineColor: HEX_RE.test(text.outlineColor ?? '') ? (text.outlineColor as string) : '#000000',
    outlineWidth,
    shadowColor: text.shadowColor ?? 'transparent',
    shadowBlur: clamp(text.shadowBlur ?? 0, 0, 50),
    shadowOffsetX: clamp(text.shadowOffsetX ?? 0, -50, 50),
    shadowOffsetY: clamp(text.shadowOffsetY ?? 0, -50, 50),
    letterSpacing: clamp(text.letterSpacing ?? 0, -10, 40),
    lineHeight: clamp(text.lineHeight ?? 1.35, 1.0, 2.0),
    bgColor: HEX_RE.test(text.bgColor ?? '') ? (text.bgColor as string) : '',
    bgOpacity: clamp(text.bgOpacity ?? 1, 0, 1),
    bgPaddingX: clamp(text.bgPaddingX ?? 12, 0, 60),
    bgPaddingY: clamp(text.bgPaddingY ?? 6, 0, 60),
    bgRadius: clamp(text.bgRadius ?? 6, 0, 40),
    gradientFrom: HEX_RE.test(text.gradientFrom ?? '') ? (text.gradientFrom as string) : '',
    gradientTo: HEX_RE.test(text.gradientTo ?? '') ? (text.gradientTo as string) : '',
    gradientAngle: clamp(text.gradientAngle ?? 180, 0, 360),
  };
}


/** 按最大宽度折行，保留用户输入的显式换行 */
export function wrapText(
  ctx: CanvasRenderingContext2D,
  text: ClipText,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.content.split(/\n/)) {
    let current = '';
    for (const char of Array.from(paragraph)) {
      const candidate = current + char;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        lines.push(current);
        current = char;
      } else {
        current = candidate;
      }
    }
    lines.push(current);
  }
  return lines;
}

export function fontOf(text: ClipText): string {
  return `${text.bold ? 'bold ' : ''}${text.fontSize}px ${text.fontFamily}`;
}

/** 单行（含字距）在当前字体下的宽度；空行返回 0。 */
function lineWidth(ctx: CanvasRenderingContext2D, line: string, letterSpacing: number): number {
  const chars = Array.from(line);
  if (!chars.length) return 0;
  const glyph = chars.reduce((sum, ch) => sum + ctx.measureText(ch).width, 0);
  return glyph + letterSpacing * (chars.length - 1);
}

/** 手写圆角矩形路径，避免依赖 ctx.roundRect 的兼容差异。 */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 在工程坐标系里绘制字幕；clip 的 transform 作为整体偏移 */
export function drawSubtitle(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  width: number,
  height: number,
): void {
  const text = clip.text;
  if (!text || !text.content.trim()) return;

  const r = resolveText(text, text.fontSize);

  ctx.save();
  ctx.font = fontOf(text);
  ctx.textBaseline = 'top';

  const maxWidth = width * 0.84;
  const lines = wrapText(ctx, text, maxWidth);
  const lineHeight = text.fontSize * r.lineHeight;
  const totalHeight = lines.length * lineHeight;

  // 各行宽度（含字距）与整块宽度
  const lineWidths = lines.map((line) => lineWidth(ctx, line, r.letterSpacing));
  const blockWidth = Math.max(0, ...lineWidths);

  const align = text.align;
  const anchorX = width / 2 + clip.transform.x;
  const anchorLeft = width * 0.08 + clip.transform.x;
  const anchorRight = width * 0.92 + clip.transform.x;
  const blockLeft =
    align === 'left' ? anchorLeft : align === 'right' ? anchorRight - blockWidth : anchorX - blockWidth / 2;

  const y = height * 0.78 - totalHeight / 2 + clip.transform.y;

  ctx.globalAlpha = Math.max(0, Math.min(1, clip.transform.opacity));
  ctx.textAlign = 'left';

  // 1. 背景条（先画底，且不继承文字阴影）
  if (r.bgColor) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    const rectX = blockLeft - r.bgPaddingX;
    const rectY = y - r.bgPaddingY;
    roundRectPath(ctx, rectX, rectY, blockWidth + r.bgPaddingX * 2, totalHeight + r.bgPaddingY * 2, r.bgRadius);
    ctx.fillStyle = hexToRgba(r.bgColor, r.bgOpacity);
    ctx.fill();
  }

  // 2. 文字阴影
  ctx.shadowColor = r.shadowColor;
  ctx.shadowBlur = r.shadowBlur;
  ctx.shadowOffsetX = r.shadowOffsetX;
  ctx.shadowOffsetY = r.shadowOffsetY;

  // 3. 渐变填充色（无渐变回退纯色）
  let fillStyle: string | CanvasGradient = text.color;
  if (r.gradientFrom && r.gradientTo) {
    const cx = blockLeft + blockWidth / 2;
    const cy = y + totalHeight / 2;
    const rad = ((r.gradientAngle - 90) * Math.PI) / 180;
    const dx = Math.sin(rad);
    const dy = -Math.cos(rad);
    const extent = (blockWidth / 2) * Math.abs(dx) + (totalHeight / 2) * Math.abs(dy);
    const gradient = ctx.createLinearGradient(cx - dx * extent, cy - dy * extent, cx + dx * extent, cy + dy * extent);
    gradient.addColorStop(0, r.gradientFrom);
    gradient.addColorStop(1, r.gradientTo);
    fillStyle = gradient;
  }

  // 4. 逐行绘制：先描边后填充，字距逐字符累加
  ctx.lineJoin = 'round';
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineW = lineWidths[index];
    const lineStart = blockLeft + (blockWidth - lineW) / 2;
    const lineY = y + index * lineHeight;
    const chars = Array.from(line);

    let cursor = lineStart;
    if (text.outline) {
      ctx.lineWidth = r.outlineWidth;
      ctx.strokeStyle = r.outlineColor;
      for (const ch of chars) {
        ctx.strokeText(ch, cursor, lineY);
        cursor += ctx.measureText(ch).width + r.letterSpacing;
      }
    }

    cursor = lineStart;
    ctx.fillStyle = fillStyle;
    for (const ch of chars) {
      ctx.fillText(ch, cursor, lineY);
      cursor += ctx.measureText(ch).width + r.letterSpacing;
    }
  }

  ctx.restore();
}
