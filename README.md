# OkVideo

一款轻量的多轨道视频剪辑桌面软件。基于 Tauri 2 + React 18 + TypeScript 构建。

支持 Windows / macOS / Linux。

## 开发

```bash
npm install          # 安装前端依赖
npm run dev          # webpack dev server（http://localhost:1421）
npm run app:dev      # 启动桌面应用（需要 Rust 工具链）
npm run typecheck    # tsc --noEmit
npm run build        # 前端生产构建
npm run app:build    # 打包桌面安装包
```

前置条件：Node 18+、Rust（stable）、以及打包所需的平台工具链（Windows 需 MSVC Build Tools 与 WebView2）。

## 目录结构

```
src/
  components/       # 界面组件（菜单、预览、素材库、时间线、对话框…）
  export/           # ffmpeg 命令构建与导出流程
  io/               # 原生能力封装、.okvideo 读写
  media/            # 素材导入、缩略图、字幕渲染
  store/            # zustand 状态、历史栈、主题
  timeline/         # 时间线纯函数算法
  styles/           # 设计令牌与全局样式
src-tauri/          # Rust 后端：文件对话框、ffmpeg 进程、工程打开事件
```

## 版权

MIT License

Copyright (c) [zxl20070701](https://zxl20070701.github.io/notebook/home.html) 走一步，再走一步
