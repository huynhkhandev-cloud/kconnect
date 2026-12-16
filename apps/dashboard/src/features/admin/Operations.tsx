'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui';
import { usePlatformSummary } from './AdminShell';
import { GlobalUsers } from './GlobalUsers';
import { AdminAudit } from './AdminAudit';
import { PlatformSettings } from './PlatformSettings';
import { Announcements } from './Announcements';
import styles from './admin.module.css';

export function Operations() {
  const t = useTranslations('admin');
  const { platform_role: role } = usePlatformSummary();
  const tabs = ['audit'];
  if (role !== 'finance') tabs.unshift('globalUsers');
  if (role === 'super_admin') tabs.push('platformSettings', 'announcements');
  const [selected, setSelected] = useState(tabs[0]!);
  const tab = tabs.includes(selected) ? selected : tabs[0]!;
  return (
    <div className={styles.page}>
      <h1>{t(tabs.length === 1 ? 'platformLog' : 'operations')}</h1>
      {tabs.length > 1 && (
        <nav className={styles.workspaceNav} aria-label={t('operations')}>
          {tabs.map((key) => (
            <Button
              key={key}
              size="sm"
              variant="ghost"
              aria-pressed={tab === key}
              onClick={() => setSelected(key)}
            >
              {t(key)}
            </Button>
          ))}
        </nav>
      )}
      {tab === 'audit' && <AdminAudit />}
      {tab === 'globalUsers' && <GlobalUsers />}
      {tab === 'platformSettings' && <PlatformSettings />}
      {tab === 'announcements' && <Announcements />}
    </div>
  );
}
