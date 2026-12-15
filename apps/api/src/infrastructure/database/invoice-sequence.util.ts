import type { Connection } from 'mongoose';

const fallbackSequences = new Map<string, number>();

/**
 * Generates platform-unique sequential invoice numbers `INV-YYYYMM-NNNNNN` (docs/19 §4).
 */
export async function nextInvoiceNumberFromDb(connection: Connection, now: Date): Promise<string> {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const counterId = `invoice_seq:${ym}`;
  let seq: number;

  if (connection.db) {
    const countersCol = connection.db.collection<{ _id: string; seq: number }>('counters');
    const result = await countersCol.findOneAndUpdate(
      { _id: counterId },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    );
    seq = result?.seq ?? 1;
  } else {
    seq = (fallbackSequences.get(counterId) ?? 0) + 1;
    fallbackSequences.set(counterId, seq);
  }

  return `INV-${ym}-${String(seq).padStart(6, '0')}`;
}
