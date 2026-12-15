#!/usr/bin/env node
/**
 * One-off idempotent local-disk -> S3/MinIO upload migration script (S4.9 / T4.9.3).
 *
 * Usage:
 *   node apps/api/scripts/migrate-uploads-to-s3.mjs --dry-run
 *   node apps/api/scripts/migrate-uploads-to-s3.mjs --apply
 *
 * Required env vars:
 *   MONGODB_URI, MONGODB_DB_NAME, UPLOAD_DIR,
 *   S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY
 * Optional:
 *   S3_KEY_PREFIX (default: uploads/), S3_FORCE_PATH_STYLE (default: true)
 */

import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import mongoose from 'mongoose';

const applyMode = process.argv.includes('--apply');
const dryRun = !applyMode;

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function signPut({
  endpoint,
  region,
  bucket,
  objectKey,
  accessKeyId,
  secretAccessKey,
  forcePathStyle,
  body,
}) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const endpointUrl = new URL(endpoint);
  const encodedKey = objectKey
    .replace(/^\/+/, '')
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');

  const host = forcePathStyle ? endpointUrl.host : `${bucket}.${endpointUrl.host}`;
  const canonicalUri = forcePathStyle
    ? `/${encodeURIComponent(bucket)}/${encodedKey}`
    : `/${encodedKey}`;
  const url = forcePathStyle
    ? `${endpointUrl.origin}${canonicalUri}`
    : `${endpointUrl.protocol}//${host}${canonicalUri}`;

  const payloadHash = sha256Hex(body);
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return {
    url,
    headers: {
      host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      'Content-Type': 'application/octet-stream',
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

async function main() {
  const mongoUri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME || 'kconnect_dev';
  const uploadDir = resolve(process.env.UPLOAD_DIR || './var/uploads');
  const endpoint = process.env.S3_ENDPOINT;
  const region = process.env.S3_REGION || 'us-east-1';
  const bucket = process.env.S3_BUCKET;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  const rawPrefix = (process.env.S3_KEY_PREFIX || 'uploads/').replace(/^\/+/, '');
  const keyPrefix = rawPrefix && !rawPrefix.endsWith('/') ? `${rawPrefix}/` : rawPrefix;
  const forcePathStyle = process.env.S3_FORCE_PATH_STYLE !== 'false';

  if (!mongoUri || !endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    console.error(
      'Missing required env vars: MONGODB_URI, S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY',
    );
    process.exit(1);
  }

  console.log(`[migrate-uploads-to-s3] Mode: ${dryRun ? 'DRY RUN (no changes)' : 'APPLY'}`);
  await mongoose.connect(mongoUri, { dbName });
  const col = mongoose.connection.db.collection('attachments');

  const cursor = col.find({ storage_driver: 'local_disk', deleted_at: null });
  let scanned = 0;
  let migrated = 0;
  let missing = 0;

  for await (const doc of cursor) {
    scanned++;
    const relPath = doc.storage_path;
    if (!relPath || typeof relPath !== 'string') continue;

    const fullPath = resolve(uploadDir, relPath);
    let data;
    try {
      data = await readFile(fullPath);
    } catch {
      console.warn(`[skip-missing] ${doc._id} -> ${relPath}`);
      missing++;
      continue;
    }

    if (dryRun) {
      console.log(
        `[dry-run] Would upload ${relPath} (${data.byteLength} bytes) -> s3://${bucket}/${keyPrefix}${relPath}`,
      );
      migrated++;
      continue;
    }

    const signed = signPut({
      endpoint,
      region,
      bucket,
      objectKey: `${keyPrefix}${relPath}`,
      accessKeyId,
      secretAccessKey,
      forcePathStyle,
      body: data,
    });

    const res = await fetch(signed.url, {
      method: 'PUT',
      headers: signed.headers,
      body: new Uint8Array(data),
    });

    if (!res.ok) {
      throw new Error(`Failed uploading ${relPath}: HTTP ${res.status}`);
    }

    await col.updateOne(
      { _id: doc._id },
      { $set: { storage_driver: 's3', updated_at: new Date() } },
    );
    migrated++;
  }

  console.log(
    `[migrate-uploads-to-s3] Complete: scanned=${scanned}, ${dryRun ? 'would_migrate' : 'migrated'}=${migrated}, missing=${missing}`,
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('[migrate-uploads-to-s3] Fatal error:', err);
  process.exit(1);
});
