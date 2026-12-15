import { sanitizeDisplayFilename, validateUploadedFile } from './file-validation.util';

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PDF_BYTES = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const ZIP_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);

describe('FR-TKT-006 / T1.7.5 file-validation magic bytes and anti-spoofing', () => {
  it('accepts valid PNG, JPEG, PDF, DOCX (ZIP), and plain text files', () => {
    const png = validateUploadedFile('screenshot.png', PNG_BYTES);
    expect(png).toEqual({
      extension: 'png',
      detectedMime: 'image/png',
      sanitizedOriginalName: 'screenshot.png',
      isImage: true,
    });

    const jpg = validateUploadedFile('photo.JPEG', JPEG_BYTES);
    expect(jpg?.detectedMime).toBe('image/jpeg');
    expect(jpg?.isImage).toBe(true);

    const pdf = validateUploadedFile('invoice.pdf', PDF_BYTES);
    expect(pdf?.detectedMime).toBe('application/pdf');
    expect(pdf?.isImage).toBe(false);

    const docx = validateUploadedFile('spec.docx', ZIP_BYTES);
    expect(docx?.detectedMime).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );

    const txt = validateUploadedFile('notes.txt', Buffer.from('Hello support team\nOrder #42'));
    expect(txt?.detectedMime).toBe('text/plain');
  });

  it('rejects SVG, HTML, spoofed MIME/extension mismatches, and dangerous double extensions', () => {
    expect(
      validateUploadedFile('xss.svg', Buffer.from('<svg onload="alert(1)"></svg>')),
    ).toBeNull();
    expect(
      validateUploadedFile('page.html', Buffer.from('<!doctype html><script>alert(1)</script>')),
    ).toBeNull();
    // Spoofed extension: PDF bytes named .png
    expect(validateUploadedFile('fake.png', PDF_BYTES)).toBeNull();
    // Spoofed extension: HTML disguised as .txt
    expect(
      validateUploadedFile('fake.txt', Buffer.from('<!doctype html><html><body>hi</body></html>')),
    ).toBeNull();
    expect(
      validateUploadedFile('fake.csv', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBeNull();
    // Dangerous double extensions
    expect(validateUploadedFile('avatar.svg.png', PNG_BYTES)).toBeNull();
    expect(validateUploadedFile('exploit.php.jpg', JPEG_BYTES)).toBeNull();
    expect(validateUploadedFile('script.html.txt', Buffer.from('plain text'))).toBeNull();
    // Empty file
    expect(validateUploadedFile('empty.txt', Buffer.alloc(0))).toBeNull();
  });

  it('sanitizes path traversal and control characters out of display filenames', () => {
    expect(sanitizeDisplayFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeDisplayFilename('C:\\fakepath\\my"report\r\n.pdf')).toBe('myreport.pdf');
  });
});
