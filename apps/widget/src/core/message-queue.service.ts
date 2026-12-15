import type { StorageLike } from './session.service';

const OUTBOX_STORAGE_KEY = 'kconnect_widget_outbox';
export const MAX_OUTBOX_ITEMS = 20;

export interface QueuedOutboundMessage {
  client_message_id: string;
  content: string;
  attachment_ids: string[];
  created_at: string;
}

/**
 * Offline outbox persisted in localStorage (max 20 items, deduplicated by client_message_id, T1.6.3).
 */
export class MessageQueueService {
  private memoryQueue: QueuedOutboundMessage[] = [];

  constructor(private readonly storage?: StorageLike | null) {
    this.memoryQueue = this.load();
  }

  private getStore(): StorageLike | null {
    if (this.storage !== undefined) return this.storage;
    try {
      return typeof window !== 'undefined' ? window.localStorage : null;
    } catch {
      return null;
    }
  }

  list(): QueuedOutboundMessage[] {
    return [...this.memoryQueue];
  }

  enqueue(item: QueuedOutboundMessage): QueuedOutboundMessage[] {
    if (this.memoryQueue.some((m) => m.client_message_id === item.client_message_id)) {
      return this.list();
    }
    this.memoryQueue.push(item);
    if (this.memoryQueue.length > MAX_OUTBOX_ITEMS) {
      this.memoryQueue = this.memoryQueue.slice(this.memoryQueue.length - MAX_OUTBOX_ITEMS);
    }
    this.save();
    return this.list();
  }

  remove(clientMessageId: string): void {
    const next = this.memoryQueue.filter((m) => m.client_message_id !== clientMessageId);
    if (next.length !== this.memoryQueue.length) {
      this.memoryQueue = next;
      this.save();
    }
  }

  clear(): void {
    this.memoryQueue = [];
    const store = this.getStore();
    try {
      store?.removeItem(OUTBOX_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  private load(): QueuedOutboundMessage[] {
    const store = this.getStore();
    try {
      const raw = store?.getItem(OUTBOX_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(
          (item): item is QueuedOutboundMessage =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as QueuedOutboundMessage).client_message_id === 'string' &&
            typeof (item as QueuedOutboundMessage).content === 'string',
        )
        .slice(-MAX_OUTBOX_ITEMS);
    } catch {
      return [];
    }
  }

  private save(): void {
    const store = this.getStore();
    try {
      store?.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(this.memoryQueue));
    } catch {
      // Ignore storage quota errors
    }
  }
}
