export interface TagEntity {
  id: string;
  name: string;
  slug: string;
  color: string;
  isActive: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
