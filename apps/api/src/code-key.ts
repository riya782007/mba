import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { AccountProblem } from './errors';

function master() {
  const key = Buffer.from(process.env.LABEL_CODE_MASTER_KEY ?? '', 'base64');
  if (key.length !== 32) throw new AccountProblem(503, 'CODE_KEY_UNAVAILABLE');
  return key;
}
export function seal(org: string, key: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', master(), iv);
  cipher.setAAD(Buffer.from(org.toLowerCase()));
  const bytes = Buffer.concat([cipher.update(key), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64');
}
export function unseal(org: string, value: string) {
  try {
    const bytes = Buffer.from(value, 'base64'),
      decipher = createDecipheriv(
        'aes-256-gcm',
        master(),
        bytes.subarray(0, 12),
      );
    decipher.setAAD(Buffer.from(org.toLowerCase()));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([
      decipher.update(bytes.subarray(28)),
      decipher.final(),
    ]).toString();
  } catch {
    throw new AccountProblem(503, 'CODE_KEY_UNAVAILABLE');
  }
}
