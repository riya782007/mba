import { BedrockProvider } from './bedrock';
import { type AiConfig, loadAiConfig } from './config';
import { FakeProvider } from './fake';
import type { AiProvider } from './types';

export {
  BedrockProvider,
  type BedrockSender,
  createVercelAwsCredentials,
  EMBEDDING_DIMENSIONS,
  invokeBedrockVision,
} from './bedrock';
export { type AiConfig, loadAiConfig } from './config';
export { FakeProvider } from './fake';
export {
  assertAiAllowed,
  isInIndia,
  MAX_EMBED_BATCH,
  MAX_EMBED_CHARS,
} from './guard';
export * from './types';

/** The single entry point feature code uses to obtain the configured provider. */
export function createAiProvider(
  config: AiConfig = loadAiConfig(),
): AiProvider {
  return config.provider === 'bedrock'
    ? new BedrockProvider(config)
    : new FakeProvider();
}
export * from './label-look';
export * from './purchase';

export * from './brief';
export * from './product-copy';
export * from './colour-count';
