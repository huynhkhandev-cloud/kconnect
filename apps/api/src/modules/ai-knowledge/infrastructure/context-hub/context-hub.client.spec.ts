import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AppConfigService } from '../../../../common/config/app-config.service';
import { ContextHubKnowledgeProvider } from './context-hub.adapter';
import { ContextHubClient } from './context-hub.client';

function makeMockConfig(overrides: Record<string, unknown> = {}): AppConfigService {
  const values: Record<string, unknown> = {
    NODE_ENV: 'test',
    CONTEXT_HUB_BASE_URL: 'https://context-hub.letridev.cloud',
    CONTEXT_HUB_ALLOWED_HOSTS: 'context-hub.letridev.cloud,127.0.0.1,localhost',
    CONTEXT_HUB_QUERY_TIMEOUT_MS: 300,
    CONTEXT_HUB_INGEST_TIMEOUT_MS: 1000,
    CONTEXT_HUB_PROVISIONING_TOKEN: 'svc_test_token',
    ...overrides,
  };
  return {
    get: <K extends string>(key: K) => values[key],
  } as unknown as AppConfigService;
}

describe('S7.1 / T7.1.3 & T7.1.4 ContextHubClient + ContextHubKnowledgeProvider contract tests', () => {
  let server: Server;
  let baseUrl: string;
  let handler: (req: IncomingMessage, res: ServerResponse) => void;

  beforeAll(async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    };
    server = createServer((req, res) => handler(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('retries 429 (Retry-After) & 5xx, blocks cross-host redirects, times out slow calls & trips circuit breaker after 5 failures', async () => {
    const client = new ContextHubClient(makeMockConfig());
    client.setTestHooks({ sleep: async () => Promise.resolve() });

    // 1. 429 -> 503 -> 200 retry recovery
    let attempts = 0;
    handler = (_req, res) => {
      attempts += 1;
      if (attempts === 1) {
        res.writeHead(429, { 'Retry-After': '1' });
        res.end();
        return;
      }
      if (attempts === 2) {
        res.writeHead(503);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          documents: [
            {
              documentId: 'hub_doc_1',
              title: 'Warranty Policy',
              snippet: '12-month warranty on all hardware.',
              score: 0.91,
              source: 'docs',
            },
          ],
          missing: [],
          auditId: 'aud_retry_ok',
        }),
      );
    };

    const provider = new ContextHubKnowledgeProvider(client, makeMockConfig());
    const creds = {
      workspaceId: 'ws-retry-test',
      baseUrl,
      orgId: 'acme',
      apiKey: 'orgk_test_valid_123456',
    };

    const queryResult = await provider.query({ credentials: creds, task: 'warranty' });
    expect(attempts).toBe(3);
    expect(queryResult.auditId).toBe('aud_retry_ok');
    expect(queryResult.hits[0]?.title).toBe('Warranty Policy');

    // 2. Cross-host redirect blocked immediately (SSRF defence)
    handler = (_req, res) => {
      res.writeHead(302, { Location: 'https://evil.example.com/exfiltrate' });
      res.end();
    };
    await expect(provider.connect(creds)).rejects.toThrow(/cross-origin redirect/i);

    // 3. Slow response times out
    handler = (_req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end('{}');
        }
      }, 600);
    };
    await expect(
      client.request({
        workspaceId: 'ws-slow-test',
        baseUrl,
        path: '/api/v1/organizations/acme/context/query',
        method: 'POST',
        apiKey: creds.apiKey,
        timeoutKind: 'query',
        maxRetries: 0,
        body: { task: 'slow' },
      }),
    ).rejects.toThrow(/unreachable or timed out/i);

    // 4. Circuit breaker opens after 5 consecutive failures
    handler = (_req, res) => {
      res.writeHead(500);
      res.end();
    };
    for (let i = 0; i < 5; i += 1) {
      await expect(
        client.request({
          workspaceId: 'ws-breaker-test',
          baseUrl,
          path: '/api/v1/organizations/acme/context/query',
          method: 'POST',
          apiKey: creds.apiKey,
          timeoutKind: 'query',
          maxRetries: 0,
          body: {},
        }),
      ).rejects.toThrow();
    }
    expect(client.isCircuitOpen('ws-breaker-test')).toBe(true);
    await expect(
      client.request({
        workspaceId: 'ws-breaker-test',
        baseUrl,
        path: '/api/v1/organizations/acme/context/query',
        method: 'POST',
        apiKey: creds.apiKey,
        timeoutKind: 'query',
        maxRetries: 0,
        body: {},
      }),
    ).rejects.toThrow(/circuit breaker is open/i);
  });

  it('maps upsert, job polling, recordAnswer & least-privilege scope warning from Context Hub contract', async () => {
    const client = new ContextHubClient(makeMockConfig({ CONTEXT_HUB_BASE_URL: baseUrl }));
    const provider = new ContextHubKnowledgeProvider(
      client,
      makeMockConfig({ CONTEXT_HUB_BASE_URL: baseUrl }),
    );
    const creds = {
      workspaceId: 'ws-contract-test',
      baseUrl,
      orgId: 'acme',
      apiKey: 'orgk_test_contract_1234',
    };

    handler = (req, res) => {
      if (req.url?.endsWith('/context/query')) {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'X-Org-Key-Scopes': 'context:query,ingest:write,org:manage',
        });
        res.end(JSON.stringify({ documents: [], missing: [], auditId: 'aud_connect_1' }));
        return;
      }
      if (req.url?.endsWith('/documents') && req.method === 'POST') {
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ documentId: 'hub_doc_99', jobId: 'job_99' }));
        return;
      }
      if (req.url?.endsWith('/jobs/job_99')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'job_99', status: 'completed', documentId: 'hub_doc_99' }));
        return;
      }
      if (req.url?.endsWith('/memory/outputs')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    };

    const conn = await provider.connect(creds);
    expect(conn.ok).toBe(true);
    expect(conn.warnings.some((w) => w.includes('org:manage'))).toBe(true);

    const upserted = await provider.upsert({
      credentials: creds,
      externalId: 'kc:ws:doc1',
      title: 'FAQ',
      body: 'Q: Hours? A: 9-5',
      source: 'docs',
      format: 'markdown',
      language: 'en',
      sensitivity: 'public',
      tags: ['faq'],
    });
    expect(upserted).toEqual({
      hubDocumentId: 'hub_doc_99',
      hubJobId: 'job_99',
      status: 'syncing',
    });

    const job = await provider.getJob(creds, 'job_99');
    expect(job.status).toBe('completed');

    await expect(
      provider.recordAnswer({
        credentials: creds,
        auditId: 'aud_connect_1',
        answer: 'Hours are 9-5.',
      }),
    ).resolves.toBeUndefined();
  });
});
