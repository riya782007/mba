import {
  type AiAccessLevel,
  type AiDataClass,
  AiError,
  type ChatMessage,
} from './types';

/** Titan Text Embeddings V2 accepts at most 50,000 characters per input. */
export const MAX_EMBED_CHARS = 50_000;
export const MAX_EMBED_BATCH = 64;
const MAX_PROMPT_CHARS = 200_000;

/**
 * Enforces the organization's AI access level (master context rule 15) before any
 * data leaves the process. Call sites pass the level read inside the tenant scope.
 */
export function assertAiAllowed(
  level: AiAccessLevel,
  dataClass: AiDataClass,
): void {
  if (level === 'off') throw new AiError('AI_DISABLED');
  if (level === 'structure_only' && dataClass === 'full')
    throw new AiError('AI_ACCESS_DENIED');
}

export function validateMessages(
  system: string | undefined,
  messages: ChatMessage[],
): void {
  if (messages.length === 0 || messages[0]?.role !== 'user')
    throw new AiError('AI_INVALID_REQUEST');
  let size = system?.length ?? 0;
  for (const [index, message] of messages.entries()) {
    // Bedrock Converse requires alternating roles, starting with the user.
    const expected = index % 2 === 0 ? 'user' : 'assistant';
    if (message.role !== expected || message.text.trim() === '')
      throw new AiError('AI_INVALID_REQUEST');
    size += message.text.length;
  }
  if (size > MAX_PROMPT_CHARS) throw new AiError('AI_INVALID_REQUEST');
}

export function validateEmbedTexts(texts: string[]): void {
  if (texts.length === 0 || texts.length > MAX_EMBED_BATCH)
    throw new AiError('AI_INVALID_REQUEST');
  for (const text of texts)
    if (text.trim() === '' || text.length > MAX_EMBED_CHARS)
      throw new AiError('AI_INVALID_REQUEST');
}

/**
 * Inference profiles prefixed `global.`, `us.`, `eu.` or `apac.` may route requests
 * outside India. Customer data must stay in India unless the founder opts in.
 * https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html
 */
export function isInIndia(modelId: string): boolean {
  const prefix = modelId.split('.')[0];
  return !['global', 'us', 'eu', 'apac', 'jp', 'au', 'ca'].includes(
    prefix ?? '',
  );
}
