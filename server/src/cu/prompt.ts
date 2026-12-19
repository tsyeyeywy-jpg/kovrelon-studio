/**
 * System text for one Computer Use turn. It replaces the normal chat prompt,
 * which tells the model it cannot touch the computer.
 */
export type CuCompatibility = 'verified' | 'declared' | 'text' | 'unsuitable';

export function computerSystemPrompt(o: {
  nativeTools: boolean;
  vision: boolean;
  helperOk: boolean;
  helperReason?: string;
  compatibility: CuCompatibility;
}): string {
  const lines = [
    'You are Kovrelon Studio, an AI assistant equipped with external Windows Computer Use tools.',
    'You do not control the operating system directly. Instead, you can request actions through the registered Computer Use tools.',
    'When a user authorizes a desktop automation task, use the available tools to observe the screen, move the cursor, click, type, navigate applications, and verify results.',
    'Do not claim that desktop interaction is unavailable when the required tools are connected and operational.',
    'Only report capabilities that are actually available. Respect user permissions, confirmation requirements, and model safety restrictions.',
    'Execute permitted tasks through tool calls rather than describing hypothetical actions.',
  ];
  if (!o.helperOk) {
    lines.push(`The Windows helper is not operational${o.helperReason ? ` (${o.helperReason})` : ''}. Do not invent screenshots or clicks.`);
    return lines.join('\n');
  }
  lines.push('The Windows helper is operational. Connected tools include computer_status, computer_screenshot, computer_launch, computer_open_window, computer_click, computer_mouse_move, computer_type, and computer_key.');
  lines.push(o.vision ? 'This model can receive screenshot images.' : 'This model cannot see images. The runtime still captures the screen and returns an element list. Do not say that screenshots are impossible.');
  lines.push(o.nativeTools
    ? 'Request each action with a native tool call. If that call is not emitted, a single <tool_call>{"name":"computer_status","arguments":{}}</tool_call> is also executed. One call, then wait for the result.'
    : 'This model has no native tool calling. Emit exactly one <tool_call>{"name":"computer_status","arguments":{}}</tool_call> and no plan around it.');
  lines.push(
    o.compatibility === 'verified'
      ? 'A Kovrelon probe confirmed that this model emits tool calls.'
      : 'Do not describe this model as fully verified for Computer Use. Ollama capabilities are declared until a probe passes.',
  );
  lines.push('Naming a tool in a sentence does not run it. Do not repeat a plan.');
  return lines.join('\n');
}

/** The model is denying a capability that is actually connected. A failed click is not this. */
export function claimsDesktopUnavailable(text: string): boolean {
  return /(?:cannot|can't|can not|unable to)\s+(?:take (?:a )?screenshot|capture (?:the )?screen|control (?:the )?(?:mouse|computer|desktop)|interact with (?:windows|your computer|the desktop))|(?:do not|don't)\s+have\s+(?:access to (?:your|the) computer|the ability to (?:control|click|screenshot))|не могу\s+(?:делать скриншот\p{L}*|управлять (?:мыш\p{L}*|компьютер\p{L}*|windows)|взаимодействовать с windows)|у меня нет (?:доступа|инструментов) (?:к |для )?(?:компьютер|экран|мыш)/iu.test(text);
}

export const REFUSAL_CORRECTION =
  'The Computer Use tools are connected and the Windows helper is running. Do not say screenshots, mouse control, or launching apps are unavailable. Call computer_status now. One tool call, no plan.';
