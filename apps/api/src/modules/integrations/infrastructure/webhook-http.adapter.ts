import { lookup } from 'node:dns';
import { request } from 'node:https';
import type { LookupFunction } from 'node:net';
import { Injectable } from '@nestjs/common';
import type {
  WebhookDispatchRequest,
  WebhookDispatchResponse,
  WebhookHttpClient,
} from '../domain/webhook-http.port';
import {
  isPublicWebhookAddress,
  validateSsrfSafeWebhookUrl,
} from '../domain/webhook-security.util';

// Resolve inside the connection itself. TLS still verifies the requested host and
// there is no second DNS lookup between validation and opening the socket.
export const lookupWebhookHost: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (
      error ||
      !addresses.length ||
      addresses.some(({ address }) => !isPublicWebhookAddress(address))
    ) {
      callback(error ?? new Error('Unsafe webhook destination'), '', 0);
      return;
    }
    const first = addresses[0]!;
    if (options.all) callback(null, addresses);
    else callback(null, first.address, first.family);
  });
};

@Injectable()
export class DefaultWebhookHttpAdapter implements WebhookHttpClient {
  async post(req: WebhookDispatchRequest): Promise<WebhookDispatchResponse> {
    const target = validateSsrfSafeWebhookUrl(req.url);
    if (!target.ok) return { status: 0, ok: false, errorMessage: target.reason };
    const signal = AbortSignal.timeout(req.timeoutMs);
    return new Promise((resolve) => {
      const call = request(
        target.url,
        {
          method: 'POST',
          headers: req.headers,
          agent: false,
          lookup: lookupWebhookHost,
          signal,
          maxHeaderSize: 16384,
        },
        (response) => {
          const status = response.statusCode ?? 0;
          const ok = status >= 200 && status < 300;
          // Only the status is part of the delivery contract. Never consume the body or follow redirects.
          response.destroy();
          resolve({ status, ok, ...(ok ? {} : { errorMessage: 'HTTP ' + status }) });
        },
      );
      call.once('error', () =>
        resolve({
          status: 0,
          ok: false,
          errorMessage: signal.aborted
            ? 'Webhook timeout'
            : 'Connection failed or unsafe destination',
        }),
      );
      call.end(req.body);
    });
  }
}
