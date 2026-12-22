import LegalPage from '@/components/legal/LegalPage';
import { getSetting } from '@/server/db';
import LEGAL from '@/server/legal';
import { BRAND } from '@/components/format';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Chính sách quyền riêng tư',
  description: `${BRAND} thu thập dữ liệu nào, gửi đi đâu và giữ trong bao lâu.`,
  alternates: { canonical: '/quyen-rieng-tu' },
  robots: LEGAL.published ? undefined : { index: false, follow: false },
};

// Nội dung phải khớp cách web xử lý dữ liệu thật: server/retention.js, server/video.js, server/payments.js, server/auth.js.
export default function PrivacyPage() {
  const docTtl = Math.max(1, Number(getSetting('result_ttl_hours')) || 24);
  const videoTtl = Math.max(1, Number(getSetting('video_result_ttl_hours')) || 2);
  return (
    <LegalPage title="Chính sách quyền riêng tư"
      intro={`Trang này nói ${BRAND} dùng dữ liệu nào khi bạn dịch tài liệu, dùng Dịch Cabin và lồng tiếng video. App Android Dịch Cabin có chính sách riêng.`}
      sections={[
        ['Dữ liệu chúng tôi nhận', [
          'Tài khoản: tên, email và ảnh đại diện từ tài khoản Google bạn dùng để đăng nhập. Chúng tôi không nhận mật khẩu Google.',
          'Nội dung bạn đưa vào: tài liệu, ảnh, văn bản, video, link YouTube, âm thanh từ micro hoặc tab, và đoạn giọng mẫu nếu bạn chọn giọng của mình.',
          'Lịch sử sử dụng để tính tiền: tên file, số trang hoặc số phút, ngôn ngữ, model đã chọn, số credit đã trừ, thời điểm.',
          'Nạp tiền: thông tin giao dịch ngân hàng báo về (số tiền, nội dung chuyển khoản, mã tham chiếu, thời điểm). Chúng tôi không nhận thông tin thẻ hay mật khẩu ngân hàng.',
        ]],
        ['Dữ liệu được gửi tới đâu', [
          'Nội dung cần dịch được gửi qua kết nối mã hoá tới cổng dịch vụ AI ProxyAI, nơi dùng các mô hình của Google (Gemini) và OpenAI (GPT). Các bên này xử lý theo chính sách riêng của họ.',
          'Thông báo giao dịch nạp tiền đến từ dịch vụ SePay và ngân hàng nhận tiền.',
          'Chúng tôi không bán dữ liệu, không dùng nội dung của bạn cho quảng cáo.',
        ]],
        ['Thời gian giữ trên máy chủ', [
          'File tài liệu gốc: xoá khi dịch xong. Nếu việc dịch dừng giữa chừng, file được giữ để bạn bấm Dịch tiếp, theo cùng thời hạn dưới đây.',
          `Bản dịch tài liệu: xoá khi trình duyệt của bạn đã lưu xong, hoặc chậm nhất khoảng ${docTtl} giờ sau khi kết thúc.`,
          `Video, phụ đề, âm thanh lồng tiếng: video gốc xoá khi xử lý xong; từng phần kết quả xoá khi trình duyệt của bạn đã lưu, hoặc sau khoảng ${videoTtl} giờ.`,
          'Đoạn giọng mẫu: chỉ dùng cho video đó và xoá khi video kết thúc.',
          'Dịch Cabin: máy chủ không lưu âm thanh và lời nói.',
          'Thông tin tài khoản, lịch sử sử dụng và giao dịch được giữ để tính tiền và đối soát.',
          'Bản sao lưu hệ thống có thể giữ thêm một thời gian những dữ liệu còn trên máy chủ vào lúc sao lưu.',
        ]],
        ['Dữ liệu trên trình duyệt của bạn', [
          'Bản dịch, bản ghi Dịch Cabin và video đã lồng tiếng được lưu trong trình duyệt. Xoá dữ liệu trình duyệt hoặc đổi máy thì bạn không còn các bản này, nên hãy tải về những gì cần giữ.',
          'Trang dùng cookie đăng nhập và vài mục lưu tuỳ chọn. Không có cookie quảng cáo hay theo dõi.',
        ]],
        ['Quyền của bạn', [
          'Bạn có thể xoá bản đã lưu trong trang Lưu trữ, hoặc xoá dữ liệu trình duyệt.',
          'Bạn có thể yêu cầu xem, sửa hoặc xoá dữ liệu tài khoản qua email bên dưới. Một số thông tin giao dịch có thể phải giữ theo quy định về kế toán.',
        ]],
      ]} />
  );
}
