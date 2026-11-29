import { api } from '../api.js';
import { showDialog, notify, confirmDialog, setState, bus } from '../store.js';

// 账户动作：任务栏托盘与（阶段 1 · T4 的）开始菜单底部账户区共用。
// 从顶栏账户菜单原样迁出：删掉顶栏右侧账户区时，「修改密码」不能再跟着消失（docs §7 R2）。

export async function changePasswordFlow() {
  const values = await showDialog({
    kind: 'form',
    title: '修改密码',
    fields: [
      { key: 'current', label: '原密码', type: 'password', required: true },
      { key: 'next', label: '新密码（≥8 位，含字母数字）', type: 'password', required: true },
    ],
    okText: '修改',
  });
  if (!values) return;
  try {
    await api.changePassword(values);
    notify({ type: 'success', title: '密码已修改' });
  } catch (e) {
    notify({ type: 'error', title: '修改失败', body: e.message });
  }
}

// 退出登录与锁定共用一段收尾：注销会话、清空窗口、回到登录页
async function signOut() {
  // 先同步广播「正在登出」，让所有后台轮询（传输窗的 /api/jobs、桌面壳的 /api/disk）
  // 在注销请求发出**之前**就停表。
  //
  // 顺序是这条 bug 的全部要点：api.logout() 一回来，服务端会话就没了，但窗口要等
  // setState 之后才卸载。这中间哪怕只隔几毫秒，一个醒来的定时器就会带着已失效的 Cookie
  // 再请求一次（服务器回 401，浏览器把 401 记成一条控制台错误）——
  // core 套件「控制台无 JS 错误」偶发失败就是这么来的。不能靠「忽略 401 日志」把它遮过去。
  bus.emit('auth:logout');
  await api.logout().catch(() => {});
  setState({ user: null, windows: [], focusId: null });
}

export async function logoutFlow() {
  if (!(await confirmDialog({ title: '退出登录', message: '确定要退出当前会话吗？' }))) return;
  await signOut();
}

// 开始菜单电源位：「锁定」= 回到登录页（docs §1.3 底部账户区）
export async function lockFlow() {
  if (!(await confirmDialog({
    title: '锁定',
    message: '锁定后回到登录页，需要重新输入密码。',
    okText: '锁定',
  }))) return;
  await signOut();
}
