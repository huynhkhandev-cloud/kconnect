import { randomUUID } from 'node:crypto';
import { AppError } from '../errors/app-error.util';
import { TenantContext } from '../tenancy/tenant-context.util';
import type { PutStorageFileInput } from './storage.port';

export function createStoragePath(input: PutStorageFileInput) {
  const extension = input.extension.replace(/^\./, '').toLowerCase();
  if (!/^[a-z0-9]{1,10}$/.test(extension))
    throw new AppError('invalid_file_type', 'Invalid file extension');
  const workspaceId = TenantContext.get()?.workspaceId;
  if (workspaceId !== undefined && !/^[a-f0-9]{24}$/i.test(workspaceId)) {
    throw new AppError('validation_failed', 'Invalid workspace identifier');
  }
  const now = input.now ?? new Date();
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const storedName = randomUUID() + '.' + extension;
  const relativePath = [workspaceId, year, month, storedName].filter(Boolean).join('/');
  return { storedName, relativePath };
}

export function workspaceStoragePrefix() {
  const tenant = TenantContext.require();
  if (tenant.source !== 'job' || !/^[a-f0-9]{24}$/i.test(tenant.workspaceId)) {
    throw new AppError('forbidden', 'Storage cleanup requires a workspace job');
  }
  return tenant.workspaceId + '/';
}
