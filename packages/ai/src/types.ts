/**
 * Provider-neutral AI contracts (master context D9). Feature code depends only on
 * these types, so the provider can change by configuration without code changes.
 */

/** Organization setting `organization.ai_access_level` (master context rule 15). */
export type AiAccessLevel = 'off' | 'structure_only' | 'full';

/**
 * What a request contains. `structure`: names, stages and labels only.
 * `full`: amounts, document contents, messages or any other customer data.
 */
export type AiDataClass = 'structure' | 'full';

export type ChatRole = 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  text: string;
}

export interface GenerateRequest {
  /** The organization's access level, read from the database for this request. */
  accessLevel: AiAccessLevel;
  dataClass: AiDataClass;
  system?: string;
  messages: ChatMessage[];
  /** Capped by `AI_MAX_OUTPUT_TOKENS`. */
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface AiUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface GenerateResult {
  text: string;
  stopReason: string;
  usage: AiUsage;
}

export interface EmbedRequest {
  accessLevel: AiAccessLevel;
  dataClass: AiDataClass;
  texts: string[];
  signal?: AbortSignal;
}

export interface EmbedResult {
  /** One vector of `dimensions` numbers per input text, in input order. */
  vectors: number[][];
  usage: AiUsage;
}

export interface AiProvider {
  readonly name: 'bedrock' | 'fake';
  /** Embedding width stored in pgvector columns. */
  readonly dimensions: number;
  generate(request: GenerateRequest): Promise<GenerateResult>;
  embed(request: EmbedRequest): Promise<EmbedResult>;
}

export type AiErrorCode =
  | 'AI_DISABLED'
  | 'AI_ACCESS_DENIED'
  | 'AI_INVALID_REQUEST'
  | 'AI_PROVIDER_UNAVAILABLE'
  | 'AI_THROTTLED'
  | 'AI_TIMEOUT'
  | 'AI_INVALID_RESPONSE';

/** Errors carry a code only. Prompts, outputs and provider messages may hold customer data. */
export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    readonly retryable = false,
  ) {
    super(code);
    this.name = 'AiError';
  }
}
