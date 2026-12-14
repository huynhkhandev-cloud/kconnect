import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSchemaSource } from '../../../scripts/check-schema-naming.mjs';

test('NFR-MNT-005 schema naming check accepts valid snake_case plural schema and opaque maps', () => {
  const validSchema = `
    @Schema({
      collection: 'ticket_messages',
      timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
      versionKey: 'version',
    })
    export class TicketMessageDocument {
      @Prop({ required: true })
      ticket_id: string;

      @Prop({ default: false })
      is_internal: boolean;

      @Prop({ type: Object, default: {} })
      metadata: Record<string, unknown>;

      @Prop({ type: Object, default: {} })
      custom_fields: Record<string, unknown>;
    }

    @Schema({ _id: false })
    export class SourceMetaSubSchema {
      @Prop()
      page_url: string;
    }
  `;

  const errors = checkSchemaSource(validSchema, 'ticket-message.schema.ts');
  assert.deepEqual(errors, []);
});

test('NFR-MNT-005 schema naming check rejects camelCase fields, singular collections, and missing versionKey/timestamps', () => {
  const badSchema = `
    @Schema({
      collection: 'ticket',
      timestamps: true,
    })
    export class BadTicketDocument {
      @Prop({ required: true })
      assignedAt: Date;

      @Prop({ required: true })
      userId: string;
    }
  `;

  const errors = checkSchemaSource(badSchema, 'bad-ticket.schema.ts');
  assert.ok(
    errors.some((e) => e.message.includes('Collection "ticket" must be snake_case plural')),
    `expected singular collection error, got: ${JSON.stringify(errors)}`,
  );
  assert.ok(
    errors.some((e) => e.message.includes("versionKey: 'version'")),
    `expected versionKey error, got: ${JSON.stringify(errors)}`,
  );
  assert.ok(
    errors.some((e) => e.message.includes('timestamps')),
    `expected timestamps mapping error, got: ${JSON.stringify(errors)}`,
  );
  assert.ok(
    errors.some((e) => e.message.includes('Schema field "assignedAt" must be snake_case')),
    `expected camelCase field assignedAt error, got: ${JSON.stringify(errors)}`,
  );
  assert.ok(
    errors.some((e) => e.message.includes('Schema field "userId" must be snake_case')),
    `expected camelCase field userId error, got: ${JSON.stringify(errors)}`,
  );
});
