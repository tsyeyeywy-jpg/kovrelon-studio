import type { CuCompatibility } from './prompt.js';

export interface CuFit {
  vision: boolean;
  toolCalling: boolean;
  structuredOutput: boolean;
  reasoning: boolean;
  /** verified only after a real tool-call probe passed. Declared capabilities are not enough. */
  compatibility: CuCompatibility;
  detail: string;
}

export function assessComputerUse(capabilities: string[], probeTools?: 'pass' | 'fail' | 'skipped' | null): CuFit {
  const vision = capabilities.includes('vision');
  const toolCalling = capabilities.includes('tools');
  const reasoning = capabilities.includes('thinking');
  const completion = capabilities.includes('completion') || capabilities.length === 0 || !capabilities.includes('embedding') || capabilities.includes('tools') || capabilities.includes('vision');
  const embeddingOnly = capabilities.includes('embedding') && !capabilities.includes('completion') && !toolCalling;
  if (embeddingOnly) {
    return { vision, toolCalling, structuredOutput: false, reasoning, compatibility: 'unsuitable', detail: 'Embedding-модель не ведёт диалог и не вызывает инструменты.' };
  }
  if (probeTools === 'pass' && toolCalling) {
    return { vision, toolCalling, structuredOutput: true, reasoning, compatibility: 'verified', detail: 'Проба подтвердила вызов инструмента.' };
  }
  if (toolCalling) {
    return { vision, toolCalling, structuredOutput: true, reasoning, compatibility: 'declared', detail: 'Ollama сообщает tool calling. Полная совместимость с Computer Use не подтверждена пробой.' };
  }
  if (completion || capabilities.includes('completion') || !embeddingOnly) {
    return { vision, toolCalling: false, structuredOutput: false, reasoning, compatibility: 'text', detail: 'Нативного tool calling нет. Computer Use доступен только текстовым вызовом и не считается полностью совместимым.' };
  }
  return { vision, toolCalling, structuredOutput: false, reasoning, compatibility: 'unsuitable', detail: 'Модель не подходит для Computer Use.' };
}

export function suggestComputerModels(models: { name: string; capabilities: string[] }[], current: string): string[] {
  return models
    .filter((m) => m.name !== current && m.capabilities.includes('tools'))
    .sort((a, b) => Number(b.capabilities.includes('vision')) - Number(a.capabilities.includes('vision')))
    .slice(0, 3)
    .map((m) => (m.capabilities.includes('vision') ? m.name : `${m.name} (tools, без vision)`));
}
