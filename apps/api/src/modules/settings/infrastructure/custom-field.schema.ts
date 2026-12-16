import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { CustomFieldEntityType, CustomFieldType } from '@kconnect/shared';
import { HydratedDocument } from 'mongoose';

export type CustomFieldDefinitionDocument = HydratedDocument<CustomFieldDefinition>;

@Schema({
  collection: 'custom_field_definitions',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class CustomFieldDefinition {
  @Prop({ type: String, required: true, enum: ['contact', 'ticket'] })
  entity!: CustomFieldEntityType;

  @Prop({ type: String, required: true, trim: true })
  key!: string;

  @Prop({ type: String, required: true, trim: true })
  label!: string;

  @Prop({
    type: String,
    required: true,
    enum: ['text', 'number', 'select', 'multi_select', 'date', 'boolean'],
  })
  type!: CustomFieldType;

  @Prop({ type: [String], default: [] })
  options!: string[];

  @Prop({ type: Boolean, default: false })
  is_required!: boolean;

  @Prop({ type: Boolean, default: false })
  is_required_on_resolve!: boolean;

  @Prop({ type: Number, default: 0 })
  position!: number;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
}

export const CustomFieldDefinitionSchema = SchemaFactory.createForClass(CustomFieldDefinition);

CustomFieldDefinitionSchema.index(
  { workspace_id: 1, entity: 1, key: 1 },
  {
    name: 'uq_ws_custom_field_definitions_entity_key',
    unique: true,
    partialFilterExpression: { deleted_at: null },
  },
);
