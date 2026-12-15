'use client';

import { useTranslations } from 'next-intl';
import { Can } from '@/features/auth/components/Can';
import { LiveBoardPanel } from '@/features/live/components/LiveBoardPanel';

export default function LivePage() {
  const t = useTranslations('live');
  return (
    <Can roles={['manager', 'admin']} fallback={<p role="alert">{t('denied')}</p>}>
      <LiveBoardPanel />
    </Can>
  );
}
