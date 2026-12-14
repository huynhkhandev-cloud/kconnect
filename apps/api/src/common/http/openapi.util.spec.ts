import { buildOpenApiDocument } from './openapi.util';

describe('T0.4.4 OpenAPI 3.1 generation from Zod schemas', () => {
  it('generates a valid OpenAPI 3.1 document with system endpoints', () => {
    const doc = buildOpenApiDocument();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('KConnect API');
    expect(doc.paths?.['/api/v1/health']).toBeDefined();
    expect(doc.paths?.['/api/v1/ready']).toBeDefined();
    expect(doc.paths?.['/api/v1/version']).toBeDefined();
    expect(doc.components?.schemas?.ErrorEnvelope).toBeDefined();
  });
});
