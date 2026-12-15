import { Can } from '@/features/auth/components/Can';
import { IntegrationsManager } from '@/features/integrations/components/IntegrationsManager';

export default function IntegrationsSettingsPage() {
  return (
    <Can roles={['admin']} fallback={<p>Admin access required.</p>}>
      <IntegrationsManager />
    </Can>
  );
}
