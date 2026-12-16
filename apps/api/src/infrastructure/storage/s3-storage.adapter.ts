import {
  createStoragePath,
  workspaceStoragePrefix,
} from '../../common/storage/workspace-storage.util';
import { createHash, createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error.util';
import type {
  PutStorageFileInput,
  StoragePort,
  StoredFileDescriptor,
} from '../../common/storage/storage.port';

export const S3_FETCH_IMPL = Symbol('S3_FETCH_IMPL');

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeS3Path(path: string): string {
  return path
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export interface SignedS3Request {
  url: string;
  headers: Record<string, string>;
}

/**
 * Pure Node `crypto` AWS Signature Version 4 request signer (works with AWS S3, MinIO, Cloudflare R2).
 */
export function signS3Request(params: {
  method: 'GET' | 'PUT' | 'DELETE';
  endpoint: string;
  region: string;
  bucket: string;
  objectKey: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  query?: Record<string, string>;
  body?: Buffer;
  now?: Date;
}): SignedS3Request {
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const cleanKey = params.objectKey.replace(/^\/+/, '');
  const endpointUrl = new URL(params.endpoint);

  let host: string;
  let canonicalUri: string;
  let targetUrl: string;

  if (params.forcePathStyle) {
    host = endpointUrl.host;
    canonicalUri = `/${encodeURIComponent(params.bucket)}/${encodeS3Path(cleanKey)}`;
    targetUrl = `${endpointUrl.origin}${canonicalUri}`;
  } else {
    host = `${params.bucket}.${endpointUrl.host}`;
    canonicalUri = `/${encodeS3Path(cleanKey)}`;
    targetUrl = `${endpointUrl.protocol}//${host}${canonicalUri}`;
  }

  const encode = (value: string) =>
    encodeURIComponent(value).replace(
      /[!'()*]/g,
      (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
    );
  const query = Object.entries(params.query ?? {})
    .map(([key, value]) => encode(key) + '=' + encode(value))
    .sort()
    .join('&');
  if (query) targetUrl += '?' + query;
  const payloadHash = sha256Hex(params.body ?? Buffer.alloc(0));
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    params.method,
    canonicalUri,
    query,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url: targetUrl,
    headers: {
      host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: authorization,
    },
  };
}

function normalizeSafeKey(relativePath: string): string {
  if (
    !relativePath ||
    relativePath.includes('\0') ||
    relativePath.startsWith('/') ||
    relativePath.startsWith('\\')
  ) {
    throw new AppError('validation_failed', 'Invalid storage path');
  }
  const segments = relativePath.split(/[\\/]+/);
  if (segments.some((seg) => seg === '..' || seg === '.')) {
    throw new AppError('validation_failed', 'Path traversal is not permitted');
  }
  return segments.join('/');
}

@Injectable()
export class S3StorageAdapter implements StoragePort {
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly config: AppConfigService,
    @Optional()
    @Inject(S3_FETCH_IMPL)
    fetchImpl?: typeof fetch,
  ) {
    this.fetchImpl = fetchImpl ?? ((...args) => fetch(...args));
  }

  private getS3Settings(): {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    keyPrefix: string;
    forcePathStyle: boolean;
  } {
    const endpoint = this.config.get('S3_ENDPOINT');
    const bucket = this.config.get('S3_BUCKET');
    const accessKeyId = this.config.get('S3_ACCESS_KEY_ID');
    const secretAccessKey = this.config.get('S3_SECRET_ACCESS_KEY');

    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      throw new AppError(
        'service_unavailable',
        'S3 storage driver requires S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY',
      );
    }

    const rawPrefix = this.config.get('S3_KEY_PREFIX').replace(/^\/+/, '');
    const keyPrefix = rawPrefix && !rawPrefix.endsWith('/') ? `${rawPrefix}/` : rawPrefix;

    return {
      endpoint,
      region: this.config.get('S3_REGION'),
      bucket,
      accessKeyId,
      secretAccessKey,
      keyPrefix,
      forcePathStyle: this.config.get('S3_FORCE_PATH_STYLE'),
    };
  }

  async put(input: PutStorageFileInput): Promise<StoredFileDescriptor> {
    const { relativePath, storedName } = createStoragePath(input);

    const cfg = this.getS3Settings();
    const signed = signS3Request({
      method: 'PUT',
      endpoint: cfg.endpoint,
      region: cfg.region,
      bucket: cfg.bucket,
      objectKey: `${cfg.keyPrefix}${relativePath}`,
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      forcePathStyle: cfg.forcePathStyle,
      body: input.data,
      now: input.now ?? new Date(),
    });

    const res = await this.fetchImpl(signed.url, {
      method: 'PUT',
      headers: {
        ...signed.headers,
        'Content-Type': 'application/octet-stream',
      },
      body: new Uint8Array(input.data),
    });

    if (!res.ok) {
      throw new AppError('service_unavailable', `S3 upload failed with HTTP ${res.status}`);
    }

    return {
      driver: 's3',
      storedName,
      relativePath,
    };
  }

  async get(relativePath: string): Promise<Readable> {
    const cleanRel = normalizeSafeKey(relativePath);
    const cfg = this.getS3Settings();
    const signed = signS3Request({
      method: 'GET',
      endpoint: cfg.endpoint,
      region: cfg.region,
      bucket: cfg.bucket,
      objectKey: `${cfg.keyPrefix}${cleanRel}`,
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      forcePathStyle: cfg.forcePathStyle,
    });

    const res = await this.fetchImpl(signed.url, {
      method: 'GET',
      headers: signed.headers,
    });

    if (res.status === 404) {
      throw new AppError('not_found', 'Attachment file not found');
    }
    if (!res.ok) {
      throw new AppError('service_unavailable', `S3 read failed with HTTP ${res.status}`);
    }

    const arr = await res.arrayBuffer();
    return Readable.from(Buffer.from(arr));
  }

  async delete(relativePath: string): Promise<void> {
    const cleanRel = normalizeSafeKey(relativePath);
    const cfg = this.getS3Settings();
    const signed = signS3Request({
      method: 'DELETE',
      endpoint: cfg.endpoint,
      region: cfg.region,
      bucket: cfg.bucket,
      objectKey: `${cfg.keyPrefix}${cleanRel}`,
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      forcePathStyle: cfg.forcePathStyle,
    });

    const res = await this.fetchImpl(signed.url, {
      method: 'DELETE',
      headers: signed.headers,
    });

    if (!res.ok && res.status !== 404) {
      throw new AppError('service_unavailable', `S3 delete failed with HTTP ${res.status}`);
    }
  }

  async purgeWorkspaceFiles() {
    const cfg = this.getS3Settings();
    const prefix = cfg.keyPrefix + workspaceStoragePrefix();
    // Re-list the first page after each batch. Deleted keys cannot invalidate a continuation token.
    for (;;) {
      const signed = signS3Request({
        ...cfg,
        method: 'GET',
        objectKey: '',
        query: {
          'list-type': '2',
          'max-keys': '200',
          'encoding-type': 'url',
          prefix,
        },
      });
      const response = await this.fetchImpl(signed.url, { method: 'GET', headers: signed.headers });
      if (!response.ok) throw new AppError('service_unavailable', 'S3 listing failed');
      const xml = await response.text();
      const keys = Array.from(xml.matchAll(/<Key>([^<]+)<\/Key>/g), (match) =>
        decodeURIComponent(match[1]!),
      );
      const more = xml.match(/<IsTruncated>(true|false)<\/IsTruncated>/)?.[1];
      const expected = Number(xml.match(/<KeyCount>(\d+)<\/KeyCount>/)?.[1]);
      if (
        !more ||
        expected !== keys.length ||
        (more === 'true' && keys.length === 0) ||
        keys.some((key) => !key.startsWith(prefix))
      ) {
        throw new AppError('service_unavailable', 'Unexpected S3 workspace listing');
      }
      for (let i = 0; i < keys.length; i += 10) {
        await Promise.all(
          keys.slice(i, i + 10).map((key) => this.delete(key.slice(cfg.keyPrefix.length))),
        );
      }
      if (more === 'false') return;
    }
  }

  url(attachmentId: string): string {
    return `/api/v1/files/${attachmentId}`;
  }

  getDiskUsagePercent(): Promise<number | null> {
    return Promise.resolve(null);
  }
}
