import { auditLogResponseSchema, listAuditLogsQuerySchema } from './audit.schema';

describe('NFR-SEC / T1.13.2 audit log shared schemas', () => {
  it('validates audit log queries and response shapes strictly', () => {
    const id = '6571a1f2c3d4e5f607182930';
    const q = listAuditLogsQuerySchema.parse({
      actor_id: id,
      entity_type: 'user',
      action: 'user.role_changed',
      limit: '25',
    });
    expect(q.limit).toBe(25);
    expect(q.entity_type).toBe('user');

    const row = auditLogResponseSchema.parse({
      id,
      actor_type: 'user',
      actor_id: id,
      action: 'user.role_changed',
      entity_type: 'user',
      entity_id: id,
      changes: { before: { role: 'agent' }, after: { role: 'manager' } },
      ip: '127.0.0.1',
      user_agent: 'Mozilla/5.0',
      request_id: 'req-123',
      created_at: '2026-12-15T01:00:00.000Z',
    });
    expect(row.action).toBe('user.role_changed');
  });
});
