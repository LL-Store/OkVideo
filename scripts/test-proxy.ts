/**
 * 代理剪辑纯函数自测：路径派生、低清参数、原片回链映射。
 * `npm run test:proxy`（纯函数，不加载原生依赖）。
 */

import assert from 'node:assert/strict';
import {
  PROXY_PRESETS,
  buildProxyArgs,
  buildProxyMap,
  proxyFileName,
  proxyPathFor,
  resolveProxySource,
  findProxyForSource,
  buildProxyResolves,
  planProxyJobs,
} from '../src/export/proxy.ts';

// 文件名稳定且带 hash 去重
const a = '/media/holiday/clip-a.mp4';
const b = '/media/holiday/clip-b.mp4';
assert.equal(proxyFileName(a), proxyFileName(a));
assert.match(proxyFileName(a), /^clip-a_p[0-9a-f]{6}_proxy\.mp4$/);
assert.notEqual(proxyFileName(a), proxyFileName(b));

// 路径拼接：补分隔符，Windows / POSIX 一致处理
assert.equal(proxyPathFor(a, '/tmp/proxy'), `/tmp/proxy/${proxyFileName(a)}`);
assert.equal(proxyPathFor(a, '/tmp/proxy/'), `/tmp/proxy/${proxyFileName(a)}`);
assert.ok(proxyPathFor(a, 'C:\\media\\proxy').includes('\\'));

// 视频代理参数：缩放长边、crf、音频
const preset = PROXY_PRESETS[0];
const videoArgs = buildProxyArgs(a, '/tmp/proxy/out.mp4', { hasVideo: true, hasAudio: true }, preset);
assert.ok(videoArgs);
assert.ok(videoArgs.includes('-vf'));
assert.ok(videoArgs.find((arg) => arg.includes(String(preset.longEdge))));
assert.ok(videoArgs.includes('-crf'));
assert.ok(videoArgs.includes(String(preset.crf)));
assert.ok(videoArgs.includes('-c:a'));
assert.ok(videoArgs.includes('aac'));
assert.ok(videoArgs.includes(`-b:a`));
assert.ok(videoArgs.includes(`${preset.audioBitrate}k`));

// 无音频素材：去掉音轨
const silentArgs = buildProxyArgs(a, '/tmp/proxy/out.mp4', { hasVideo: true, hasAudio: false }, preset);
assert.ok(silentArgs?.includes('-an'));

// 纯音频：不生成视频代理
assert.equal(buildProxyArgs(a, '/tmp/proxy/out.mp4', { hasVideo: false, hasAudio: true }, preset), null);

// 回链映射
const proxyMap = buildProxyMap([
  { proxy: proxyPathFor(a, '/tmp/proxy'), source: a },
]);
assert.equal(resolveProxySource(proxyPathFor(a, '/tmp/proxy'), proxyMap), a);
assert.equal(resolveProxySource(b, proxyMap), b);

// 预览反查：原片 → 代理；未命中 / 空路径返回 null
const proxyA = proxyPathFor(a, '/tmp/proxy');
assert.equal(findProxyForSource(a, proxyMap), proxyA);
assert.equal(findProxyForSource(b, proxyMap), null);
assert.equal(findProxyForSource('', proxyMap), null);

// 导出回链兜底：命中代理替换为原片，未命中不进表
const resolves = buildProxyResolves([proxyA, b, ''], proxyMap);
assert.equal(resolves[proxyA], a);
assert.equal(resolves[b], undefined);
assert.deepEqual(Object.keys(resolves), [proxyA]);

assert.equal(PROXY_PRESETS.length, 2);

// 规划层：视频生成任务，音频 / 图片跳过
const jobs = planProxyJobs(
  [
    { path: '/v/clip.mp4', kind: 'video', hasAudio: true },
    { path: '/v/song.mp3', kind: 'audio', hasAudio: true },
    { path: '/v/pic.jpg', kind: 'image', hasAudio: false },
  ],
  '/tmp/proxy',
  preset,
);
assert.equal(jobs.length, 3);
assert.equal(jobs[0].skipped, false);
assert.ok(jobs[0].args);
assert.equal(jobs[0].proxyPath, proxyPathFor('/v/clip.mp4', '/tmp/proxy'));
assert.equal(jobs[1].skipped, true);
assert.equal(jobs[1].reason, '非视频素材');
assert.equal(jobs[1].args, null);
assert.equal(jobs[2].skipped, true);
assert.equal(jobs[2].reason, '非视频素材');

console.log('代理参数自测通过：文件名去重、路径拼接、低清参数、纯音频跳过、原片回链、任务规划');
