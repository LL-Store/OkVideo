/** 定格帧（freeze）纯函数回归：本地偏移到源时间的换算与越界裁剪。 */

import type { Clip } from '../src/types.ts';
import { sourceTimeAt } from '../src/timeline/freeze.ts';

function clip(init: { inPoint: number; duration: number; speed: number }): Clip {
  return { inPoint: init.inPoint, duration: init.duration, speed: init.speed } as Clip;
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

// 1. 1x 速度：入点 / 中点 / 出点
const one = clip({ inPoint: 2, duration: 4, speed: 1 });
if (!near(sourceTimeAt(one, 0), 2)) throw new Error('入点帧应对应源入点');
if (!near(sourceTimeAt(one, 2), 4)) throw new Error('中点应对应源中点');
if (!near(sourceTimeAt(one, 4), 6)) throw new Error('出点应对应源出点');

// 2. 越界偏移裁剪到 [inPoint, inPoint + duration*speed]
if (!near(sourceTimeAt(one, -1), 2)) throw new Error('负偏移应裁剪到入点');
if (!near(sourceTimeAt(one, 9), 6)) throw new Error('超出时长应裁剪到出点');

// 3. 0.5 倍速：本地 2s 只对应源 1s
const half = clip({ inPoint: 0, duration: 4, speed: 0.5 });
if (!near(sourceTimeAt(half, 2), 1)) throw new Error('变速片段应按 speed 换算源时间');

console.log('freeze tests passed: source time mapping, clamp, speed');
