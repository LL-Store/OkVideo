#!/usr/bin/env node
/**
 * 下载并放置安装包内置的 ffmpeg / ffprobe。
 *
 * 产物目录：src-tauri/resources/ffmpeg/<platform>/
 *   windows-x64/ffmpeg.exe, ffprobe.exe
 *   macos-arm64/ffmpeg, ffprobe
 *   macos-x64/ffmpeg, ffprobe
 *   linux-x64/ffmpeg, ffprobe
 *   linux-arm64/ffmpeg, ffprobe
 *
 * 默认抓当前平台；构建 macOS 通用包时可显式抓两端：
 *   node scripts/fetch-ffmpeg.mjs --platform=darwin --arch=x64,arm64
 *
 * 已存在且未加 --force 时直接跳过，保证 beforeBuildCommand 可重复执行。
 */

import { execFileSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vendorDir = path.join(projectRoot, 'vendor', 'ffmpeg');
const resourcesRoot = path.join(projectRoot, 'src-tauri', 'resources', 'ffmpeg');
const GPL_URL = 'https://www.gnu.org/licenses/gpl-3.0.txt';

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, ...rest] = arg.replace(/^--/, '').split('=');
    return [key, rest.join('=') || 'true'];
  }),
);

const platform = args.get('platform') ?? process.platform;
const archList = (args.get('arch') ?? os.arch()).split(',').map((item) => item.trim());
const force = args.get('force') === 'true';

/** platform + arch → 下载任务 */
function buildJobs(osName, arch) {
  const normalizedArch = arch === 'x64' || arch === 'x86_64' ? 'x64' : arch === 'arm64' || arch === 'aarch64' ? 'arm64' : null;
  if (!normalizedArch) throw new Error(`不支持的架构：${arch}`);

  if (osName === 'win32') {
    if (normalizedArch !== 'x64') throw new Error('Windows 目前只内置 x64 版本');
    return [
      {
        folder: 'windows-x64',
        archives: [
          {
            url: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
            fallback: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
            match: /\/bin\/ffmpeg\.exe$/i,
            out: 'ffmpeg.exe',
          },
          {
            url: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
            fallback: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
            match: /\/bin\/ffprobe\.exe$/i,
            out: 'ffprobe.exe',
          },
        ],
        note: 'gyan.dev ffmpeg-release-essentials（Windows x64，GPL）',
      },
    ];
  }

  if (osName === 'darwin') {
    const vendorArch = normalizedArch === 'arm64' ? 'arm64' : 'amd64';
    return [
      {
        folder: `macos-${normalizedArch}`,
        archives: [
          {
            url: `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${vendorArch}/release/ffmpeg.zip`,
            match: /\/ffmpeg$/i,
            out: 'ffmpeg',
          },
          {
            url: `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${vendorArch}/release/ffprobe.zip`,
            match: /\/ffprobe$/i,
            out: 'ffprobe',
          },
        ],
        note: `Martin Riedl FFmpeg 静态构建（macOS ${normalizedArch}，GPL）`,
      },
    ];
  }

  if (osName === 'linux') {
    const vendorArch = normalizedArch === 'arm64' ? 'arm64' : 'amd64';
    return [
      {
        folder: `linux-${normalizedArch}`,
        archives: [
          {
            url: `https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-${vendorArch}-static.tar.xz`,
            match: new RegExp(`/ffmpeg[-a-z0-9.]*/ffmpeg$`),
            out: 'ffmpeg',
          },
          {
            url: `https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-${vendorArch}-static.tar.xz`,
            match: new RegExp(`/ffmpeg[-a-z0-9.]*/ffprobe$`),
            out: 'ffprobe',
          },
        ],
        note: 'johnvansickle.com 静态构建（Linux，GPL）',
      },
    ];
  }

  throw new Error(`不支持的平台：${osName}`);
}

async function exists(file) {
  try {
    const stat = await fs.stat(file);
    return stat.size > 0;
  } catch {
    return false;
  }
}

async function download(url, target) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  if (await exists(target)) return target;
  console.log(`  下载 ${url}`);
  const partial = `${target}.part`;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'OkVideo ffmpeg fetch script' },
        redirect: 'follow',
      });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
      await fs.rename(partial, target);
      return target;
    } catch (error) {
      await fs.rm(partial, { force: true });
      if (attempt === 3) throw error;
      console.log(`  第 ${attempt} 次失败（${error.message}），5 秒后重试`);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  return target;
}

async function entriesOfZip(zipPath) {
  const buffer = await fs.readFile(zipPath);
  const zip = await JSZip.loadAsync(buffer);
  return Object.values(zip.files).filter((entry) => !entry.dir);
}

async function extractFromZip(zipPath, pattern, target) {
  const entries = (await entriesOfZip(zipPath)).filter((entry) => pattern.test(`/${entry.name}`));
  if (!entries.length) throw new Error(`${path.basename(zipPath)} 中找不到 ${pattern}`);
  const entry = entries[0];
  const data = await entry.async('nodebuffer');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, data);
  if (process.platform !== 'win32') await fs.chmod(target, 0o755);
}

async function extractFromTarXz(tarPath, pattern, target) {
  const entryName = await findTarEntry(tarPath, pattern);
  const data = execFileSync('tar', ['-xJf', tarPath, '-O', entryName], {
    maxBuffer: 1024 * 1024 * 1024,
  });
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, data);
  if (process.platform !== 'win32') await fs.chmod(target, 0o755);
}

function findTarEntry(tarPath, pattern) {
  const listing = execFileSync('tar', ['-tJf', tarPath], { maxBuffer: 64 * 1024 * 1024 })
    .toString('utf8')
    .split('\n');
  const hit = listing.find((name) => pattern.test(`/${name.trim()}`));
  if (!hit) throw new Error(`${path.basename(tarPath)} 中找不到 ${pattern}`);
  return hit.trim();
}

async function ensureGpl() {
  const target = path.join(resourcesRoot, 'COPYING.GPLv3.txt');
  const bundled = path.join(projectRoot, 'THIRD_PARTY_NOTICES', 'COPYING.GPLv3.txt');
  if (await exists(bundled)) {
    await fs.copyFile(bundled, target);
    return;
  }
  try {
    await download(GPL_URL, target);
  } catch (error) {
    console.log(`  许可证文本下载失败（${error.message}），跳过；不影响构建`);
  }
}

async function main() {
  console.log(`OkVideo ffmpeg 内置包：平台 ${platform}，架构 ${archList.join(', ')}`);
  await fs.mkdir(vendorDir, { recursive: true });
  await fs.mkdir(resourcesRoot, { recursive: true });

  const jobs = archList.flatMap((arch) => buildJobs(platform, arch));
  let installed = 0;

  for (const job of jobs) {
    const outDir = path.join(resourcesRoot, job.folder);
    const names = job.archives.map((archive) => archive.out);
    const ready = await Promise.all(names.map((name) => exists(path.join(outDir, name))));
    if (ready.every(Boolean) && !force) {
      console.log(`  跳过 ${job.folder}（已存在）`);
      installed += 1;
      continue;
    }

    await fs.mkdir(outDir, { recursive: true });
    const cache = new Map();
    for (const archive of job.archives) {
      let archivePath =
        cache.get(archive.url) ??
        path.join(vendorDir, `${job.folder}-${path.basename(new URL(archive.url).pathname)}`);
      cache.set(archive.url, archivePath);
      try {
        await download(archive.url, archivePath);
      } catch (error) {
        if (!archive.fallback) throw new Error(`下载失败 ${archive.url}：${error.message}`);
        console.log(`  主源失败（${error.message}），改用备用源`);
        const fallbackPath = path.join(
          vendorDir,
          `${job.folder}-${path.basename(new URL(archive.fallback).pathname)}`,
        );
        await download(archive.fallback, fallbackPath);
        cache.set(archive.url, fallbackPath);
        archivePath = fallbackPath;
        archive.url = archive.fallback;
        archive.fallback = undefined;
      }
      const target = path.join(outDir, archive.out);
      if (archive.url.endsWith('.tar.xz')) {
        await extractFromTarXz(archivePath, archive.match, target);
      } else {
        await extractFromZip(archivePath, archive.match, target);
      }
      console.log(`  放置 ${job.folder}/${archive.out}`);
    }

    await fs.writeFile(
      path.join(outDir, 'BUILD_INFO.txt'),
      [
        `source: ${job.note}`,
        `urls: ${[...new Set(job.archives.map((archive) => archive.url))].join(' ')}`,
        `fetched: ${new Date().toISOString()}`,
        'license: GPL（详见同目录 COPYING.GPLv3.txt 与 THIRD_PARTY_NOTICES.md）',
        '',
      ].join('\n'),
      'utf8',
    );
    installed += 1;
  }

  await ensureGpl();
  console.log(`完成：${installed} 个平台目录就绪 → ${resourcesRoot}`);
}

main().catch((error) => {
  console.error(`ffmpeg 内置包获取失败：${error.message}`);
  process.exit(1);
});
