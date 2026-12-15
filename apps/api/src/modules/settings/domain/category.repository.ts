import type { CategoryEntity } from './category.entity';

export const CATEGORY_REPOSITORY = Symbol('CATEGORY_REPOSITORY');

export interface CreateCategoryData {
  name: string;
  slug: string;
  parentId: string | null;
  depth: number;
  defaultTeamId: string | null;
  position: number;
  isActive: boolean;
}

export interface UpdateCategoryData {
  name?: string;
  slug?: string;
  parentId?: string | null;
  depth?: number;
  defaultTeamId?: string | null;
  position?: number;
  isActive?: boolean;
}

export interface CategoryRepository {
  findAll(includeInactive?: boolean): Promise<CategoryEntity[]>;
  findById(id: string): Promise<CategoryEntity | null>;
  findByParentAndSlug(parentId: string | null, slug: string): Promise<CategoryEntity | null>;
  findChildren(parentId: string): Promise<CategoryEntity[]>;
  create(data: CreateCategoryData): Promise<CategoryEntity>;
  update(id: string, patch: UpdateCategoryData): Promise<CategoryEntity | null>;
  bulkUpdateHierarchy(
    updates: Array<{ id: string; parentId: string | null; depth: number; position: number }>,
  ): Promise<void>;
  softDelete(id: string, deletedAt: Date): Promise<boolean>;
}
