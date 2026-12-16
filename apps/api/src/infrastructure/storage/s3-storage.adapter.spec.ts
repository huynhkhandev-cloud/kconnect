import { TenantContext } from '../../common/tenancy/tenant-context.util';
import type { AppConfigService } from '../../common/config/app-config.service';
import { S3StorageAdapter, signS3Request } from './s3-storage.adapter';

function createStubConfig(overrides: Record<string, unknown> = {}): AppConfigService {
  const values: Record<string, unknown> = {
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: 'https://minio.kconnect.internal:9000',
    S3_REGION: 'ap-southeast-1',
    S3_BUCKET: 'kconnect-uploads',
    S3_ACCESS_KEY_ID: 'minio-access-key',
    S3_SECRET_ACCESS_KEY: 'minio-secret-key',
    S3_KEY_PREFIX: 'uploads/',
    S3_FORCE_PATH_STYLE: true,
    ...overrides,
  };
  return {
    get: (key: string) => values[key],
  } as unknown as AppConfigService;
}

async function readStreamToString(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

describe('T4.9.3 S3StorageAdapter (AWS SigV4 & multi-instance shared object storage)', () => {
  it('generates valid AWS4-HMAC-SHA256 Authorization headers for path-style and virtual-hosted buckets', () => {
    const fixedDate = new Date('2026-12-15T10:00:00.000Z');
    const pathStyle = signS3Request({
      method: 'PUT',
      endpoint: 'https://minio.local:9000',
      region: 'us-east-1',
      bucket: 'my-bucket',
      objectKey: 'uploads/2026/12/a.png',
      accessKeyId: 'DEMO_KEY_ID',
      secretAccessKey: 'DEMO_SECRET_VAL',
      forcePathStyle: true,
      body: Buffer.from('hello'),
      now: fixedDate,
    });
    expect(pathStyle.url).toBe('https://minio.local:9000/my-bucket/uploads/2026/12/a.png');
    expect(pathStyle.headers.Authorization).toContain(
      'AWS4-HMAC-SHA256 Credential=DEMO_KEY_ID/20261215/us-east-1/s3/aws4_request',
    );
    expect(pathStyle.headers['x-amz-date']).toBe('20261215T100000Z');

    const vhost = signS3Request({
      method: 'GET',
      endpoint: 'https://s3.ap-southeast-1.amazonaws.com',
      region: 'ap-southeast-1',
      bucket: 'kconnect-prod',
      objectKey: 'uploads/2026/12/a.png',
      accessKeyId: 'DEMO_KEY_ID',
      secretAccessKey: 'DEMO_SECRET_VAL',
      forcePathStyle: false,
      now: fixedDate,
    });
    expect(vhost.url).toBe(
      'https://kconnect-prod.s3.ap-southeast-1.amazonaws.com/uploads/2026/12/a.png',
    );
  });

  it('purges only keys below the exact workspace prefix and rejects untrusted listing entries', async () => {
    const workspaceId = '0123456789abcdef01234567';
    const prefix = 'uploads/' + workspaceId + '/';
    const listing = (key: string) =>
      new Response(
        '<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>1</KeyCount><Contents><Key>' +
          encodeURIComponent(key) +
          '</Key></Contents></ListBucketResult>',
      );
    const fetcher = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(listing(prefix + '2026/11/orphan.png'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(listing('uploads/other/2026/11/orphan.png'));
    const adapter = new S3StorageAdapter(createStubConfig(), fetcher);
    await run();
    const query = new URL(fetcher.mock.calls[0]?.[0] as string).searchParams;
    expect(query.get('prefix')).toBe(prefix);
    expect(query.get('list-type')).toBe('2');
    expect(fetcher.mock.calls[1]?.[1]?.method).toBe('DELETE');
    await expect(run()).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(3);
    function run() {
      return TenantContext.run({ workspaceId, source: 'job' }, () => adapter.purgeWorkspaceFiles());
    }
  });

  it('uploads from Instance A and downloads/deletes from Instance B via shared S3 bucket', async () => {
    const bucketObjects = new Map<string, Buffer>();
    const sharedFetch = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization;
      expect(authHeader).toMatch(/^AWS4-HMAC-SHA256 /);

      if (method === 'PUT') {
        const buf = Buffer.from(init?.body as Uint8Array);
        bucketObjects.set(url, buf);
        return Promise.resolve(new Response(null, { status: 200 }));
      }
      if (method === 'GET') {
        const stored = bucketObjects.get(url);
        if (!stored) return Promise.resolve(new Response(null, { status: 404 }));
        return Promise.resolve(new Response(new Uint8Array(stored), { status: 200 }));
      }
      if (method === 'DELETE') {
        bucketObjects.delete(url);
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response(null, { status: 405 }));
    }) as unknown as typeof fetch;

    const instanceA = new S3StorageAdapter(createStubConfig(), sharedFetch);
    const instanceB = new S3StorageAdapter(createStubConfig(), sharedFetch);

    const saved = await instanceA.put({
      extension: 'txt',
      data: Buffer.from('shared-across-instances'),
    });
    expect(saved.driver).toBe('s3');
    expect(saved.relativePath).toMatch(/^\d{4}\/\d{2}\/.+\.txt$/);

    const workspaceId = '0123456789abcdef01234567';
    const tenantFile = await TenantContext.run({ workspaceId, source: 'http' }, () =>
      instanceA.put({
        extension: 'txt',
        data: Buffer.from('scoped upload'),
        now: new Date('2026-03-15T00:00:00Z'),
      }),
    );
    expect(tenantFile.relativePath).toBe(workspaceId + '/2026/03/' + tenantFile.storedName);
    expect(await readStreamToString(await instanceB.get(tenantFile.relativePath))).toBe(
      'scoped upload',
    );

    // Instance B reads object uploaded by Instance A
    const stream = await instanceB.get(saved.relativePath);
    expect(await readStreamToString(stream)).toBe('shared-across-instances');

    // Path traversal is blocked
    await expect(instanceB.get('../secret.env')).rejects.toThrow(/traversal/i);

    // Instance B deletes object -> Instance A receives 404
    await instanceB.delete(saved.relativePath);
    await expect(instanceA.get(saved.relativePath)).rejects.toThrow(/not found/i);
  });
});
