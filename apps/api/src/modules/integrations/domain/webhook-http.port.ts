export const WEBHOOK_HTTP_CLIENT = Symbol('WEBHOOK_HTTP_CLIENT');

export interface WebhookDispatchRequest {
  url: string;
  body: string;
  headers: Record<string, string>;
  timeoutMs: number;
}

export interface WebhookDispatchResponse {
  status: number;
  ok: boolean;
  errorMessage?: string;
}

export interface WebhookHttpClient {
  post(req: WebhookDispatchRequest): Promise<WebhookDispatchResponse>;
}
