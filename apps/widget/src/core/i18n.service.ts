import { SUPPORTED_LOCALES, type SupportedLocale } from '@kconnect/shared/constants';

export interface WidgetDictionary {
  launcherAriaOpen: string;
  launcherAriaClose: string;
  closeLabel: string;
  onlineStatus: string;
  offlineStatus: string;
  unavailable: string;
  defaultGreeting: string;
  defaultOfflineMessage: string;
  composerPlaceholder: string;
  sendLabel: string;
  attachLabel: string;
  typingSuffix: string;
  sendingStatus: string;
  sentStatus: string;
  deliveredStatus: string;
  readStatus: string;
  failedStatus: string;
  retryLabel: string;
  offlineFormTitle: string;
  nameLabel: string;
  emailLabel: string;
  messageLabel: string;
  submitOfflineLabel: string;
  offlineSubmittedNote: string;
  preChatTitle: string;
  preChatStartLabel: string;
  preChatSelectPlaceholder: string;
  queueWaitingNote: string;
  ticketResolvedNote: string;
  csatPromptTitle: string;
  csatCommentPlaceholder: string;
  csatSubmitLabel: string;
  csatThanksNote: string;
  startNewChatLabel: string;
  attachmentCountLabel: string;
  errorGeneric: string;
}

const DICTIONARIES: Record<SupportedLocale, WidgetDictionary> = {
  vi: {
    launcherAriaOpen: 'Mở khung trò chuyện hỗ trợ',
    launcherAriaClose: 'Đóng khung trò chuyện hỗ trợ',
    closeLabel: 'Đóng',
    onlineStatus: 'Trực tuyến',
    offlineStatus: 'Ngoại tuyến',
    unavailable: 'Hiện chưa thể nhận tin nhắn. Vui lòng thử lại sau.',
    defaultGreeting: 'Xin chào! Chúng tôi có thể giúp gì cho bạn?',
    defaultOfflineMessage:
      'Hiện tại chúng tôi đang ngoại tuyến. Hãy để lại tin nhắn và chúng tôi sẽ phản hồi qua email.',
    composerPlaceholder: 'Nhập tin nhắn… (Enter để gửi, Shift+Enter xuống dòng)',
    sendLabel: 'Gửi',
    attachLabel: 'Đính kèm tệp',
    typingSuffix: 'đang nhập…',
    sendingStatus: 'Đang gửi',
    sentStatus: 'Đã gửi',
    deliveredStatus: 'Đã nhận',
    readStatus: 'Đã xem',
    failedStatus: 'Gửi thất bại',
    retryLabel: 'Thử lại',
    offlineFormTitle: 'Để lại lời nhắn',
    nameLabel: 'Họ và tên',
    emailLabel: 'Email',
    messageLabel: 'Nội dung cần hỗ trợ',
    submitOfflineLabel: 'Gửi yêu cầu',
    offlineSubmittedNote: 'Cảm ơn bạn! Chúng tôi đã nhận được yêu cầu và sẽ phản hồi sớm nhất.',
    preChatTitle: 'Vui lòng cho biết thông tin để bắt đầu',
    preChatStartLabel: 'Bắt đầu trò chuyện',
    preChatSelectPlaceholder: 'Chọn một chủ đề…',
    queueWaitingNote: 'Chuyên viên sẽ tham gia hỗ trợ bạn trong giây lát.',
    ticketResolvedNote: 'Cuộc trò chuyện này đã được giải quyết.',
    csatPromptTitle: 'Bạn đánh giá hỗ trợ này bao nhiêu sao?',
    csatCommentPlaceholder: 'Nhận xét thêm (không bắt buộc)…',
    csatSubmitLabel: 'Gửi đánh giá',
    csatThanksNote: 'Cảm ơn bạn đã gửi đánh giá!',
    startNewChatLabel: 'Bắt đầu cuộc trò chuyện mới',
    attachmentCountLabel: 'tệp đính kèm',
    errorGeneric: 'Không thể kết nối. Vui lòng thử lại.',
  },
  en: {
    launcherAriaOpen: 'Open support chat',
    launcherAriaClose: 'Close support chat',
    closeLabel: 'Close',
    onlineStatus: 'Online',
    offlineStatus: 'Offline',
    unavailable: 'We can’t receive messages right now. Please try again later.',
    defaultGreeting: 'Hi there! How can we help you today?',
    defaultOfflineMessage:
      'We are currently offline. Leave us a message and we will follow up by email.',
    composerPlaceholder: 'Type a message… (Enter to send, Shift+Enter for newline)',
    sendLabel: 'Send',
    attachLabel: 'Attach file',
    typingSuffix: 'is typing…',
    sendingStatus: 'Sending',
    sentStatus: 'Sent',
    deliveredStatus: 'Delivered',
    readStatus: 'Read',
    failedStatus: 'Failed',
    retryLabel: 'Retry',
    offlineFormTitle: 'Leave a message',
    nameLabel: 'Your name',
    emailLabel: 'Email address',
    messageLabel: 'How can we help?',
    submitOfflineLabel: 'Send message',
    offlineSubmittedNote: 'Thank you! We received your request and will reply shortly.',
    preChatTitle: 'Tell us a bit before we start',
    preChatStartLabel: 'Start chat',
    preChatSelectPlaceholder: 'Select an option…',
    queueWaitingNote: 'An agent will join soon.',
    ticketResolvedNote: 'This conversation has been marked as resolved.',
    csatPromptTitle: 'How would you rate our support?',
    csatCommentPlaceholder: 'Optional feedback…',
    csatSubmitLabel: 'Submit rating',
    csatThanksNote: 'Thank you for your feedback!',
    startNewChatLabel: 'Start a new conversation',
    attachmentCountLabel: 'attachment(s)',
    errorGeneric: 'Connection issue. Please try again.',
  },
};

export function resolveWidgetLocale(input?: string): SupportedLocale {
  const source =
    input !== undefined && input.trim().length > 0
      ? input
      : typeof navigator !== 'undefined' && typeof navigator.language === 'string'
        ? navigator.language
        : '';

  const normalized = source.trim().toLowerCase().slice(0, 2);
  if ((SUPPORTED_LOCALES as readonly string[]).includes(normalized)) {
    return normalized as SupportedLocale;
  }
  return 'vi';
}

export function getWidgetDictionary(locale: SupportedLocale): WidgetDictionary {
  return DICTIONARIES[locale] ?? DICTIONARIES.vi;
}
