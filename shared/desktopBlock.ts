import type { DesktopStatus } from '../shared/types';

export function desktopBlock(s: DesktopStatus, otherOnly: boolean, en = false): string {
  const t = (zh: string, english: string) => en ? english : zh;
  if (s.error) return s.error;
  if (s.editor === 'closed') return t('豆包桌面版未运行，请启动豆包。启动时可能显示窗口。','Doubao Desktop is closed. Launching may show a window.');
  const reasons: string[] = [];
  if (s.editor === 'minimized')
    reasons.push(t('豆包已最小化，请还原窗口', 'Restore the minimized Doubao window from the taskbar'));
  else if (s.editor === 'draft')
    reasons.push(t('豆包有草稿，请先处理草稿', 'Finish the draft in Doubao first'));
  else if (s.editor === 'none')
    reasons.push(s.models?.length ? t('请收起豆包的模型菜单', 'Close the Doubao model menu') :
      t('未找到输入框，请展开豆包窗口', 'Open the Doubao window to show its editor'));
  if (otherOnly && s.desktop !== 'other') {
    reasons.push(t('已限制跨桌面运行，请用 Win + Tab 把豆包移到另一桌面，或在成员设置里取消此限制',
      'Other desktop only is enabled. Move Doubao with Win + Tab or change its member settings'));
  } else if (s.editor === 'foreground') {
    reasons.push(t('请切回聊天室，让豆包留在后台', 'Return to the chatroom and leave Doubao in the background'));
  }
  return reasons.join(en ? '. ' : '。');
}
