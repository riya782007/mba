import { BILL_PROMPT, LABEL_LOOK_PROMPT } from '@mba/ai';

import {
  externalConfig,
  invokeShopAi,
  ProviderFailure,
} from '../../../src/shop-ai';
import { parseAiJson } from '../../../src/vision';
import { samples } from './samples';
import { score, type Scores } from './score';

// Run explicitly via tsx. Never pick up a developer's credentials for a
// normal test run. The only permitted inputs are the generated samples.
async function check() {
  const live = process.env.AI_LIVE === '1' && process.argv.includes('--live');
  const provider = process.argv.includes('--vertex') ? 'vertex' : 'deepseek';
  if (live && !externalConfig(provider)) throw new Error('NO_CONFIG');
  const scores: Scores = {};
  let requests = 0,
    tokens = 0;
  const batch =
    live && !process.argv.includes('--suite') ? samples.slice(0, 1) : samples;
  console.log(
    live
      ? 'Synthetic live test'
      : 'Offline reference check • no model accuracy measured',
  );
  for (const sample of batch) {
    const image = await sample.render();
    let data = sample.expected;
    if (live) {
      requests++;
      let stop = false;
      try {
        const result = await invokeShopAi(provider, {
          images: [image.toString('base64')],
          prompt: sample.kind === 'bill' ? BILL_PROMPT : LABEL_LOOK_PROMPT,
          signal: AbortSignal.timeout(25000),
          maxTokens: sample.kind === 'bill' ? 4096 : 1500,
        });
        tokens += result.tokens;
        data = parseAiJson(result.text);
      } catch (e) {
        data = null;
        const failure = e instanceof ProviderFailure ? e : undefined;
        tokens += failure?.tokens ?? 0;
        console.log(
          failure?.status === 402
            ? 'HTTP 402, balance unavailable'
            : (failure?.reason ?? 'Transport error'),
        );
        stop = true;
        process.exitCode = 1;
      }
      console.log({ requests, reportedTokens: tokens });
      score(scores, sample, data);
      if (stop) break;
    } else score(scores, sample, data);
  }
  console.table(scores);
  console.log({ requests, reportedTokens: tokens });
}
void check().catch(() => {
  console.error(
    'Check stopped. Verify server settings and fixture dependencies.',
  );
  process.exitCode = 1;
});
