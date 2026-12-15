import {
  ALLOWED_FILE_EXTENSIONS,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_BYTES,
  attachmentResponseSchema,
  fileIdParamSchema,
} from './files.schema';

describe('FR-TKT-006 files shared schemas', () => {
  it('excludes svg and html from the allowed extensions list', () => {
    const extList: readonly string[] = ALLOWED_FILE_EXTENSIONS;
    expect(extList).toContain('png');
    expect(extList).toContain('pdf');
    expect(extList).not.toContain('svg');
    expect(extList).not.toContain('html');
    expect(extList).not.toContain('htm');
    expect(MAX_ATTACHMENT_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_ATTACHMENTS_PER_MESSAGE).toBe(5);
  });

  it('validates file id params and attachment responses strictly', () => {
    const validId = '6571a1f2c3d4e5f607182930';
    expect(fileIdParamSchema.parse({ id: validId })).toEqual({ id: validId });
    expect(() => fileIdParamSchema.parse({ id: 'invalid' })).toThrow();

    const parsed = attachmentResponseSchema.parse({
      id: validId,
      ticket_id: null,
      message_id: null,
      original_name: 'screenshot.png',
      mime_type: 'image/png',
      size_bytes: 1234,
      is_scanned: false,
      uploaded_by_type: 'user',
      uploaded_by_id: validId,
      created_at: '2026-12-14T10:00:00.000Z',
    });
    expect(parsed.original_name).toBe('screenshot.png');
    expect(() =>
      attachmentResponseSchema.parse({
        ...parsed,
        storage_path: '/etc/passwd',
      }),
    ).toThrow();
  });
});
