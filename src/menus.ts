/** 菜单数据：只描述结构，动作统一走 runCommand。 */

export type MenuCheck = 'themeDark' | 'themeLight' | 'themeSystem' | 'snap';

export interface MenuItem {
  label: string;
  command: string;
  /** 显示的快捷键提示，实际按键在 App 的全局快捷键里处理 */
  accel?: string;
  check?: MenuCheck;
  disabled?: boolean;
}

export type MenuEntry = MenuItem | { separator: true } | { head: string };

export interface Menu {
  label: string;
  entries: MenuEntry[];
}

export const MENUS: Menu[] = [
  {
    label: '文件',
    entries: [
      { label: '新建工程…', command: 'file.new', accel: 'Ctrl+N' },
      { label: '打开工程…', command: 'file.open', accel: 'Ctrl+O' },
      { label: '欢迎屏…', command: 'file.welcome' },
      { label: '版本历史…', command: 'file.version' },
      { separator: true },
      { label: '保存工程', command: 'file.save', accel: 'Ctrl+S' },
      { label: '另存为…', command: 'file.saveAs', accel: 'Ctrl+Shift+S' },
      { label: '项目设置…', command: 'file.settings' },
      { separator: true },
      { label: '导入媒体…', command: 'file.import', accel: 'Ctrl+I' },
      { label: '导入字幕（SRT）…', command: 'file.importSrt' },
      { label: '导出字幕（SRT）…', command: 'file.exportSrt' },
      { label: '重新链接缺失素材…', command: 'file.relink' },
      { label: '导出视频 / 音频…', command: 'file.export', accel: 'Ctrl+E' },
      { label: '导出当前帧…', command: 'file.exportFrame' },
      { separator: true },
      { label: '退出', command: 'file.exit' },
    ],
  },
  {
    label: '编辑',
    entries: [
      { label: '撤销', command: 'edit.undo', accel: 'Ctrl+Z' },
      { label: '重做', command: 'edit.redo', accel: 'Ctrl+Y' },
      { separator: true },
      { label: '在播放头分割', command: 'edit.split', accel: 'Ctrl+K' },
      { label: '复制片段', command: 'edit.copy', accel: 'Ctrl+C' },
      { label: '粘贴到播放头', command: 'edit.paste', accel: 'Ctrl+V' },
      { label: '再制片段', command: 'edit.duplicate', accel: 'Ctrl+D' },
      { label: '删除片段', command: 'edit.delete', accel: 'Delete' },
      { label: '波纹删除', command: 'edit.ripple', accel: 'Shift+Delete' },
      { label: '在播放头添加标记', command: 'edit.marker', accel: 'M' },
      { separator: true },
      { label: '替换素材…', command: 'clip.replace' },
      { label: '批量替换素材…', command: 'clip.replaceBatch' },
      { label: '定格当前帧', command: 'clip.freeze' },
      { label: '插入静帧（撑开原片）', command: 'clip.insertStill' },
      { separator: true },
      { label: '上移一层', command: 'layer.up' },
      { label: '下移一层', command: 'layer.down' },
      { label: '置顶', command: 'layer.top' },
      { label: '置底', command: 'layer.bottom' },
      { label: '片段属性…', command: 'edit.properties' },
    ],
  },
  {
    label: '轨道',
    entries: [
      { label: '新增视频轨', command: 'track.add.video' },
      { label: '新增叠加轨', command: 'track.add.overlay' },
      { label: '新增字幕轨', command: 'track.add.subtitle' },
      { label: '新增音频轨', command: 'track.add.audio' },
      { separator: true },
      { label: '插入字幕片段', command: 'track.insertText' },
      { label: '新建调整图层', command: 'track.addAdjustment' },
      { label: '插入片头占位段', command: 'track.addBookendLead' },
      { label: '插入片尾占位段', command: 'track.addBookendTail' },
      { label: '删除当前轨道', command: 'track.remove' },
    ],
  },
  {
    label: '视图',
    entries: [
      { label: '放大时间线', command: 'view.zoomIn', accel: 'Ctrl+=' },
      { label: '缩小时间线', command: 'view.zoomOut', accel: 'Ctrl+-' },
      { label: '自适配全部内容', command: 'view.zoomFit' },
      { separator: true },
      { label: '混音台…', command: 'view.mixer' },
      { separator: true },
      { head: '主题' },
      { label: '暗色', command: 'view.theme.dark', check: 'themeDark' },
      { label: '亮色', command: 'view.theme.light', check: 'themeLight' },
      { label: '跟随系统', command: 'view.theme.system', check: 'themeSystem' },
      { separator: true },
      { label: '片段吸附', command: 'view.snap', check: 'snap' },
    ],
  },
  {
    label: '帮助',
    entries: [
      { label: '快捷键…', command: 'help.shortcuts' },
      { label: '设置…', command: 'app.settings' },
      { separator: true },
      { label: '关于 OkVideo', command: 'help.about' },
    ],
  },
];
