import type { SavedViewFiltersDto, SavedViewScope } from '@kconnect/shared';

export interface SavedViewEntity {
  id: string;
  name: string;
  scope: SavedViewScope;
  ownerId: string | null;
  teamId: string | null;
  filters: SavedViewFiltersDto;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}
