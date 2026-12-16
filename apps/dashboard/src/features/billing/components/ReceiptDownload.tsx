'use client';

import { useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Download } from 'lucide-react';
import { Button, useToastContext } from '@/components/ui';
import { billingApi, formatVnd } from '../api/billing.api';

export function ReceiptDownload({ invoiceId }: { invoiceId: string }) {
  const t = useTranslations('billing');
  const formatter = useFormatter();
  const { pushToast } = useToastContext();
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const { invoice, payment_references } = await billingApi.getInvoiceDetails(invoiceId);
      if (invoice.status !== 'paid') {
        pushToast({ tone: 'danger', title: t(invoice.status) });
        return;
      }

      const { default: pdfMake } = await import('../receipt-pdf');
      const profile = invoice.billing_snapshot;
      const references = [invoice.payment_code, ...(payment_references ?? [])].join(' · ');
      const details = [
        [t('number'), invoice.number],
        [
          t('paidAt'),
          invoice.paid_at && formatter.dateTime(new Date(invoice.paid_at), { dateStyle: 'long' }),
        ],
        [t('reference'), references],
        [t('company'), profile.company_name],
        [t('taxCode'), profile.tax_code],
        [t('address'), profile.address],
        [t('email'), profile.invoice_email],
      ];
      const totals = [
        [t('discount'), invoice.discount_total],
        [t('creditApplied'), invoice.credit_applied],
        [t('tax'), invoice.tax_total],
      ] as const;

      const receipt = pdfMake.createPdf({
        info: { title: t('receipt') + ' ' + invoice.number },
        defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.3, color: '#18273b' },
        content: [
          { text: 'KConnect', bold: true, color: '#135e67', fontSize: 14 },
          { text: t('receipt'), bold: true, fontSize: 22, margin: [0, 8, 0, 18] },
          {
            layout: 'noBorders',
            table: {
              widths: [135, '*'],
              body: details
                .filter(([, value]) => value)
                .map(([label, value]) => [{ text: label ?? '', bold: true }, value ?? '']),
            },
          },
          {
            margin: [0, 24, 0, 18],
            layout: 'lightHorizontalLines',
            table: {
              headerRows: 1,
              widths: ['*', 54, 94, 94],
              body: [
                [t('item'), t('quantity'), t('price'), t('amount')].map((text) => ({
                  text,
                  bold: true,
                })),
                ...invoice.lines.map((item) => [
                  item.description,
                  String(item.quantity),
                  formatVnd(item.unit_amount),
                  formatVnd(item.amount),
                ]),
              ],
            },
          },
          ...totals
            .filter(([, value]) => value > 0)
            .map(([label, value]) => ({
              text: label + '   ' + formatVnd(value),
              alignment: 'right' as const,
            })),
          {
            text: t('total') + '   ' + formatVnd(invoice.total),
            bold: true,
            alignment: 'right',
            fontSize: 14,
          },
        ],
      });
      await receipt.download(invoice.number + '.pdf');
    } catch {
      pushToast({ tone: 'danger', title: t('failed') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="secondary" size="sm" onClick={() => void download()} disabled={busy}>
      <Download className="h-4 w-4" aria-hidden="true" />
      {t('download')}
    </Button>
  );
}
