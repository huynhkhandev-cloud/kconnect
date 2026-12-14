import { OBJECT_ID_REGEX } from '@kconnect/shared';
import { Types } from 'mongoose';
import { AppError } from '../../common/errors/app-error.util';

export function isValidObjectId(value: string): boolean {
  return OBJECT_ID_REGEX.test(value) && Types.ObjectId.isValid(value);
}

export function toObjectId(value: string, fieldName = 'id'): Types.ObjectId {
  if (!isValidObjectId(value)) {
    throw new AppError('validation_failed', 'Invalid identifier', [
      { field: fieldName, issue: 'must be a valid 24-character hex ObjectId' },
    ]);
  }
  return new Types.ObjectId(value);
}

export function toHexId(value: Types.ObjectId | string): string {
  return typeof value === 'string' ? value : value.toHexString();
}
