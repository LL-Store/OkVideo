/** 字幕样式归一化（resolveText / hexToRgba）回归测试。 */

import { hexToRgba, resolveText } from '../src/media/textLayout.ts';
import type { ClipText } from '../src/types.ts';

const base: ClipText = {
  content: '测试',
  fontFamily: 'Microsoft YaHei',
  fontSize: 56,
  color: '#ffffff',
  bold: false,
  outline: true,
  align: 'center',
};

// 1. 缺省字段兜底默认值
const fallback = resolveText(base, 56);
const expectedOutline = Math.max(2, 56 * 0.07);
if (Math.abs(fallback.outlineWidth - expectedOutline) > 0.001) {
  throw new Error(`描边默认粗细错误: ${fallback.outlineWidth}`);
}
if (fallback.lineHeight !== 1.35) throw new Error(`行距默认值错误: ${fallback.lineHeight}`);
if (fallback.bgColor !== '') throw new Error(`背景条默认应为空: ${fallback.bgColor}`);
if (fallback.gradientFrom !== '' || fallback.gradientTo !== '') throw new Error('渐变默认应为空');
if (fallback.outlineColor !== '#000000') throw new Error(`描边颜色默认错误: ${fallback.outlineColor}`);

// 2. clamp 边界
const clamped = resolveText(
  { ...base, lineHeight: 5, shadowBlur: 99, letterSpacing: -99, bgOpacity: 5 },
  56,
);
if (clamped.lineHeight !== 2.0) throw new Error(`行距上界错误: ${clamped.lineHeight}`);
if (clamped.shadowBlur !== 50) throw new Error(`模糊上界错误: ${clamped.shadowBlur}`);
if (clamped.letterSpacing !== -10) throw new Error(`字距下界错误: ${clamped.letterSpacing}`);
if (clamped.bgOpacity !== 1) throw new Error(`背景透明度上界错误: ${clamped.bgOpacity}`);

// 3. 非法颜色回退
const badColor = resolveText(
  { ...base, outlineColor: '#zzz', bgColor: 'red', gradientFrom: '#12345', gradientTo: '#abcdef' },
  56,
);
if (badColor.outlineColor !== '#000000') throw new Error('非法描边色未回退黑色');
if (badColor.bgColor !== '') throw new Error('非法背景色未回退空串');
if (badColor.gradientFrom !== '') throw new Error('非法渐变起始色未回退空串');
if (badColor.gradientTo !== '#abcdef') throw new Error('合法渐变结束色被误清');

// 4. hexToRgba 换算与回退
const rgba = hexToRgba('#ffffff', 0.5);
if (rgba !== 'rgba(255,255,255,0.5)') throw new Error(`rgba 换算错误: ${rgba}`);
if (hexToRgba('red', 0.5) !== 'rgba(0,0,0,0)') throw new Error('非法 hex 未回退透明');

console.log('text-layout tests passed: defaults, clamp, color fallback, hexToRgba');
