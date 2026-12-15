import { contactErasureResponseSchema, retentionRunResultSchema } from './privacy.schema';

describe('privacy.schema (S3.6)', () => {
  it('validates contact erasure and retention result payloads strictly', () => {
    expect(
      contactErasureResponseSchema.safeParse({
        contact_id: '507f1f77bcf86cd799439011',
        tickets_affected: 2,
        messages_redacted: 5,
        attachments_removed: 1,
        csat_comments_redacted: 1,
        erased_at: '2026-12-15T03:00:00.000Z',
      }).success,
    ).toBe(true);

    expect(
      retentionRunResultSchema.safeParse({
        ran_at: '2026-12-15T03:00:00.000Z',
        tickets_redacted: 1,
        messages_redacted: 3,
        attachments_removed: 0,
        anonymous_contacts_purged: 4,
        notifications_purged: 10,
        automation_runs_purged: 2,
      }).success,
    ).toBe(true);
  });
});
