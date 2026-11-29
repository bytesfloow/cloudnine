import { extname, fileCat } from '../../store.js';

/* ============================================================
   文件资源管理器 · 展示格式化（阶段 B）
   - fmSize：严格按可交互原型 index.html 的 fmt()：
     < 1024 → "N 字节"；否则 KB/MB/GB/TB，<10 保留两位、<100 保留一位、≥100 取整。
   - fmTypeName：类型列中文名，覆盖 EXT_MAP 全部分类 + skill/plug，未知 → "文件"。
   ============================================================ */

export function fmSize(n) {
  if (n == null) return '—';
  if (n < 1024) return `${Math.round(n)} 字节`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  const s = v >= 100 ? Math.floor(v) : v >= 10 ? Math.floor(v * 10) / 10 : Math.floor(v * 100) / 100;
  return `${s} ${units[i]}`;
}

const OFFICE_NAMES = {
  docx: 'Word 文档', doc: 'Word 文档',
  xlsx: 'Excel 表格', xls: 'Excel 表格',
  pptx: 'PowerPoint 演示', ppt: 'PowerPoint 演示',
};

const CODE_NAMES = {
  sh: 'Shell 脚本', bash: 'Shell 脚本',
  py: 'Python 脚本',
  json: 'JSON 文件',
  js: 'JavaScript 文件', jsx: 'JavaScript 文件', ts: 'TypeScript 文件', tsx: 'TypeScript 文件',
  go: 'Go 文件', rs: 'Rust 文件', java: 'Java 文件', c: 'C 文件', cpp: 'C++ 文件', h: '头文件', hpp: '头文件',
  php: 'PHP 文件', rb: 'Ruby 文件', sql: 'SQL 文件',
  html: 'HTML 文件', htm: 'HTML 文件', css: '样式表', xml: 'XML 文件', yaml: 'YAML 文件', yml: 'YAML 文件',
  vue: 'Vue 组件', toml: '配置文件', ini: '配置文件', conf: '配置文件', env: '配置文件',
};

const p2 = (x) => String(x).padStart(2, '0');
export function fmDate(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

export function fmTypeName(name, type) {
  if (type === 'dir') return '文件夹';
  const ext = extname(name);
  if (ext === 'md') return 'Markdown 文档';
  if (ext === 'skill') return '智能体技能';
  if (ext === 'plug') return '插件';
  const cat = fileCat(name, type);
  switch (cat) {
    case 'text': return '文本文档';
    case 'image': return '图片';
    case 'video': return '视频';
    case 'audio': return '音频';
    case 'pdf': return 'PDF 文档';
    case 'archive': return ext === 'zip' ? 'ZIP 压缩文件' : '压缩文件';
    case 'office': return OFFICE_NAMES[ext] || 'Office 文档';
    case 'code': return CODE_NAMES[ext] || '代码文件';
    case 'plain': return '文件';
    case 'bin': return ext ? `${ext.toUpperCase()} 文件` : '文件';
    default: return '文件';
  }
}
