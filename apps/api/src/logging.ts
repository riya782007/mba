import type { DestinationStream } from 'pino';
import pino from 'pino';

export function createLogger(level: string, destination?: DestinationStream) {
  const fields = [
    'email',
    'phone',
    'name',
    'body',
    'content',
    'token',
    'secret',
    'authorization',
    'cookie',
  ];
  const paths = fields.flatMap((field) => [field, `*.${field}`]);
  paths.push(
    'req.headers.authorization',
    'req.headers.cookie',
    'headers.authorization',
    'headers.cookie',
  );
  return pino({ level, redact: { paths, censor: '[REDACTED]' } }, destination);
}
