import type { INestApplication } from '@nestjs/common';
import {
  createSuccessEnvelopeSchema,
  errorEnvelopeSchema,
  healthResponseSchema,
  readyResponseSchema,
  versionResponseSchema,
} from '@kconnect/shared';
import type { Express, Request, Response } from 'express';
import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';

export interface OpenApiRouteDefinition {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  tags: string[];
  summary: string;
  security?: Array<Record<string, string[]>>;
  parameters?: Array<Record<string, unknown>>;
  requestBody?: z.ZodType;
  responses: Record<
    number,
    {
      description: string;
      schema?: z.ZodType;
      contentType?: string;
    }
  >;
}

export interface OpenApiDocument {
  openapi: '3.1.0';
  info: {
    title: string;
    version: string;
    description: string;
  };
  servers: Array<{ url: string }>;
  components: {
    securitySchemes: Record<string, unknown>;
    schemas: Record<string, Record<string, unknown>>;
  };
  paths: Record<string, Record<string, unknown>>;
}

function toOpenApiSchema(schema: z.ZodType): Record<string, unknown> {
  const jsonSchema = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  const { $schema: _ignored, ...rest } = jsonSchema;
  return rest;
}

const SYSTEM_ROUTES: OpenApiRouteDefinition[] = [
  {
    method: 'get',
    path: '/api/v1/health',
    tags: ['System'],
    summary: 'Liveness probe',
    responses: {
      200: {
        description: 'Process is alive',
        schema: createSuccessEnvelopeSchema(healthResponseSchema),
      },
    },
  },
  {
    method: 'get',
    path: '/api/v1/ready',
    tags: ['System'],
    summary: 'Readiness probe (MongoDB and optional Redis)',
    responses: {
      200: {
        description: 'Dependencies are ready',
        schema: createSuccessEnvelopeSchema(readyResponseSchema),
      },
      503: {
        description: 'One or more dependencies are unavailable',
        schema: errorEnvelopeSchema,
      },
    },
  },
  {
    method: 'get',
    path: '/api/v1/version',
    tags: ['System'],
    summary: 'Build and environment version metadata',
    responses: {
      200: {
        description: 'Application version info',
        schema: createSuccessEnvelopeSchema(versionResponseSchema),
      },
    },
  },
];

export function buildOpenApiDocument(extraRoutes: OpenApiRouteDefinition[] = []): OpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const route of [...SYSTEM_ROUTES, ...extraRoutes]) {
    const pathItem = paths[route.path] ?? {};
    const responses: Record<string, unknown> = {};

    for (const [statusCode, responseDef] of Object.entries(route.responses)) {
      responses[statusCode] = {
        description: responseDef.description,
        ...(responseDef.schema
          ? {
              content: {
                [responseDef.contentType ?? 'application/json']: {
                  schema: toOpenApiSchema(responseDef.schema),
                },
              },
            }
          : {}),
      };
    }

    pathItem[route.method] = {
      tags: route.tags,
      summary: route.summary,
      ...(route.parameters?.length ? { parameters: route.parameters } : {}),
      ...(route.security ? { security: route.security } : {}),
      ...(route.requestBody
        ? {
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: toOpenApiSchema(route.requestBody),
                },
              },
            },
          }
        : {}),
      responses,
    };

    paths[route.path] = pathItem;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'KConnect API',
      version: '1.0.0',
      description: 'Customer-care platform REST API contract generated from Zod schemas.',
    },
    servers: [{ url: '/' }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
        widgetSessionAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-Widget-Session',
        },
      },
      schemas: {
        ErrorEnvelope: toOpenApiSchema(errorEnvelopeSchema),
        HealthResponse: toOpenApiSchema(healthResponseSchema),
        ReadyResponse: toOpenApiSchema(readyResponseSchema),
        VersionResponse: toOpenApiSchema(versionResponseSchema),
      },
    },
    paths,
  };
}

export function mountOpenApiDocs(
  app: INestApplication,
  options: { enabled: boolean; extraRoutes?: OpenApiRouteDefinition[] },
): void {
  if (!options.enabled) {
    return;
  }

  const document = buildOpenApiDocument(options.extraRoutes);
  const httpAdapter = app.getHttpAdapter();
  const expressApp = httpAdapter.getInstance() as Express;

  expressApp.get('/api/docs-json', (_req: Request, res: Response) => {
    res.json(document);
  });

  expressApp.use('/api/docs', swaggerUi.serve, swaggerUi.setup(document));
}
