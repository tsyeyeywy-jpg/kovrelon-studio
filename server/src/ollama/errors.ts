export type OllamaErrorKind =
  | 'unreachable' // connection refused: server not running
  | 'dns' // hostname does not resolve: wrong address
  | 'timeout'
  | 'model_not_found'
  | 'endpoint_missing' // old Ollama version without this endpoint
  | 'unsupported' // model lacks a capability
  | 'out_of_memory'
  | 'runner_crash' // llama-server process died (CUDA / 0xc0000409), not an HTTP validation error
  | 'context_overflow' // the prompt is longer than the context the loaded model really has
  | 'request_too_large' // Kovrelon: the current request alone does not fit any stable context
  | 'stream_interrupted'
  | 'aborted'
  | 'http'
  | 'bad_response';

export class OllamaError extends Error {
  constructor(
    public kind: OllamaErrorKind,
    message: string,
    public status?: number,
    public hint?: string,
  ) {
    super(message);
    this.name = 'OllamaError';
  }
  toJSON() {
    return { kind: this.kind, message: this.message, status: this.status, hint: this.hint };
  }
}

export const HINTS_RU: Record<OllamaErrorKind, string> = {
  unreachable: 'Сервер Ollama не отвечает. Запустите Ollama (значок в трее или `ollama serve`) и проверьте адрес в настройках.',
  dns: 'Адрес Ollama не найден. Проверьте URL в настройках (по умолчанию http://127.0.0.1:11434).',
  timeout: 'Ollama не ответила вовремя. Возможно, модель загружается в память — попробуйте ещё раз.',
  model_not_found: 'Модель не установлена. Скачайте её в разделе «Модели».',
  endpoint_missing: 'Эта версия Ollama не поддерживает нужный эндпоинт. Обновите Ollama.',
  unsupported: 'Выбранная модель не поддерживает эту возможность.',
  out_of_memory: 'Недостаточно памяти (RAM/VRAM). Уменьшите контекст, выгрузите другие модели или выберите модель меньше.',
  runner_crash: 'Процесс модели Ollama (llama-server) аварийно завершился. Частичный ответ сохранён. Kovrelon не перезапускает его бесконечно: один повтор возможен только с меньшим контекстом. Это сбой раннера или CUDA, не ошибка чата.',
  context_overflow: 'Запрос длиннее контекста, который модель реально получила после загрузки. Kovrelon пересчитал бюджет по фактическому контексту и повторил один раз; если ошибка осталась — уменьшите вложения или выберите больший контекст в инспекторе контекста.',
  request_too_large: 'Само сообщение (вместе с обязательными инструкциями) не помещается ни в один стабильный размер контекста на этом компьютере. Разбейте запрос на части, приложите меньше текста или выберите модель меньше — Kovrelon не обрезает ваш запрос молча.',
  stream_interrupted: 'Поток ответа прервался. Частичный ответ сохранён; можно перегенерировать.',
  aborted: 'Генерация остановлена.',
  http: 'Ollama вернула ошибку.',
  bad_response: 'Ollama вернула неожиданный ответ.',
};

/** Map low-level fetch failures (undici) to a diagnosable error. */
export function classifyFetchError(e: unknown, url: string): OllamaError {
  if (e instanceof OllamaError) return e;
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  if (err?.name === 'AbortError') return new OllamaError('aborted', 'Request aborted');
  if (err?.name === 'TimeoutError') return new OllamaError('timeout', `Timed out contacting ${url}`, undefined, HINTS_RU.timeout);
  const code = err?.cause?.code;
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH')
    return new OllamaError('unreachable', `Cannot connect to Ollama at ${url} (${code})`, undefined, HINTS_RU.unreachable);
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return new OllamaError('dns', `Host not found: ${url}`, undefined, HINTS_RU.dns);
  if (code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_CONNECT_TIMEOUT')
    return new OllamaError('timeout', `Timed out contacting ${url}`, undefined, HINTS_RU.timeout);
  return new OllamaError('unreachable', `${err?.message ?? 'fetch failed'}${err?.cause?.message ? `: ${err.cause.message}` : ''}`, undefined, HINTS_RU.unreachable);
}

/** Map an HTTP error body from Ollama to an error kind. */
export function classifyHttpError(status: number, body: string): OllamaError {
  let msg = body;
  try {
    const j = JSON.parse(body);
    if (typeof j?.error === 'string') msg = j.error;
  } catch {
    /* plain text */
  }
  const lower = msg.toLowerCase();
  if (status === 404 && lower.includes('404 page not found'))
    return new OllamaError('endpoint_missing', msg, status, HINTS_RU.endpoint_missing);
  if (lower.includes('not found') && (lower.includes('model') || status === 404))
    return new OllamaError('model_not_found', msg, status, HINTS_RU.model_not_found);
  if (lower.includes('does not support') || lower.includes('not support'))
    return new OllamaError('unsupported', msg, status, HINTS_RU.unsupported);
  if (/prompt is longer than the context|exceeds the (available )?context|context length exceeded|input is too long|too many tokens/i.test(msg))
    return new OllamaError('context_overflow', msg, status, HINTS_RU.context_overflow);
  if (/out[- ]of[- ]memory|(?:failed|unable) to allocate (?:CUDA_Host )?buffer/i.test(msg) || lower.includes('requires more system memory') || lower.includes('cudamalloc'))
    return new OllamaError('out_of_memory', msg, status, HINTS_RU.out_of_memory);
  if (/llama-server process has terminated|0xc0000409|shared object initialization failed|cuda error/i.test(msg))
    return new OllamaError('runner_crash', msg, status, HINTS_RU.runner_crash);
  return new OllamaError('http', msg || `HTTP ${status}`, status, HINTS_RU.http);
}
