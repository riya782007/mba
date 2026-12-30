import 'reflect-metadata';

import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import type { HealthResponse } from '@mba/contracts';
import { probes } from '@mba/contracts';
import type { DynamicModule, Type } from '@nestjs/common';
import { Controller, Get, Inject, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import type { Logger } from 'pino';
import { z } from 'zod';

import {
  ACCOUNT,
  AccountController,
  type AccountDependencies,
  AccountGuard,
} from './account-routes';
import { Billing } from './billing';
import { Catalogue } from './catalogue';
import { Erp } from './erp';
import { DatabaseUnavailable, ProblemFilter } from './errors';
import { Purchases } from './purchases';
import { Team } from './team';
import { Storefront, Website } from './website';

export interface DatabaseProbe {
  ping(): Promise<void>;
}

import {
  ConsoleController,
  databaseToken,
  PlanJobs,
  Webhooks,
} from './console';
const requestId = z.uuid();

@Controller()
class ProbeController {
  constructor(
    @Inject(databaseToken) private readonly database: DatabaseProbe,
  ) {}

  @Get(probes.health.path)
  health(): HealthResponse {
    return { status: 'ok' };
  }

  @Get(probes.ready.path)
  async ready(): Promise<HealthResponse> {
    try {
      await this.database.ping();
    } catch {
      throw new DatabaseUnavailable();
    }
    return { status: 'ok' };
  }
}

@Module({})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest registers modules by class.
class ApiModule {
  static register(
    database: DatabaseProbe,
    controllers: Type<unknown>[],
    auth: AccountDependencies | null,
  ): DynamicModule {
    return {
      module: ApiModule,
      controllers: [
        ProbeController,
        AccountController,
        ConsoleController,
        Purchases,
        Billing,
        Catalogue,
        Erp,
        Team,
        Storefront,
        Website,
        Webhooks,
        PlanJobs,
        ...controllers,
      ],
      providers: [
        AccountGuard,
        { provide: ACCOUNT, useValue: auth },
        { provide: databaseToken, useValue: database },
      ],
    };
  }
}

export async function createApplication(
  database: DatabaseProbe,
  logger: Logger,
  additionalControllers: Type<unknown>[] = [],
  auth: AccountDependencies | null = null,
) {
  const adapter = new FastifyAdapter({
    // https://fastify.dev/docs/latest/Reference/Server/#genreqid
    genReqId(request: IncomingMessage) {
      const inbound = requestId.safeParse(request.headers['x-request-id']);
      return inbound.success ? inbound.data : randomUUID();
    },
  });
  const server = adapter.getInstance();
  server.addHook('onRequest', (request, reply, done) => {
    reply.header('x-request-id', request.id);
    done();
  });
  server.addHook('onResponse', (request, reply, done) => {
    // Log the route template only. The raw URL and query may contain personal data.
    logger.info(
      {
        requestId: request.id,
        method: request.method,
        route: request.routeOptions.url,
        status: reply.statusCode,
      },
      'request completed',
    );
    done();
  });
  const app = await NestFactory.create<NestFastifyApplication>(
    ApiModule.register(database, additionalControllers, auth),
    adapter,
    { logger: false, rawBody: true },
  );
  app.setGlobalPrefix('v1');
  app.useGlobalFilters(new ProblemFilter());
  return app;
}
