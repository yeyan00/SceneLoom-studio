import React from 'react';

const groups = [
  ['点云工具', [
    ['V', '浏览'], ['I', '点属性'], ['R', '矩形'], ['L', '多边形'],
    ['B', '分类画刷'], ['C', '剖面（三点绘制）'], ['Shift+C', '局部截取（三点绘制）'], ['F', '适应视图'],
  ]],
  ['绘制与导航', [
    ['Space', '按住临时导航，松开返回当前工具'],
    ['Enter', '完成多边形或当前测量'], ['Backspace', '撤回多边形或测量的上一点'],
    ['Esc', '取消当前绘制或选区，退出范围绘制工具'],
    ['Shift', '绘制选区时临时并集'], ['Alt', '绘制选区时临时减选'], ['Shift+Alt', '绘制选区时临时交集'],
    ['+ / ]', '增大画刷半径（鼠标位于视图内）'], ['− / [', '减小画刷半径（鼠标位于视图内）'],
  ]],
  ['工程与历史', [
    ['F8','专注模式'],['Ctrl+Enter','在绘图区域应用选区'],
    ['Ctrl+S', '保存工程'], ['Ctrl+Z', '撤销'], ['Ctrl+Y / Ctrl+Shift+Z', '重做'], ['Ctrl+J', '显示或隐藏日志'],
  ]],
];

export function ShortcutHelp({t}) {
  return <div className="shortcut-help">
    <p>{t('工具快捷键用于当前点云视图；输入框、菜单或对话框打开时不切换工具。')}</p>
    {groups.map(([title, rows]) => <section key={title}>
      <h3>{t(title)}</h3>
      <dl>{rows.map(([keys, label]) => <React.Fragment key={keys}>
        <dt><kbd>{keys}</kbd></dt><dd>{t(label)}</dd>
      </React.Fragment>)}</dl>
    </section>)}
  </div>;
}
