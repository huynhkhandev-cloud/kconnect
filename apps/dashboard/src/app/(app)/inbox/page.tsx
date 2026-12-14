import { Inbox } from 'lucide-react';
import { WorkspacePlaceholder } from '@/features/shell/components/WorkspacePlaceholder';

export default function InboxPage() {
  return <WorkspacePlaceholder section="inbox" icon={<Inbox className="h-5 w-5" />} />;
}
