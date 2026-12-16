import { Injectable, Logger } from '@nestjs/common';
import { sepayWebhookPayloadSchema, type SepayWebhookPayload } from '@kconnect/shared';
import { AppConfigService } from '../../../../common/config/app-config.service';
import type { SepayApiClientPort } from '../../domain/invoicing.repository';

interface SepayUserApiTransaction {
  id: string | number;
  bank_brand_name?: string;
  gateway?: string;
  transaction_date?: string;
  transactionDate?: string;
  account_number?: string;
  accountNumber?: string;
  sub_account?: string | null;
  code?: string | null;
  transaction_content?: string;
  content?: string;
  amount_in?: string | number;
  amount_out?: string | number;
  accumulated?: string | number;
  reference_number?: string | null;
}

/**
 * Fetches recent bank transactions from SePay's User API for fallback reconciliation
 * (`GET https://my.sepay.vn/userapi/transactions/list`, verified against docs.sepay.vn).
 */
@Injectable()
export class SepayHttpAdapter implements SepayApiClientPort {
  private readonly logger = new Logger(SepayHttpAdapter.name);

  constructor(private readonly config: AppConfigService) {}

  async fetchTransactions(params: {
    accountNumber?: string;
    sinceDate: Date;
    untilDate?: Date;
    limit?: number;
  }): Promise<SepayWebhookPayload[]> {
    const token = this.config.get('SEPAY_API_TOKEN');
    if (!token) {
      throw new Error('Missing SePay reconciliation token');
    }

    const baseUrl = this.config.get('SEPAY_API_BASE_URL').replace(/\/+$/, '');
    const url = new URL(`${baseUrl}/transactions/list`);
    const until = params.untilDate ?? new Date();
    const format = (date: Date) =>
      new Date(date.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
    const limit = params.limit ?? 5000;
    url.searchParams.set('transaction_date_min', format(params.sinceDate));
    url.searchParams.set('transaction_date_max', format(until));
    url.searchParams.set('limit', String(limit));
    if (params.accountNumber) {
      url.searchParams.set('account_number', params.accountNumber);
    }

    const response = await fetch(url.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      this.logger.warn(
        { status: response.status },
        'SePay reconciliation API returned non-200 response',
      );
      throw new Error(`SePay reconciliation failed with HTTP ${response.status}`);
    }

    const body = (await response.json()) as { transactions?: SepayUserApiTransaction[] };
    if (!Array.isArray(body.transactions)) {
      throw new Error('SePay reconciliation response has no transaction list');
    }
    const rows = body.transactions;
    // The v1 list is newest-first and caps results. Split full windows, keeping
    // their shared boundary so transactions in the same second cannot be lost.
    if (rows.length >= limit) {
      const from = Math.floor(params.sinceDate.getTime() / 1000);
      const to = Math.floor(until.getTime() / 1000);
      if (to - from < 2) throw new Error('SePay result limit reached within one second');
      const middle = new Date(Math.floor((from + to) / 2) * 1000);
      const older = await this.fetchTransactions({ ...params, untilDate: middle });
      const newer = await this.fetchTransactions({
        ...params,
        sinceDate: middle,
        untilDate: until,
      });
      return [...new Map([...older, ...newer].map((row) => [row.id, row])).values()];
    }
    const normalized: SepayWebhookPayload[] = [];

    for (const row of rows) {
      const amountIn = Number(row.amount_in ?? 0);
      const amountOut = Number(row.amount_out ?? 0);
      const isIn = amountIn > 0;
      const transferAmount = isIn ? amountIn : amountOut;

      const parsed = sepayWebhookPayloadSchema.safeParse({
        id: Number(row.id),
        gateway: row.bank_brand_name ?? row.gateway ?? this.config.get('SEPAY_BANK_CODE'),
        transactionDate: row.transaction_date ?? row.transactionDate,
        accountNumber: row.account_number ?? row.accountNumber ?? params.accountNumber,
        subAccount: row.sub_account ?? null,
        code: row.code ?? null,
        content: row.transaction_content ?? row.content ?? '',
        transferType: isIn ? 'in' : 'out',
        transferAmount,
        accumulated:
          row.accumulated !== undefined ? Math.trunc(Number(row.accumulated)) : undefined,
        referenceCode: row.reference_number ?? null,
      });

      if (!parsed.success) throw new Error('Invalid SePay transaction in reconciliation window');
      normalized.push(parsed.data);
    }

    return normalized.sort((a, b) => a.id - b.id);
  }
}
