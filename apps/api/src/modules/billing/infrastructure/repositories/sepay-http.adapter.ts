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
    limit?: number;
  }): Promise<SepayWebhookPayload[]> {
    const token = this.config.get('SEPAY_API_TOKEN');
    if (!token) {
      return [];
    }

    const baseUrl = this.config.get('SEPAY_API_BASE_URL').replace(/\/+$/, '');
    const url = new URL(`${baseUrl}/transactions/list`);
    url.searchParams.set('transaction_date_min', params.sinceDate.toISOString().slice(0, 10));
    url.searchParams.set('limit', String(params.limit ?? 100));
    if (params.accountNumber) {
      url.searchParams.set('account_number', params.accountNumber);
    }

    const response = await fetch(url.toString(), {
      method: 'GET',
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
      return [];
    }

    const body = (await response.json()) as { transactions?: SepayUserApiTransaction[] };
    const rows = Array.isArray(body.transactions) ? body.transactions : [];
    const normalized: SepayWebhookPayload[] = [];

    for (const row of rows) {
      const amountIn = Number(row.amount_in ?? 0);
      const amountOut = Number(row.amount_out ?? 0);
      const isIn = amountIn > 0;
      const transferAmount = Math.trunc(isIn ? amountIn : amountOut);
      if (transferAmount <= 0) continue;

      const parsed = sepayWebhookPayloadSchema.safeParse({
        id: Number(row.id),
        gateway: row.bank_brand_name ?? row.gateway ?? this.config.get('SEPAY_BANK_CODE'),
        transactionDate: row.transaction_date ?? row.transactionDate ?? new Date().toISOString(),
        accountNumber:
          row.account_number ?? row.accountNumber ?? this.config.get('SEPAY_ACCOUNT_NUMBER'),
        subAccount: row.sub_account ?? null,
        code: row.code ?? null,
        content: row.transaction_content ?? row.content ?? '',
        transferType: isIn ? 'in' : 'out',
        transferAmount,
        accumulated:
          row.accumulated !== undefined ? Math.trunc(Number(row.accumulated)) : undefined,
        referenceCode: row.reference_number ?? null,
      });

      if (parsed.success) {
        normalized.push(parsed.data);
      }
    }

    return normalized;
  }
}
