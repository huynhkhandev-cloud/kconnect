import type { SupportedLocale } from '@kconnect/shared';

export const LOCALE_COOKIE_NAME = 'kc_locale';

export const MESSAGES: Record<SupportedLocale, Record<string, Record<string, string>>> = {
  vi: {
    brand: {
      name: 'KConnect',
      tagline: 'Không gian chăm sóc khách hàng tập trung',
      subtitle:
        'Điều phối hội thoại đa kênh, theo dõi SLA thời gian thực và hỗ trợ đội ngũ phản hồi nhanh chóng.',
    },
    nav: {
      inbox: 'Hộp thư',
      contacts: 'Khách hàng',
      reports: 'Báo cáo',
      settings: 'Cài đặt',
      designSystem: 'Hệ thống giao diện',
      notifications: 'Thông báo',
      signOut: 'Đăng xuất',
      openMenu: 'Mở điều hướng',
      closeMenu: 'Đóng điều hướng',
    },
    presence: {
      label: 'Trạng thái trực tuyến',
      online: 'Trực tuyến',
      busy: 'Đang bận',
      offline: 'Ngoại tuyến',
    },
    roles: {
      admin: 'Quản trị viên',
      manager: 'Quản lý',
      agent: 'Nhân viên hỗ trợ',
    },
    theme: {
      light: 'Giao diện sáng',
      dark: 'Giao diện tối',
      toggle: 'Đổi giao diện sáng/tối',
    },
    language: {
      label: 'Ngôn ngữ',
      vi: 'Tiếng Việt',
      en: 'English',
    },
    auth: {
      loginTitle: 'Đăng nhập vào KConnect',
      loginDescription: 'Sử dụng tài khoản nội bộ do quản trị viên cấp.',
      emailLabel: 'Email công việc',
      emailPlaceholder: 'agent@company.com',
      passwordLabel: 'Mật khẩu',
      passwordPlaceholder: 'Nhập mật khẩu',
      newPasswordLabel: 'Mật khẩu mới',
      newPasswordHint: 'Tối thiểu 10 ký tự.',
      fullNameLabel: 'Họ và tên',
      fullNamePlaceholder: 'Nguyễn Văn A',
      signInButton: 'Đăng nhập',
      signingIn: 'Đang đăng nhập…',
      forgotPasswordLink: 'Quên mật khẩu?',
      backToLogin: 'Quay lại đăng nhập',
      forgotTitle: 'Khôi phục mật khẩu',
      forgotDescription:
        'Nhập email của bạn. Nếu tài khoản tồn tại, chúng tôi sẽ gửi liên kết đặt lại trong 30 phút.',
      sendResetButton: 'Gửi liên kết khôi phục',
      sending: 'Đang gửi…',
      forgotSentTitle: 'Kiểm tra hộp thư của bạn',
      forgotSentBody:
        'Nếu email tương ứng với tài khoản đang hoạt động, hướng dẫn đặt lại mật khẩu đã được gửi.',
      resetTitle: 'Đặt lại mật khẩu',
      resetDescription: 'Chọn mật khẩu mới có độ dài tối thiểu 10 ký tự.',
      resetButton: 'Cập nhật mật khẩu',
      resetting: 'Đang cập nhật…',
      resetSuccessTitle: 'Đã cập nhật mật khẩu',
      resetSuccessBody:
        'Tất cả phiên cũ đã được đăng xuất. Bạn có thể đăng nhập bằng mật khẩu mới.',
      missingTokenTitle: 'Liên kết không hợp lệ',
      missingTokenBody:
        'Liên kết thiếu mã xác thực hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới.',
      inviteTitle: 'Kích hoạt tài khoản KConnect',
      inviteDescription: 'Hoàn tất thiết lập hồ sơ và mật khẩu để bắt đầu hỗ trợ khách hàng.',
      acceptInviteButton: 'Kích hoạt & vào hệ thống',
      activating: 'Đang kích hoạt…',
      sessionExpired: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
      genericError: 'Đã có lỗi xảy ra. Vui lòng thử lại.',
    },
    workspace: {
      inboxTitle: 'Hộp thư hội thoại',
      inboxEmptyTitle: 'Chưa có phiếu hỗ trợ nào',
      inboxEmptyBody:
        'Hàng đợi phiếu hỗ trợ đa kênh và bảng hội thoại 3 cột sẽ hoạt động tại đây ở giai đoạn EPIC-1.',
      contactsTitle: 'Danh bạ khách hàng',
      contactsEmptyTitle: 'Chưa có hồ sơ khách hàng',
      contactsEmptyBody:
        'Khách truy cập từ widget chat và khách hàng đã xác thực sẽ xuất hiện tại đây.',
      reportsTitle: 'Báo cáo & SLA',
      reportsEmptyTitle: 'Chưa có dữ liệu báo cáo',
      reportsEmptyBody:
        'Thống kê thời gian phản hồi đầu tiên, SLA và hiệu suất đội ngũ sẽ được kích hoạt tại đây.',
      settingsTitle: 'Cài đặt hệ thống',
      settingsEmptyTitle: 'Trung tâm cấu hình',
      settingsEmptyBody:
        'Quản lý người dùng, đội ngũ, kênh chat, quy tắc phân bổ và nhật ký kiểm toán.',
      retry: 'Thử lại',
      notificationsEmpty: 'Chưa có thông báo mới.',
    },
  },
  en: {
    brand: {
      name: 'KConnect',
      tagline: 'Focused customer support workbench',
      subtitle:
        'Coordinate omnichannel conversations, monitor live SLAs, and resolve customer issues without friction.',
    },
    nav: {
      inbox: 'Inbox',
      contacts: 'Contacts',
      reports: 'Reports',
      settings: 'Settings',
      designSystem: 'Design System',
      notifications: 'Notifications',
      signOut: 'Sign out',
      openMenu: 'Open navigation',
      closeMenu: 'Close navigation',
    },
    presence: {
      label: 'Agent availability',
      online: 'Online',
      busy: 'Busy',
      offline: 'Offline',
    },
    roles: {
      admin: 'Administrator',
      manager: 'Manager',
      agent: 'Support Agent',
    },
    theme: {
      light: 'Light theme',
      dark: 'Dark theme',
      toggle: 'Toggle light/dark theme',
    },
    language: {
      label: 'Language',
      vi: 'Tiếng Việt',
      en: 'English',
    },
    auth: {
      loginTitle: 'Sign in to KConnect',
      loginDescription: 'Use your organization credentials provisioned by an administrator.',
      emailLabel: 'Work email',
      emailPlaceholder: 'agent@company.com',
      passwordLabel: 'Password',
      passwordPlaceholder: 'Enter your password',
      newPasswordLabel: 'New password',
      newPasswordHint: 'Minimum 10 characters.',
      fullNameLabel: 'Full name',
      fullNamePlaceholder: 'Alex Nguyen',
      signInButton: 'Sign in',
      signingIn: 'Signing in…',
      forgotPasswordLink: 'Forgot password?',
      backToLogin: 'Back to sign in',
      forgotTitle: 'Reset your password',
      forgotDescription:
        'Enter your email address. If an active account matches, we will send a 30-minute reset link.',
      sendResetButton: 'Send reset link',
      sending: 'Sending…',
      forgotSentTitle: 'Check your inbox',
      forgotSentBody:
        'If the email belongs to an active account, password reset instructions are on the way.',
      resetTitle: 'Choose a new password',
      resetDescription: 'Create a strong password with at least 10 characters.',
      resetButton: 'Update password',
      resetting: 'Updating…',
      resetSuccessTitle: 'Password updated',
      resetSuccessBody:
        'All existing sessions have been signed out. You can now sign in with your new password.',
      missingTokenTitle: 'Invalid or missing link',
      missingTokenBody:
        'This link is missing its verification token or has expired. Request a fresh link to continue.',
      inviteTitle: 'Activate your KConnect account',
      inviteDescription: 'Confirm your profile details and choose a password to join your team.',
      acceptInviteButton: 'Activate & continue',
      activating: 'Activating…',
      sessionExpired: 'Your session expired. Please sign in again.',
      genericError: 'Something went wrong. Please try again.',
    },
    workspace: {
      inboxTitle: 'Conversation Inbox',
      inboxEmptyTitle: 'No active tickets yet',
      inboxEmptyBody:
        'The three-pane omnichannel inbox and real-time queue will populate here in EPIC-1.',
      contactsTitle: 'Customer Directory',
      contactsEmptyTitle: 'No contacts recorded',
      contactsEmptyBody: 'Web chat visitors and verified customers will appear here automatically.',
      reportsTitle: 'Analytics & SLA',
      reportsEmptyTitle: 'No metrics available yet',
      reportsEmptyBody:
        'First-response times, SLA attainment, and team load analytics will appear here.',
      settingsTitle: 'Workspace Settings',
      settingsEmptyTitle: 'Configuration Center',
      settingsEmptyBody:
        'Manage users, teams, web chat channels, routing rules, SLA policies, and audit logs.',
      retry: 'Try again',
      notificationsEmpty: 'You are all caught up.',
    },
  },
};
