// 同名冲突确认（SHELL-26）：粘贴 / 拖放 / 上传共用同一份。
//
// 旧行为：粘贴同目录同名项直接生成「xxx(1)」，上传默认 uniqueName，用户没有任何选择权，
// 也看不到「其实是重名了」。Win11/Finder 的语言是三选一：
//   替换（真正覆盖）/ 保留两者（走服务端 uniqueName）/ 取消（什么都不做）。
// 三条入口（剪贴板粘贴、窗口内拖放、上传队列）都调 resolveConflictPolicy，
// 保证同一处冲突在任何入口都问同一句话、得到同一个结果。
import { api } from './api.js';
import { showDialog } from './store.js';

/** 目标目录里已存在的名字；目录读不到时返回 null（调用方不拦，交服务端默认改名） */
export async function existingNames(dir) {
  try {
    const r = await api.list(dir);
    return new Set((r?.entries || []).map((e) => e.name));
  } catch {
    return null;
  }
}

/**
 * 需要确认吗？
 * @returns {'keep'|'replace'|null}  keep = 保留两者（服务端自动改名，也是无冲突时的默认），
 *                                  replace = 覆盖，null = 用户取消（调用方必须原样放弃操作）
 */
export async function resolveConflictPolicy(destDir, names, { title = '同名项目', verb = '粘贴' } = {}) {
  const existing = await existingNames(destDir);
  // 读不到目标目录：不擅自覆盖，也不因一次列目录失败拦住操作 → 走默认的「保留两者」
  if (!existing) return 'keep';
  const conflicts = [...new Set((names || []).filter((n) => n && existing.has(n)))];
  if (!conflicts.length) return 'keep';

  const preview = conflicts.slice(0, 3).join('、') + (conflicts.length > 3 ? ` 等 ${conflicts.length} 项` : '');
  const where = destDir ? `/${destDir}` : '目标文件夹';
  const choice = await showDialog({
    kind: 'conflict',
    title,
    message: `${where} 中已有同名项目：${preview}。`
      + `选择「替换」会用新内容覆盖原项目（不可撤销），「保留两者」会另存一份副本。`,
    conflictNames: conflicts,
    verb,
  });
  // 对话框结果：'replace' | 'keep' | null（取消 / Esc / 点遮罩）
  return choice === 'replace' ? 'replace' : choice === 'keep' ? 'keep' : null;
}
