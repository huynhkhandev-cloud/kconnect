import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ _id: false })
export class RoundRobinCursorDocument {
  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  last_user_id!: Types.ObjectId | null;

  @Prop({ type: Date, default: () => new Date() })
  updated_at!: Date;
}

@Schema({
  collection: 'teams',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class TeamDocument {
  _id!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: '' })
  description!: string;

  @Prop({
    type: String,
    enum: ['manual', 'round_robin', 'least_loaded', 'skill_based'],
    default: 'manual',
  })
  assignment_strategy!: 'manual' | 'round_robin' | 'least_loaded' | 'skill_based';

  @Prop({ type: Boolean, default: false })
  is_sticky_assignment!: boolean;

  @Prop({
    type: String,
    enum: ['queue', 'assign_anyway', 'fallback_team'],
    default: 'queue',
  })
  no_agent_behavior!: 'queue' | 'assign_anyway' | 'fallback_team';

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'teams' })
  fallback_team_id!: Types.ObjectId | null;

  @Prop({ type: Number, default: 10, min: 1 })
  fallback_after_minutes!: number;

  @Prop({ type: Boolean, default: false })
  allow_after_hours_assignment!: boolean;

  @Prop({
    type: String,
    enum: ['keep', 'return_to_queue', 'redistribute'],
    default: 'keep',
  })
  agent_unavailable_policy!: 'keep' | 'return_to_queue' | 'redistribute';

  @Prop({ type: Number, default: 5, min: 1 })
  queue_notify_after_minutes!: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null, ref: 'business_hours' })
  business_hours_id!: Types.ObjectId | null;

  @Prop({
    type: RoundRobinCursorDocument,
    default: () => ({ last_user_id: null, updated_at: new Date() }),
  })
  round_robin_cursor!: RoundRobinCursorDocument;

  @Prop({ type: Boolean, default: true })
  is_active!: boolean;

  @Prop({ type: Date, default: null })
  deleted_at!: Date | null;

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedTeamDocument = HydratedDocument<TeamDocument>;

export const TeamSchema = SchemaFactory.createForClass(TeamDocument);

TeamSchema.index(
  { workspace_id: 1, name: 1 },
  {
    name: 'uq_ws_teams_name',
    unique: true,
    collation: { locale: 'en', strength: 2 },
    partialFilterExpression: { deleted_at: null },
  },
);
TeamSchema.index({ is_active: 1 }, { name: 'idx_teams_is_active' });
