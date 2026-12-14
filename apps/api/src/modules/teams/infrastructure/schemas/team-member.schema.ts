import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'team_members',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class TeamMemberDocument {
  _id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'teams' })
  team_id!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'users' })
  user_id!: Types.ObjectId;

  @Prop({ type: String, enum: ['member', 'lead'], default: 'member' })
  role!: 'member' | 'lead';

  created_at!: Date;
  updated_at!: Date;
  version!: number;
}

export type HydratedTeamMemberDocument = HydratedDocument<TeamMemberDocument>;

export const TeamMemberSchema = SchemaFactory.createForClass(TeamMemberDocument);

TeamMemberSchema.index(
  { team_id: 1, user_id: 1 },
  { name: 'uq_team_members_team_id_user_id', unique: true },
);
TeamMemberSchema.index({ user_id: 1 }, { name: 'idx_team_members_user_id' });
