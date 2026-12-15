import type { CustomFieldEntityType } from '@kconnect/shared';

export const CUSTOM_FIELD_VALIDATOR = Symbol('CUSTOM_FIELD_VALIDATOR');

export interface CustomFieldValidatorPort {
  validateAndSanitize(input: {
    entity: CustomFieldEntityType;
    values: Record<string, unknown>;
    mode: 'create' | 'update' | 'resolve';
    touchedKeys?: readonly string[];
    stripUnknownKeys?: boolean;
  }): Promise<Record<string, unknown>>;
}
