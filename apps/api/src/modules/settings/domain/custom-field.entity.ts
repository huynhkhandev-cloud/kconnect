import type { CustomFieldEntityType, CustomFieldType } from '@kconnect/shared';

export interface CustomFieldDefinitionEntity {
  id: string;
  entity: CustomFieldEntityType;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  isRequired: boolean;
  isRequiredOnResolve: boolean;
  position: number;
  isActive: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
