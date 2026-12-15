import type { TagEntity } from './tag.entity';

export const TAG_REPOSITORY = Symbol('TAG_REPOSITORY');

export interface CreateTagData {
  name: string;
  slug: string;
  color: string;
  isActive: boolean;
}

export interface UpdateTagData {
  name?: string;
  slug?: string;
  color?: string;
  isActive?: boolean;
}

export interface TagRepository {
  findAll(filter?: { q?: string; includeInactive?: boolean }): Promise<TagEntity[]>;
  findById(id: string): Promise<TagEntity | null>;
  findByIds(ids: string[]): Promise<TagEntity[]>;
  findBySlug(slug: string): Promise<TagEntity | null>;
  create(data: CreateTagData): Promise<TagEntity>;
  update(id: string, patch: UpdateTagData): Promise<TagEntity | null>;
  softDelete(id: string, deletedAt: Date): Promise<boolean>;
}
