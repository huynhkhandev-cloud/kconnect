export const INBOUND_EMAIL_QUEUE = Symbol('INBOUND_EMAIL_QUEUE');

export interface ParkedEmail {
  key: string;
  channelId: string;
  ciphertext: string;
}

export interface InboundEmailQueue {
  park(item: ParkedEmail, now: Date): Promise<void>;
  pending(now: Date): Promise<ParkedEmail[]>;
  remove(key: string): Promise<void>;
}
