import type { DeliveryStatus, SupportedLocale } from '@kconnect/shared/constants';

export type QueuedWidgetCall = [command: string, ...args: unknown[]];

export interface KConnectGlobalFn {
  (command: string, ...args: unknown[]): unknown;
  q?: QueuedWidgetCall[];
  loaded?: boolean;
}

export interface WidgetIdentityConfig {
  external_id?: string;
  email?: string;
  name?: string;
  phone?: string;
  hash?: string;
  attributes?: Record<string, unknown>;
}

export interface KConnectWidgetSettings {
  channel_token?: string;
  api_url?: string;
  locale?: string;
  position?: 'left' | 'right';
  requires_consent?: boolean;
  sentry_dsn?: string;
  identity?: WidgetIdentityConfig;
}

export interface WidgetPreChatField {
  key: string;
  label: string;
  type: 'text' | 'email' | 'select' | 'textarea';
  required: boolean;
  options?: string[];
}

export interface WidgetPreChatFormSettings {
  is_enabled: boolean;
  fields: WidgetPreChatField[];
  topic_category_map?: Record<string, string>;
}

export interface WidgetProactiveTriggerRule {
  id: string;
  name: string;
  is_active: boolean;
  message: string;
  url_contains?: string;
  delay_seconds: number;
  returning_visitor_only: boolean;
  max_impressions_per_visitor: number;
  cooldown_minutes: number;
}

export interface WidgetThemeSettings {
  primary_color: string;
  position: 'left' | 'right';
  greeting: string;
  offline_message: string;
  launcher_label: string;
  show_agent_avatars: boolean;
  pre_chat_form?: WidgetPreChatFormSettings;
  proactive_triggers?: WidgetProactiveTriggerRule[];
}

export interface WidgetMessageItem {
  id: string;
  client_message_id: string | null;
  sender_type: 'contact' | 'agent' | 'bot' | 'system';
  type: 'text' | 'file' | 'note' | 'event';
  content: string;
  attachment_ids: string[];
  delivery_status: DeliveryStatus | 'sending';
  created_at: string;
}

export interface WidgetSessionData {
  session_token: string;
  expires_in: number;
  contact: {
    id: string;
    name: string | null;
    email: string | null;
    is_identity_verified: boolean;
  };
  channel: {
    id: string;
    name: string;
    widget_settings: WidgetThemeSettings;
    is_online: boolean;
    offline_reason?: 'quota_exceeded';
  };
  ticket: {
    id: string;
    code: string;
    status: string;
    unread_contact_count: number;
  } | null;
  unread_count: number;
}

export interface WidgetKbSuggestionItem {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  url: string;
}

export interface WidgetPublicState {
  is_open: boolean;
  is_visible: boolean;
  unread_count: number;
  is_online: boolean;
  ticket_id: string | null;
  ticket_code: string | null;
  ticket_status: string | null;
  locale: SupportedLocale;
  ready: boolean;
  consent_granted: boolean;
  typing_actor_name: string | null;
  error_message: string | null;
  offline_reason?: 'workspace_suspended' | 'quota_exceeded' | null;
  offline_submitted: boolean;
  prefill: string;
  messages: WidgetMessageItem[];
  theme: WidgetThemeSettings;
  channel_name: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_verified: boolean;
  prechat_completed: boolean;
  selected_topic: string | null;
  pending_custom_fields: Record<string, unknown>;
  csat_submitted: boolean;
  proactive_banner: { trigger_id: string; message: string } | null;
  kb_suggestions: WidgetKbSuggestionItem[];
}

export type WidgetEventName =
  | 'ready'
  | 'open'
  | 'close'
  | 'message_received'
  | 'message_sent'
  | 'unread_count_changed'
  | 'ticket_created'
  | 'ticket_resolved'
  | 'availability_changed'
  | 'error';

export type WidgetEventHandler = (payload?: unknown) => void;

declare global {
  interface Window {
    KConnect?: KConnectGlobalFn;
    kconnectSettings?: KConnectWidgetSettings;
  }
}
