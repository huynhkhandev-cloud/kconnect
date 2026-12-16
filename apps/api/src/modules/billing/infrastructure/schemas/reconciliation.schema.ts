import { Schema } from 'mongoose';

export const PollCursorSchema = new Schema(
  {
    _id: String,
    key: String,
    value: Date,
  },
  { collection: 'platform_settings', versionKey: false },
);

export const DailyReportSchema = new Schema(
  {
    _id: String,
    date: String,
    bank_inflow_total: Number,
    bank_inflow_count: Number,
    matched_invoice_total: Number,
    matched_invoice_count: Number,
    unmatched_tx_count: Number,
    unmatched_tx_total: Number,
    overpaid_credited_total: Number,
    discrepancy_vnd: Number,
  },
  { collection: 'sepay_daily_reports', versionKey: false },
);
