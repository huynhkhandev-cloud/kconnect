export const ZALO_HTTP_CLIENT = Symbol('ZALO_HTTP_CLIENT');
export const FACEBOOK_HTTP_CLIENT = Symbol('FACEBOOK_HTTP_CLIENT');

export interface ZaloOutboundRequest {
  apiBaseUrl: string;
  accessToken: string;
  recipientUserId: string;
  text: string;
}

export interface ZaloOutboundResponse {
  messageId: string;
}

export interface ZaloHttpClient {
  sendCustomerServiceMessage(req: ZaloOutboundRequest): Promise<ZaloOutboundResponse>;
}

export interface FacebookOutboundRequest {
  graphApiBaseUrl: string;
  pageAccessToken: string;
  recipientPsid: string;
  text: string;
}

export interface FacebookOutboundResponse {
  messageId: string;
}

export interface FacebookHttpClient {
  sendTextMessage(req: FacebookOutboundRequest): Promise<FacebookOutboundResponse>;
}
