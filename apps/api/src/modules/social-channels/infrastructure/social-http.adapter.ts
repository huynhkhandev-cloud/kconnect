import { Injectable } from '@nestjs/common';
import type {
  FacebookHttpClient,
  FacebookOutboundRequest,
  FacebookOutboundResponse,
  ZaloHttpClient,
  ZaloOutboundRequest,
  ZaloOutboundResponse,
} from '../domain/social-http.port';

@Injectable()
export class DefaultZaloHttpAdapter implements ZaloHttpClient {
  async sendCustomerServiceMessage(req: ZaloOutboundRequest): Promise<ZaloOutboundResponse> {
    const base = req.apiBaseUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/v3.0/oa/message/cs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        access_token: req.accessToken,
      },
      body: JSON.stringify({
        recipient: { user_id: req.recipientUserId },
        message: { text: req.text.slice(0, 2000) },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: number;
      message?: string;
      data?: { message_id?: string };
    };

    if (!res.ok || (typeof data.error === 'number' && data.error !== 0)) {
      throw new Error(
        `Zalo OA send failed (${res.status}): ${data.message ?? 'unknown platform error'}`,
      );
    }

    return { messageId: data.data?.message_id ?? `zalo_out_${Date.now()}` };
  }
}

@Injectable()
export class DefaultFacebookHttpAdapter implements FacebookHttpClient {
  async sendTextMessage(req: FacebookOutboundRequest): Promise<FacebookOutboundResponse> {
    const base = req.graphApiBaseUrl.replace(/\/+$/, '');
    const url = `${base}/v21.0/me/messages?access_token=${encodeURIComponent(req.pageAccessToken)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_type: 'RESPONSE',
        recipient: { id: req.recipientPsid },
        message: { text: req.text.slice(0, 2000) },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      message_id?: string;
      error?: { message?: string };
    };

    if (!res.ok || data.error) {
      throw new Error(
        `Facebook Messenger send failed (${res.status}): ${data.error?.message ?? 'unknown error'}`,
      );
    }

    return { messageId: data.message_id ?? `fb_out_${Date.now()}` };
  }
}
