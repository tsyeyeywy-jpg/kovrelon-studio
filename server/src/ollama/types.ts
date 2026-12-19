// Types for the native Ollama REST API (https://github.com/ollama/ollama/blob/main/docs/api.md).
// Only fields that Kovrelon uses are typed; unknown fields are preserved as-is.

export type Capability = 'completion' | 'vision' | 'tools' | 'thinking' | 'embedding' | 'insert' | 'audio';
export const KNOWN_CAPABILITIES: Capability[] = ['completion', 'vision', 'tools', 'thinking', 'embedding', 'insert', 'audio'];

export interface ModelDetails {
  parent_model?: string;
  format?: string;
  family?: string;
  families?: string[] | null;
  parameter_size?: string;
  quantization_level?: string;
}

export interface TagModel {
  name: string;
  model: string;
  modified_at: string;
  size: number;
  digest: string;
  details?: ModelDetails;
}

export interface PsModel {
  name: string;
  model: string;
  size: number;
  digest: string;
  details?: ModelDetails;
  expires_at?: string;
  size_vram?: number;
  context_length?: number;
}

export interface ShowResponse {
  modelfile?: string;
  parameters?: string;
  template?: string;
  details?: ModelDetails;
  model_info?: Record<string, unknown>;
  projector_info?: Record<string, unknown>;
  capabilities?: string[];
  modified_at?: string;
  /** Newer Ollama: supported think values and the default, e.g. {values:['low','medium','high'], default:'medium'}. */
  thinking?: { values?: (boolean | string)[]; default?: boolean | string | null };
}

export interface ToolCall {
  function: { name: string; arguments: Record<string, unknown> };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  thinking?: string;
  images?: string[]; // base64, no data: prefix
  tool_calls?: ToolCall[];
  tool_name?: string;
}

export interface ToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export type ThinkSetting = boolean | string;

export interface ModelOptions {
  temperature?: number;
  top_p?: number;
  top_k?: number;
  num_ctx?: number;
  num_predict?: number;
  repeat_penalty?: number;
  seed?: number;
  stop?: string[];
  /** Layers placed on the GPU (set by the Context Engine only when the model does not fit VRAM). */
  num_gpu?: number;
  num_batch?: number;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  think?: ThinkSetting;
  tools?: ToolDefinition[];
  options?: ModelOptions;
  keep_alive?: string | number;
  format?: 'json' | Record<string, unknown>;
}

export interface GenerationMetrics {
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
  /** Newer Ollama: prompt tokens served from the cache (not re-evaluated). */
  prompt_eval_cached_count?: number;
}

export interface ChatChunk extends GenerationMetrics {
  model: string;
  created_at: string;
  message?: { role: string; content: string; thinking?: string; tool_calls?: ToolCall[] };
  done: boolean;
  done_reason?: string;
  error?: string;
}

export interface PullProgress {
  status: string;
  digest?: string;
  total?: number;
  completed?: number;
  error?: string;
}
