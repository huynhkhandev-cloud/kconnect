import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { SavedViewFiltersDto, SavedViewScope } from '@kconnect/shared';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type SavedViewDocument = HydratedDocument<SavedView>;

@Schema({
  collection: 'saved_views',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class SavedView {
  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, enum: ['personal', 'team', 'global'], default: 'personal' })
  scope!: SavedViewScope;

  @Prop({ type: Types.ObjectId, default: null })
  owner_id!: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, default: null })
  team_id!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  filters!: SavedViewFiltersDto;

  @Prop({ type: Number, default: 0 })
  position!: number;

  created_at!: Date;
  updated_at!: Date;
}

export const SavedViewSchema = SchemaFactory.createForClass(SavedView);

SavedViewSchema.index(
  { workspace_id: 1, scope: 1, owner_id: 1, position: 1 },
  { name: 'idx_ws_saved_views_scope_owner' },
);
SavedViewSchema.index(
  { workspace_id: 1, scope: 1, team_id: 1, position: 1 },
  { name: 'idx_ws_saved_views_scope_team' },
);
