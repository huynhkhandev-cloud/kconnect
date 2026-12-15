import type { CannedResponseScope } from '@kconnect/shared';
import type { CannedResponseEntity } from './canned-response.entity';

export const CANNED_RESPONSE_REPOSITORY = Symbol('CANNED_RESPONSE_REPOSITORY');

export interface CreateCannedResponseInput {
  shortcut: string;
  title: string;
  content: string;
  scope: CannedResponseScope;
  teamId: string | null;
  ownerId: string | null;
  ownerKey: string;
  isActive: boolean;
}

export interface UpdateCannedResponseInput {
  shortcut?: string;
  title?: string;
  content?: string;
  isActive?: boolean;
}

export interface ListCannedResponsesFilter {
  scope?: CannedResponseScope;
  teamId?: string;
  q?: string;
  includeInactive?: boolean;
  allowedTeamIds: string[] | 'all';
  ownerUserId: string;
}

export interface CannedResponseRepository {
  create(input: CreateCannedResponseInput): Promise<CannedResponseEntity>;
  findById(id: string): Promise<CannedResponseEntity | null>;
  listVisible(filter: ListCannedResponsesFilter): Promise<CannedResponseEntity[]>;
  update(id: string, patch: UpdateCannedResponseInput): Promise<CannedResponseEntity | null>;
  delete(id: string): Promise<boolean>;
}
