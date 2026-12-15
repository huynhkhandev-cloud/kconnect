import { reportExportQuerySchema, reportQuerySchema } from './reports.schema';

describe('reports.schema (S3.4)', () => {
  it('accepts YYYY-MM-DD and ISO datetime filters and rejects inverted or >366d ranges', () => {
    expect(
      reportQuerySchema.safeParse({
        from: '2026-11-01',
        to: '2026-12-01',
        team_id: '507f1f77bcf86cd799439011',
      }).success,
    ).toBe(true);

    expect(
      reportQuerySchema.safeParse({
        from: '2026-12-10T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      }).success,
    ).toBe(false);

    expect(
      reportQuerySchema.safeParse({
        from: '2025-01-01',
        to: '2026-12-31',
      }).success,
    ).toBe(false);
  });

  it('validates export query report name and defaults format to csv', () => {
    const parsed = reportExportQuerySchema.parse({ report: 'agents' });
    expect(parsed.report).toBe('agents');
    expect(parsed.format).toBe('csv');
    expect(reportExportQuerySchema.safeParse({ report: 'unknown' }).success).toBe(false);
  });
});
