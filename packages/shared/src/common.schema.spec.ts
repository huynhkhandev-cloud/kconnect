import {
  createCursorListEnvelopeSchema,
  createPageListEnvelopeSchema,
  createSuccessEnvelopeSchema,
  errorEnvelopeSchema,
  healthResponseSchema,
  objectIdSchema,
} from './common.schema';

describe('NFR-MNT-005 shared contract schemas', () => {
  it('validates 24-char hex ObjectId strings and rejects invalid ones', () => {
    expect(objectIdSchema.safeParse('6571a1f2c3d4e5f607182930').success).toBe(true);
    expect(objectIdSchema.safeParse('not-an-object-id').success).toBe(false);
  });

  it('validates strict success, list, and error envelopes', () => {
    const healthEnvelope = createSuccessEnvelopeSchema(healthResponseSchema);
    expect(
      healthEnvelope.safeParse({
        success: true,
        data: { status: 'ok' },
        error: null,
        meta: { request_id: '01HZTEST' },
      }).success,
    ).toBe(true);

    expect(
      healthEnvelope.safeParse({
        success: true,
        data: { status: 'ok', extra: 1 },
        error: null,
        meta: { request_id: '01HZTEST' },
      }).success,
    ).toBe(false);

    const pageList = createPageListEnvelopeSchema(healthResponseSchema);
    expect(
      pageList.safeParse({
        success: true,
        data: [{ status: 'ok' }],
        error: null,
        meta: { request_id: '01HZTEST', page: 1, limit: 20, total: 1 },
      }).success,
    ).toBe(true);

    const cursorList = createCursorListEnvelopeSchema(healthResponseSchema);
    expect(
      cursorList.safeParse({
        success: true,
        data: [],
        error: null,
        meta: { request_id: '01HZTEST', limit: 25, next_cursor: null, has_more: false },
      }).success,
    ).toBe(true);

    expect(
      errorEnvelopeSchema.safeParse({
        success: false,
        data: null,
        error: {
          code: 'validation_failed',
          message: 'Invalid request',
          details: [{ field: 'priority', issue: 'required' }],
        },
        meta: { request_id: '01HZTEST' },
      }).success,
    ).toBe(true);
  });
});
