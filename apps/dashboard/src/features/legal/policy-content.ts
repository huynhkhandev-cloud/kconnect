import type { SupportedLocale } from '@kconnect/shared';
import type { PolicySlug } from './policy-links';

type Section = { heading: string; text: string };

export const policyContent: Record<SupportedLocale, Record<PolicySlug, Section[]>> = {
  vi: {
    terms: [
      {
        heading: 'Tài khoản và quyền truy cập',
        text: 'KConnect giúp đội ngũ của bạn tiếp nhận và xử lý yêu cầu của khách hàng. Khi tạo không gian làm việc cho tổ chức, hãy xác nhận bạn có quyền đại diện cho tổ chức đó. Chủ sở hữu quản lý thành viên, phân quyền và các dịch vụ đã kết nối.',
      },
      {
        heading: 'Bảo vệ khách hàng và đồng nghiệp',
        text: 'Mỗi thành viên dùng tài khoản riêng và giữ kín mật khẩu, mã xác thực và khóa tích hợp. Chỉ đưa vào KConnect những dữ liệu bạn được phép xử lý. Nghiêm cấm gửi thư rác, giả mạo người khác, phát tán mã độc hoặc truy cập dữ liệu của tổ chức khác.',
      },
      {
        heading: 'Gói dịch vụ và giới hạn sử dụng',
        text: 'Gói Free có hạn mức riêng. Trước khi đổi gói hoặc mua thêm, hãy kiểm tra tính năng, số thành viên, hạn mức và kỳ thanh toán. Khi dùng hết hạn mức, một số thao tác có thể tạm dừng cho đến khi hạn mức được cấp lại hoặc bạn mua thêm.',
      },
      {
        heading: 'Khi ngừng sử dụng',
        text: 'Chủ sở hữu có thể hủy gia hạn và yêu cầu xuất dữ liệu trước khi xóa không gian làm việc. Hủy gia hạn và xóa dữ liệu là hai thao tác riêng. Hãy thông báo cho các thành viên và lưu những hồ sơ cần thiết trước khi yêu cầu xóa.',
      },
    ],
    privacy: [
      {
        heading: 'Thông tin được xử lý',
        text: 'KConnect dùng tên, email, vai trò và thông tin phiên để đăng nhập và phân quyền. Nhật ký truy cập có thể ghi địa chỉ IP, thiết bị và thời gian thao tác. Thông tin doanh nghiệp, hóa đơn và mã giao dịch phục vụ thanh toán và đối soát.',
      },
      {
        heading: 'Dữ liệu khách hàng',
        text: 'Tổ chức của bạn chọn kênh kết nối, nội dung thu thập và thành viên được truy cập. KConnect xử lý thông tin liên hệ, tin nhắn, tệp đính kèm và phản hồi để chuyển yêu cầu đến đúng người, lưu lịch sử và lập báo cáo theo cấu hình của tổ chức.',
      },
      {
        heading: 'Quyền truy cập và bên nhận dữ liệu',
        text: 'Các kênh nhắn tin và dịch vụ email nhận dữ liệu cần thiết để chuyển tin. Ngân hàng và SePay xử lý thông tin chuyển khoản để đối chiếu hóa đơn. Khi nhân viên hỗ trợ KConnect truy cập không gian làm việc, hệ thống ghi lại lý do và thao tác để chủ sở hữu kiểm tra.',
      },
      {
        heading: 'Thời hạn lưu và yêu cầu về dữ liệu',
        text: 'Thời hạn lưu phụ thuộc vào cấu hình của tổ chức. Theo mặc định, hệ thống ẩn dữ liệu nhận dạng trong yêu cầu đã đóng sau 24 tháng và xóa liên hệ ẩn danh không có yêu cầu sau 90 ngày. Để xem, sửa, xuất hoặc yêu cầu xóa dữ liệu, hãy liên hệ tổ chức đã tiếp nhận yêu cầu của bạn và cung cấp mã yêu cầu nếu có.',
      },
    ],
    billing: [
      {
        heading: 'Trước khi chuyển khoản',
        text: 'Kiểm tra tên không gian làm việc, gói, kỳ thanh toán, tổng tiền bằng VND và số tiền còn phải trả trên hóa đơn. Với gói mua thêm, hãy kiểm tra số đơn vị và ngày hết hạn. Biên nhận PDF ghi nhận giao dịch. Hãy liên hệ bộ phận kế toán nếu cần hóa đơn điện tử.',
      },
      {
        heading: 'Xác nhận thanh toán',
        text: 'Dùng mã VietQR hoặc chuyển đúng số tiền và nội dung trên hóa đơn còn hiệu lực. KConnect đối chiếu giao dịch qua SePay. Nếu trả thiếu, kiểm tra số dư còn phải trả trước khi chuyển phần còn lại. Khoản trả thừa được ghi có vào số dư của không gian làm việc.',
      },
      {
        heading: 'Đổi gói và hủy gia hạn',
        text: 'Gói trả phí hoặc hạn mức mua thêm được kích hoạt sau khi hệ thống xác nhận đủ tiền. Hạ gói và hủy gia hạn có hiệu lực vào cuối kỳ. Trước khi hạ gói, bạn có thể cần giảm số thành viên hoặc mức sử dụng để phù hợp với gói mới.',
      },
      {
        heading: 'Chuyển nhầm, thanh toán trùng và hoàn tiền',
        text: 'Nếu đã chuyển tiền mà hóa đơn vẫn chờ xác nhận, hãy kiểm tra lịch sử giao dịch trước khi trả thêm. Chủ sở hữu có thể gửi số hóa đơn, mã giao dịch ngân hàng, số tiền, ngày chuyển và lý do tới bộ phận hỗ trợ KConnect để yêu cầu đối soát hoặc hoàn tiền. Bộ phận tài chính kiểm tra từng yêu cầu và ghi nhận khoản được duyệt bằng số dư hoặc hoàn qua ngân hàng. Giữ kín mật khẩu và mã OTP.',
      },
    ],
  },
  en: {
    terms: [
      {
        heading: 'Accounts and access',
        text: 'KConnect helps your team manage customer support requests. If you create a workspace for an organization, make sure you have authority to represent it. The owner manages membership, permissions and connected services.',
      },
      {
        heading: 'Protect customers and colleagues',
        text: 'Use an individual account and keep passwords, verification codes and integration keys private. Only provide data you have permission to process. Spam, impersonation, distributing malware and accessing another organization’s data are prohibited.',
      },
      {
        heading: 'Plans and usage limits',
        text: 'The Free plan includes limited allowances. Before changing plans or buying a top-up, check the features, seats, allowances and billing interval. If you exhaust an allowance, some actions may pause until the allowance resets or you purchase more units.',
      },
      {
        heading: 'Leaving KConnect',
        text: 'Owners can cancel renewal and request an export before deleting a workspace. Canceling renewal and deleting data are separate actions. Inform members and save any records you need before requesting deletion.',
      },
    ],
    privacy: [
      {
        heading: 'Information we process',
        text: 'KConnect uses your name, email, role and session details to sign you in and control access. Access logs may include IP addresses, device information and timestamps. Company details, invoices and transaction references support billing and reconciliation.',
      },
      {
        heading: 'Customer data',
        text: 'Your organization chooses connected channels, the information collected and which members have access. KConnect processes contacts, messages, attachments and feedback to route requests, maintain conversation history and prepare reports as configured by your organization.',
      },
      {
        heading: 'Access and recipients',
        text: 'Messaging channels and email providers receive the data needed to deliver messages. Banks and SePay process transfer details to match invoices. When AI Knowledge & Auto-Reply is enabled, Trizy Context Hub acts as our AI retrieval sub-processor; customer emails, phone numbers, and card numbers are redacted before queries are sent. When KConnect support staff access a workspace, the system logs their reason and actions for the owner to review.',
      },
      {
        heading: 'Retention and data requests',
        text: 'Retention depends on your organization’s settings. By default, KConnect redacts identifying data in closed tickets after 24 months and removes anonymous contacts with no tickets after 90 days. To access, correct, export or request deletion of your data, contact the organization that received your request and include the ticket reference if available.',
      },
    ],
    billing: [
      {
        heading: 'Before you pay',
        text: 'Check the workspace, plan, billing interval, total in VND and remaining amount on the invoice. For top-ups, check the number of units and expiry. The PDF receipt records your transaction. Contact the finance team if you need an electronic tax invoice.',
      },
      {
        heading: 'Payment confirmation',
        text: 'Use VietQR or copy the exact amount and reference from a valid invoice. KConnect matches transfers through SePay. After a partial payment, check the outstanding amount before paying the remainder. Excess payments are credited to the workspace balance.',
      },
      {
        heading: 'Changing plans and canceling renewal',
        text: 'Paid plans and top-ups activate after full payment is confirmed. Downgrades and cancellations take effect at the end of the billing period. You may need to reduce seats or usage to fit the new plan before downgrading.',
      },
      {
        heading: 'Incorrect transfers, duplicate payments and refunds',
        text: 'If the invoice is still pending after a transfer, check your bank history before paying again. The owner can request reconciliation or a refund from KConnect support with the invoice number, bank reference, amount, date and reason. Finance reviews each request and records approved adjustments as workspace credit or a bank refund. Keep passwords and one-time codes private.',
      },
    ],
  },
};
