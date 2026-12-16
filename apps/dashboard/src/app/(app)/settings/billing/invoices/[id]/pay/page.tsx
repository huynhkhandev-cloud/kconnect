'use client';

import { useParams } from 'next/navigation';
import { BillingAccess } from '@/features/billing/components/BillingAccess';
import { InvoicePaymentPage } from '@/features/billing/components/InvoicePaymentPage';

export default function PayInvoiceRoutePage() {
  const params = useParams<{ id: string }>();
  const invoiceId = typeof params.id === 'string' ? params.id : '';

  return (
    <BillingAccess>
      <InvoicePaymentPage invoiceId={invoiceId} />
    </BillingAccess>
  );
}
