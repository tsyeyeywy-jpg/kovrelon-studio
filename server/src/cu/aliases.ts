/**
 * Names the model may emit. They are executed as the real computer_* tools.
 * Writing the name in a sentence is not enough: this only rewrites a structured call.
 */
export function rewriteComputerCall(name: string, args: Record<string, unknown>): { name: string; args: Record<string, unknown> } | null {
  const a = { ...args };
  switch (name) {
    case 'computer_mouse_click':
      return { name: 'computer_click', args: { ...a, button: a.button === 'right' ? 'right' : 'left', double: false } };
    case 'computer_mouse_double_click':
      return { name: 'computer_click', args: { ...a, button: 'left', double: true } };
    case 'computer_mouse_right_click':
      return { name: 'computer_click', args: { ...a, button: 'right', double: false } };
    case 'computer_mouse_drag':
      return { name: 'computer_drag', args: a };
    case 'computer_mouse_move':
      return { name: 'computer_mouse_move', args: a };
    case 'computer_keypress':
    case 'computer_hotkey': {
      const keys = a.keys ?? a.key ?? a.hotkey ?? a.combo;
      return { name: 'computer_key', args: { ...a, keys } };
    }
    case 'computer_focus_window':
      return { name: 'computer_open_window', args: { title: typeof a.title === 'string' ? a.title : typeof a.app === 'string' ? a.app : undefined, window: a.window ?? a.index } };
    case 'computer_find_element':
      return { name: 'computer_find_element', args: a };
    default:
      return null;
  }
}

export const COMPUTER_ALIAS_NAMES = [
  'computer_mouse_move',
  'computer_mouse_click',
  'computer_mouse_double_click',
  'computer_mouse_right_click',
  'computer_mouse_drag',
  'computer_keypress',
  'computer_hotkey',
  'computer_focus_window',
  'computer_find_element',
];
