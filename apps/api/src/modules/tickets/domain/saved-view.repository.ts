import type { SavedViewFiltersDto, SavedViewScope } from '@kconnect/shared';
import type { SavedViewEntity } from './saved-view.entity';

export const SAVED_VIEW_REPOSITORY = Symbol('SAVED_VIEW_REPOSITORY');

export interface CreateSavedViewData {
  name: string;
  scope: SavedViewScope;
  ownerId: string | null;
  teamId: string | null;
  filters: SavedViewFiltersDto;
  position: number;
}

export interface UpdateSavedViewData {
  name?: string;
  filters?: SavedViewFiltersDto;
  position?: number;
}

export interface SavedViewRepository {
  findVisibleForUser(
    userId: string,
    teamIds: string[],
    includeAll?: boolean,
  ): Promise<SavedViewEntity[]>;
  findById(id: string): Promise<SavedViewEntity | null>;
  create(data: CreateSavedViewData): Promise<SavedViewEntity>;
  update(id: string, patch: UpdateSavedViewData): Promise<SavedViewEntity | null>;
  delete(id: string): Promise<boolean>;
}
