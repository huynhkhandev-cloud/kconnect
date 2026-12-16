'use client';

import { BillingAccess } from '@/features/billing/components/BillingAccess';
import { BillingDashboard } from '@/features/billing/components/BillingDashboard';

export default function BillingSettingsPage() {
  return (
    <BillingAccess>
      <BillingDashboard />
    </BillingAccess>
  );
}
