/**
 * The chat panel and the desktop overlay are one signal: a desktop session is in progress.
 * The Computer Use setting, offered tools, and an ordinary streaming answer are not a session.
 */
export function computerSessionVisible(s: { enabled: boolean; conversationId: string | null; running: boolean }): boolean {
  return !!s.enabled && !!s.conversationId && s.running;
}
