export interface CategoryEntity {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  depth: number;
  defaultTeamId: string | null;
  position: number;
  isActive: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
