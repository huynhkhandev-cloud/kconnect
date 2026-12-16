import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BusinessHoursDocument = HydratedDocument<BusinessHours>;

@Schema({ _id: false })
export class BusinessHoursIntervalSubdoc {
  @Prop({ type: String, required: true })
  start!: string;

  @Prop({ type: String, required: true })
  end!: string;
}

@Schema({ _id: false })
export class BusinessHoursDaySubdoc {
  @Prop({ type: Number, required: true })
  day!: number;

  @Prop({ type: [BusinessHoursIntervalSubdoc], default: [] })
  intervals!: BusinessHoursIntervalSubdoc[];
}

@Schema({ _id: false })
export class BusinessHoursHolidaySubdoc {
  @Prop({ type: String, required: true })
  date!: string;

  @Prop({ type: String, required: true })
  name!: string;
}

@Schema({
  collection: 'business_hours',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: 'version',
})
export class BusinessHours {
  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, required: true, trim: true })
  time_zone!: string;

  @Prop({ type: [BusinessHoursDaySubdoc], default: [] })
  weekly_schedule!: BusinessHoursDaySubdoc[];

  @Prop({ type: [BusinessHoursHolidaySubdoc], default: [] })
  holidays!: BusinessHoursHolidaySubdoc[];

  @Prop({ type: Boolean, default: false })
  is_default!: boolean;

  created_at!: Date;
  updated_at!: Date;
}

export const BusinessHoursSchema = SchemaFactory.createForClass(BusinessHours);

BusinessHoursSchema.index(
  { workspace_id: 1, name: 1 },
  { name: 'uq_ws_business_hours_name', unique: true, collation: { locale: 'en', strength: 2 } },
);
