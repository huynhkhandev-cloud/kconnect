import type { CustomFieldEntityType, CustomFieldType } from '@kconnect/shared';
import type { CustomFieldDefinitionEntity } from './custom-field.entity';

export const CUSTOM_FIELD_REPOSITORY = Symbol('CUSTOM_FIELD_REPOSITORY');

export interface CreateCustomFieldData {
  entity: CustomFieldEntityType;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  isRequired: boolean;
  isRequiredOnResolve: boolean;
  position: number;
  isActive: boolean;
}

export interface UpdateCustomFieldData {
  label?: string;
  options?: string[];
  isRequired?: boolean;
  isRequiredOnResolve?: boolean;
  position?: number;
  isActive?: boolean;
}

export interface CustomFieldRepository {
  findAll(filter?: {
    entity?: CustomFieldEntityType;
    includeInactive?: boolean;
  }): Promise<CustomFieldDefinitionEntity[]>;
  findById(id: string): Promise<CustomFieldDefinitionEntity | null>;
  findByEntityAndKey(
    entity: CustomFieldEntityType,
    key: string,
  ): Promise<CustomFieldDefinitionEntity | null>;
  create(data: CreateCustomFieldData): Promise<CustomFieldDefinitionEntity>;
  update(id: string, patch: UpdateCustomFieldData): Promise<CustomFieldDefinitionEntity | null>;
  softDelete(id: string, deletedAt: Date): Promise<boolean>;
}
