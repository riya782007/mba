import { createHash } from 'node:crypto';

import { EMBEDDING_DIMENSIONS } from './bedrock';
import { assertAiAllowed, validateEmbedTexts, validateMessages } from './guard';
import type {
  AiProvider,
  EmbedRequest,
  EmbedResult,
  GenerateRequest,
  GenerateResult,
} from './types';

/** Deterministic unit vector derived from the text, so equal texts match exactly. */
function fakeVector(text: string): number[] {
  const values: number[] = [];
  for (let block = 0; values.length < EMBEDDING_DIMENSIONS; block++) {
    const digest = createHash('sha256').update(`${block}:${text}`).digest();
    for (
      let i = 0;
      i < digest.length && values.length < EMBEDDING_DIMENSIONS;
      i += 2
    )
      values.push(digest.readUInt16BE(i) / 32767.5 - 1);
  }
  const norm = Math.hypot(...values);
  return values.map((v) => v / norm);
}

/**
 * Offline provider for development and CI: no network, no cost, and no customer
 * data leaves the process. It applies the same guards as the real provider.
 */
export class FakeProvider implements AiProvider {
  readonly name = 'fake';
  readonly dimensions = EMBEDDING_DIMENSIONS;

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    assertAiAllowed(request.accessLevel, request.dataClass);
    validateMessages(request.system, request.messages);
    const last = request.messages.at(-1)?.text ?? '';
    return {
      text: `[fake AI] ${last.slice(0, 120)}`,
      stopReason: 'end_turn',
      usage: { model: 'fake', inputTokens: 0, outputTokens: 0 },
    };
  }

  async embed(request: EmbedRequest): Promise<EmbedResult> {
    assertAiAllowed(request.accessLevel, request.dataClass);
    validateEmbedTexts(request.texts);
    return {
      vectors: request.texts.map(fakeVector),
      usage: { model: 'fake', inputTokens: 0, outputTokens: 0 },
    };
  }
}
