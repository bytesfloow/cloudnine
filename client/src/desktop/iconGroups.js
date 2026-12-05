/* ============================================================================
   桌面图标分组 · 应用 → 文件夹 → 文件（纯函数，无 React / 无 DOM）
   ----------------------------------------------------------------------------
   桌面不再是「所有条目一个接一个排」，而是先按类别分段，再在每段里从左到右
   填满一行、满行换行：

     ① 应用   虚拟应用图标（插件 / 快捷方式）+ 回收站
     ② 文件夹 目录 + 主目录（它打开的就是文件根这一层，本质是文件夹入口）
     ③ 文件   其余普通文件

   分类判据只有「条目类型」和「系统项自带的标记」，**不写死任何名字**：
     · 文件系统条目：type === 'dir' → 文件夹；其余 → 文件
     · 虚拟应用（apps 参数）：→ 应用
     · 系统项：trash === true → 应用（回收站有删除 / 清空等独立语义）；
               trash 为假 → 文件夹（目前只有主目录）
   新增系统项时只要给它一个 trash 标记，不需要回来改这里。

   顺序：类内顺序 = 调用方传入的既有顺序（桌面排序规则已经排好）；
   系统项固定排在本类最前（回收站在应用行首、主目录在文件夹行首）。

   空类：直接不出现在返回数组里 —— 渲染层因此不会留下空行或空档。
   换行：本模块只负责「分段 + 标记段首」，真正的换行交给 CSS 网格
   （段首项 grid-column: 1）。这样每类都沿用同一套 88px 行距 / 108px 列距，
   类内换行时后续类自然整体下推，不需要另算行号。

   导出三个函数：
     groupDesktopIcons(sysItems, apps, files)  分段
     flattenDesktopGroups(groups)              摊平成渲染序列（带段首标记）
     countRows(n, columns)                     某类在给定列数下占几行（自测/自检用）
   ========================================================================== */

export const DESKTOP_GROUP_ORDER = ['apps', 'dirs', 'files'];

/** 把条目包成 { kind, item }：渲染层按 kind 选图标与交互，分类只看 kind */
const tagged = (kind) => (item) => ({ kind, item });

/**
 * @param {Array<{key:string,label:string,trash:boolean}>} sysItems 系统项（主目录 / 回收站）
 * @param {Array<object>} apps 虚拟应用（插件 / 快捷方式）
 * @param {Array<{name:string,type:string}>} files 已按桌面排序规则排好的文件系统条目
 * @returns {Array<{key:string, entries:Array<{kind:string,item:object}>}>} 只含非空类
 */
export function groupDesktopIcons(sysItems = [], apps = [], files = []) {
  const sys = (list, trash) => list.filter((s) => !!s.trash === trash).map(tagged('sys'));
  const groups = [
    { key: 'apps', entries: [...sys(sysItems, true), ...apps.map(tagged('app'))] },
    { key: 'dirs', entries: [...sys(sysItems, false), ...files.filter((f) => f.type === 'dir').map(tagged('file'))] },
    { key: 'files', entries: files.filter((f) => f.type !== 'dir').map(tagged('file')) },
  ];
  return groups.filter((g) => g.entries.length > 0);
}

/**
 * 摊平成渲染顺序：每类的第一项带 groupStart，非首类的第一项再带 breakBefore
 * （渲染层据此给该格 grid-column: 1，强制从新一行最左列开始）。
 */
export function flattenDesktopGroups(groups = []) {
  const out = [];
  groups.forEach((g, gi) => {
    g.entries.forEach((entry, i) => {
      out.push({
        entry,
        group: g.key,
        groupStart: i === 0,
        breakBefore: gi > 0 && i === 0,
      });
    });
  });
  return out;
}

/** 某类在给定列数下占几行（0 项 / 非法列数 = 0 行） */
export function countRows(count, columns) {
  return count > 0 && columns > 0 ? Math.ceil(count / columns) : 0;
}
