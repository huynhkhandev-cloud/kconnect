export { EmailChannelModule } from './email-channel.module';
export { EmailChannelAdapter } from './application/email-channel.adapter';
export {
  buildOutboundEmailMessageId,
  detectAutoReplyOrBounce,
  extractTicketCodeFromSubject,
  htmlToPlainText,
  sanitizeEmailHtml,
  signEmailWebhookPayload,
  stripQuotedEmailReply,
  verifyEmailWebhookSignature,
} from './domain/email-parser.util';
export { InboundEmailRetryJob } from './application/inbound-email-retry.job';
