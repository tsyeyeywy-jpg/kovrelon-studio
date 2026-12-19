/**
 * Names the model may emit. They are executed as the real computer_* tools.
 * Writing the name in a sentence is not enough: this only rewrites a structured call.
 */
export function rewriteComputerCall(
  name: string,
  args: Record<string, unknown>,
): { name: string; args: Record<string, unknown> } | null {
  const a = { ...args };
  switch (name) {
    case 'computer_get_windows':
      return { name: 'computer_list_windows', args: a };
    case 'computer_focus':
      return { name: 'computer_focus_window', args: a };
    case 'computer_double_click':
    case 'computer_mouse_double_click':
      return { name: 'computer_click', args: { ...a, button: 'left', double: true } };
    case 'computer_right_click':
    case 'computer_mouse_right_click':
      return { name: 'computer_click', args: { ...a, button: 'right', double: false } };
    case 'computer_mouse_click':
      return { name: 'computer_click', args: a };
    case 'computer_move':
    case 'computer_mouse_move':
      return { name: 'computer_move_mouse', args: a };
    case 'computer_mouse_drag':
      return { name: 'computer_drag', args: a };
    case 'computer_keypress':
    case 'computer_hotkey': {
      const keys = a.keys ?? a.key ?? a.hotkey ?? a.combo;
      delete a.key;
      delete a.hotkey;
      delete a.combo;
      return { name: 'computer_key', args: { ...a, keys } };
    }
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
  'computer_get_windows',
  'computer_focus',
  'computer_move',
  'computer_right_click',
  'computer_double_click',
];
