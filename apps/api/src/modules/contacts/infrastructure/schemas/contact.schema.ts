import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ _id: false })
export class ContactContextDocument {
  @Prop({ type: String, default: null })
  page_url!: string | null;

  @Prop({ type: String, default: null })
  referrer!: string | null;

  @Prop({ type: String, default: null })
  user_agent!: string | null;

  @Prop({ type: String, default: null })
  ip_hash!: string | null;

  @Prop({ type: String, default: null })
  country!: string | null;

  @Prop({
    type: String,
    enum: ['desktop', 'mobile', 'tablet', 'bot', 'unknown'],
    default: 'unknown',
  })
  device_type!: 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown';
}

@Schema({
  collection: 'contacts',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class ContactDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, default: null, trim: true })
  external_id!: string | null;

  @Prop({ type: String, default: null, trim: true })
  name!: string | null;

  @Prop({ type: String, default: null, trim: true, lowercase: true })
  email!: string | null;

  @Prop({ type: String, default: null, trim: true })
  phone!: string | null;

  @Prop({ type: String, default: null })
  avatar_url!: string | null;

  @Prop({ type: [String], default: () => [] })
  visitor_ids!: string[];

  @Prop({ type: Boolean, default: false })
  is_identity_verified!: boolean;

  @Prop({ type: String, default: null })
  locale!: string | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  custom_fields!: Record<string, unknown>;

  @Prop({ type: [MongooseSchema.Types.ObjectId], default: () => [] })
  tag_ids!: Types.ObjectId[];

  @Prop({ type: String, default: '' })
  notes!: string;

  @Prop({ type: Date, default: () => new Date() })
  last_seen_at!: Date;

  @Prop({
    type: ContactContextDocument,
    default: () => ({
      page_url: null,
      referrer: null,
      user_agent: null,
      ip_hash: null,
      country: null,
      device_type: 'unknown',
    }),
  })
  last_context!: ContactContextDocument;

  @Prop({ type: Number, default: 0, min: 0 })
  ticket_count!: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'users' })
  last_agent_id!: Types.ObjectId | null;

  @Prop({ type: Boolean, default: false })
  is_blocked!: boolean;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'contacts' })
  merged_into_contact_id!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedContactDocument = HydratedDocument<ContactDocument>;

export const ContactSchema = SchemaFactory.createForClass(ContactDocument);

ContactSchema.index({ visitor_ids: 1 }, { name: 'idx_contacts_visitor_ids' });
ContactSchema.index(
  { workspace_id: 1, external_id: 1 },
  {
    name: 'uq_ws_contacts_external_id',
    unique: true,
    partialFilterExpression: {
      external_id: { $type: 'string' },
      deleted_at: null,
    },
  },
);
ContactSchema.index(
  { external_id: 1, deleted_at: 1 },
  { name: 'idx_contacts_external_id_deleted_at' },
);
ContactSchema.index({ email: 1 }, { name: 'idx_contacts_email' });
ContactSchema.index({ name: 'text', email: 'text' }, { name: 'idx_contacts_name_email_text' });
