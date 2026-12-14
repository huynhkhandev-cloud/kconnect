import { z } from 'zod';
import { AppError } from '../errors/app-error.util';
import { ZodValidationPipe } from './zod-validation.pipe';

describe('T0.4.4 ZodValidationPipe', () => {
  const sampleSchema = z
    .object({
      subject: z.string().min(3),
      priority: z.enum(['low', 'normal', 'high', 'urgent']),
    })
    .strict();

  const pipe = new ZodValidationPipe(sampleSchema);

  it('returns parsed data for valid payloads', () => {
    const result = pipe.transform({ subject: 'Billing help', priority: 'high' });
    expect(result).toEqual({ subject: 'Billing help', priority: 'high' });
  });

  it('rejects invalid fields with field-level details', () => {
    let caught: unknown;
    try {
      pipe.transform({ subject: 'a', priority: 'critical' });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    const appError = caught as AppError;
    expect(appError.code).toBe('validation_failed');
    expect(appError.statusCode).toBe(400);
    expect(appError.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'subject' }),
        expect.objectContaining({ field: 'priority' }),
      ]),
    );
  });

  it('rejects unknown keys on strict schemas with field details', () => {
    let caught: unknown;
    try {
      pipe.transform({ subject: 'Billing help', priority: 'normal', extra_key: 'bad' });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    const appError = caught as AppError;
    expect(appError.code).toBe('validation_failed');
    expect(appError.details).toEqual([
      { field: 'extra_key', issue: 'unknown field is not allowed' },
    ]);
  });
});
