type Key = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'repeat' | 'isComposing' | 'keyCode'>;

// Menu navigation wins over sending or collapsing. Never confirm an IME composition here.
export function composerAction(e: Key, expanded: boolean, menu: boolean) {
  if (e.isComposing || e.keyCode === 229) return 'native';
  if (e.key === 'Escape') return menu ? 'menu' : expanded ? 'collapse' : 'native';
  if (e.key !== 'Enter') return 'menu';
  const command = e.ctrlKey || e.metaKey;
  if (e.altKey) return 'native';
  if (command && e.shiftKey) return e.repeat || menu ? 'block' : 'toggle';
  if (e.shiftKey) return 'native';
  if (menu) return e.repeat || command ? 'block' : 'menu';
  if (expanded && !command) return 'native';
  return e.repeat ? 'block' : 'send';
}
