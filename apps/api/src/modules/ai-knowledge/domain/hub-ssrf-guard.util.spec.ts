import { extractKeyLast4, isSameOriginRedirect, validateHubBaseUrl } from './hub-ssrf-guard.util';
import type {
  HubCredentials,
  KnowledgeProvider,
  QueryResult,
  UpsertKnowledgeInput,
} from './knowledge-provider.port';

class InMemoryKnowledgeProvider implements KnowledgeProvider {
  private readonly docs = new Map<string, { id: string; title: string; body: string }>();

  connect(credentials: HubCredentials) {
    return Promise.resolve({
      ok: credentials.apiKey.startsWith('orgk_'),
      warnings: [],
      auditId: 'aud_mem_1',
    });
  }

  upsert(input: UpsertKnowledgeInput) {
    const id = input.hubDocumentId ?? `doc_${this.docs.size + 1}`;
    this.docs.set(id, { id, title: input.title, body: input.body });
    return Promise.resolve({ hubDocumentId: id, hubJobId: 'job_1', status: 'synced' as const });
  }

  uploadFile() {
    return Promise.resolve({
      hubDocumentId: 'doc_upload_1',
      hubJobId: 'job_upload_1',
      status: 'syncing' as const,
    });
  }

  remove(_creds: HubCredentials, hubDocumentId: string) {
    return Promise.resolve({ deleted: this.docs.delete(hubDocumentId) });
  }

  getJob(_creds: HubCredentials, jobId: string) {
    return Promise.resolve({
      jobId,
      status: 'completed' as const,
      documentId: 'doc_1',
      error: null,
    });
  }

  listDocuments() {
    return Promise.resolve(
      Array.from(this.docs.values()).map((d) => ({
        hubDocumentId: d.id,
        externalId: null,
        title: d.title,
        updatedAt: new Date().toISOString(),
      })),
    );
  }

  query(params: { credentials: HubCredentials; task: string }): Promise<QueryResult> {
    const term = params.task.toLowerCase();
    const hits = Array.from(this.docs.values())
      .filter((d) => d.body.toLowerCase().includes(term) || d.title.toLowerCase().includes(term))
      .map((d) => ({
        documentId: d.id,
        title: d.title,
        snippet: d.body,
        score: 0.92,
        source: 'docs',
      }));
    return Promise.resolve({
      hits,
      instructions: [],
      facts: [],
      missing: hits.length === 0 ? ['No matching document'] : [],
      auditId: 'aud_query_1',
    });
  }

  recordAnswer() {
    return Promise.resolve();
  }
}

describe('S7.1 / T7.1.2 Hub SSRF guard & KnowledgeProvider port contract', () => {
  it('allows allow-listed HTTPS hub URLs and blocks SSRF targets, HTTP, credentials & cross-host redirects', () => {
    const opts = { allowedHosts: ['context-hub.letridev.cloud'], allowHttpLocalhost: false };

    expect(validateHubBaseUrl('https://context-hub.letridev.cloud/', opts)).toEqual({
      ok: true,
      normalizedUrl: 'https://context-hub.letridev.cloud',
    });

    expect(validateHubBaseUrl('http://context-hub.letridev.cloud', opts).ok).toBe(false);
    expect(validateHubBaseUrl('https://169.254.169.254/latest/meta-data', opts).ok).toBe(false);
    expect(validateHubBaseUrl('https://evil.example.com', opts).ok).toBe(false);
    expect(validateHubBaseUrl('https://user:pass@context-hub.letridev.cloud', opts).ok).toBe(false);

    expect(
      validateHubBaseUrl('http://127.0.0.1:4100', {
        allowedHosts: ['context-hub.letridev.cloud'],
        allowHttpLocalhost: true,
      }).ok,
    ).toBe(true);

    expect(
      isSameOriginRedirect(
        'https://context-hub.letridev.cloud/api/v1/organizations/acme/context/query',
        'https://evil.example.com/steal',
      ),
    ).toBe(false);
    expect(isSameOriginRedirect('https://context-hub.letridev.cloud/api/v1/a', '/api/v1/b')).toBe(
      true,
    );
    expect(extractKeyLast4('orgk_live_abc1234')).toBe('1234');
  });

  it('satisfies KnowledgeProvider port lifecycle with an in-memory fake', async () => {
    const provider = new InMemoryKnowledgeProvider();
    const creds: HubCredentials = {
      workspaceId: '6571a1f2c3d4e5f607180001',
      baseUrl: 'https://context-hub.letridev.cloud',
      orgId: 'acme',
      apiKey: 'orgk_test_999999999999',
    };

    const conn = await provider.connect(creds);
    expect(conn.ok).toBe(true);

    const upserted = await provider.upsert({
      credentials: creds,
      externalId: 'kc:ws1:doc1',
      title: 'Refund Policy',
      body: 'Customers can request a refund within 14 days.',
      source: 'docs',
      format: 'markdown',
      language: 'en',
      sensitivity: 'public',
      tags: ['billing'],
    });
    expect(upserted.status).toBe('synced');

    const res = await provider.query({ credentials: creds, task: 'refund' });
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0]?.title).toBe('Refund Policy');
  });
});
