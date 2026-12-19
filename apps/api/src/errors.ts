import { STATUS_CODES } from 'node:http';

import type { ProblemDetails } from '@mba/contracts';
import type {
  ArgumentsHost,
  ExceptionFilter,
  PipeTransform,
} from '@nestjs/common';
import { Catch, HttpException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ZodType } from 'zod';

export class AccountProblem extends HttpException {
  constructor(
    status: number,
    readonly problemCode: string,
    readonly details: Pick<
      ProblemDetails,
      'returnTo' | 'organizations' | 'plan'
    > = {},
  ) {
    super(problemCode, status);
  }
}

export class DatabaseUnavailable extends HttpException {
  constructor() {
    super('Database unavailable', 503);
  }
}

export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}
  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) throw new HttpException('Invalid request', 400);
    return result.data;
  }
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    const translated = databaseProblem(exception);
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : (translated?.status ?? 500);
    const code =
      exception instanceof AccountProblem
        ? exception.problemCode
        : translated
          ? translated.code
          : exception instanceof DatabaseUnavailable
            ? 'DB_UNAVAILABLE'
            : status === 400
              ? 'INVALID_REQUEST'
              : status === 404
                ? 'NOT_FOUND'
                : status >= 500
                  ? 'INTERNAL_ERROR'
                  : 'REQUEST_REJECTED';

    const problem: ProblemDetails = {
      type: 'about:blank',
      status,
      title: STATUS_CODES[status] ?? 'Request failed',
      code,
      requestId: request.id,
      ...(exception instanceof AccountProblem && exception.details),
    };
    void reply.status(status).type('application/problem+json').send(problem);
  }
}

function databaseProblem(exception: unknown) {
  if (!(exception instanceof Error) || !('code' in exception)) return;
  switch (exception.code) {
    case 'ACCOUNT_DELETED':
      return { code: 'ACCOUNT_DELETED', status: 410 };
    case 'ACCOUNT_NOT_FOUND':
      return { code: 'ACCOUNT_NOT_FOUND', status: 404 };
    case 'ACCOUNT_EMAIL_CONFLICT':
      return { code: 'ACCOUNT_EMAIL_CONFLICT', status: 409 };
    case 'ORG_SLUG_CONFLICT':
      return { code: 'ORG_SLUG_CONFLICT', status: 409 };
    case 'SHOP_ALREADY_OWNED':
      return { code: 'SHOP_ALREADY_OWNED', status: 409 };
  }
}
