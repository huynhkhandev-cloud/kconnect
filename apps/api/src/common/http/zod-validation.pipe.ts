import { Injectable, PipeTransform } from '@nestjs/common';
import type { ApiErrorDetail } from '@kconnect/shared';
import type { z } from 'zod';
import { AppError } from '../errors/app-error.util';

function formatZodIssues(issues: z.core.$ZodIssue[]): ApiErrorDetail[] {
  const details: ApiErrorDetail[] = [];

  for (const issue of issues) {
    const basePath = issue.path.map(String).join('.');

    if (issue.code === 'unrecognized_keys' && 'keys' in issue && Array.isArray(issue.keys)) {
      for (const unknownKey of issue.keys) {
        const keyStr = String(unknownKey);
        details.push({
          field: basePath ? `${basePath}.${keyStr}` : keyStr,
          issue: 'unknown field is not allowed',
        });
      }
      continue;
    }

    details.push({
      ...(basePath ? { field: basePath } : {}),
      issue: issue.message,
    });
  }

  return details;
}

/**
 * Validates HTTP body, query, or params against a Zod schema and throws typed AppError('validation_failed').
 */
@Injectable()
export class ZodValidationPipe<TOutput = unknown> implements PipeTransform<unknown, TOutput> {
  constructor(private readonly schema: z.ZodType<TOutput>) {}

  transform(value: unknown): TOutput {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) {
      throw new AppError(
        'validation_failed',
        'Invalid request',
        formatZodIssues(parsed.error.issues),
      );
    }
    return parsed.data;
  }
}
