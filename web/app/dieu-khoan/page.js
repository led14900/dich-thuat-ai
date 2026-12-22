import LegalPage from '@/components/legal/LegalPage';
import LEGAL from '@/server/legal';
import { BRAND } from '@/components/format';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Điều khoản sử dụng',
  description: `Điều khoản khi dùng ${BRAND}: tài khoản, credit, nội dung và trách nhiệm.`,
  alternates: { canonical: '/dieu-khoan' },
  robots: LEGAL.published ? undefined : { index: false, follow: false },
};

export default function TermsPage() {
  return (
    <LegalPage title="Điều khoản sử dụng"
      intro={`Khi dùng ${BRAND} (dịch tài liệu, Dịch Cabin, lồng tiếng video), bạn đồng ý với các điều khoản dưới đây.`}
      sections={[
        ['Tài khoản', [
          'Bạn đăng nhập bằng tài khoản Google và chịu trách nhiệm về việc dùng tài khoản đó.',
          'Chúng tôi có thể khoá tài khoản lạm dụng dịch vụ, gian lận khi nạp tiền hoặc vi phạm điều khoản.',
        ]],
        ['Credit và thanh toán', [
          '1 credit tương ứng 1 USD chi phí AI. Giá bán mỗi credit hiện ở trang nạp tiền lúc bạn nạp.',
          'Giá hiện trước khi làm là ước tính. Tài liệu trừ theo từng trang hoặc phần đã dịch; video trừ theo từng phần đã xong; Dịch Cabin trả trước từng phút và hoàn phần chưa dùng của phút cuối.',
          'Khi bạn tạo việc mới, phần ước tính của các việc đang chờ và đang chạy được giữ chỗ trong số dư.',
          `Hoàn tiền nạp: ${LEGAL.refundPolicy || '[chưa có, chủ trang điền]'}`,
        ]],
        ['Nội dung của bạn', [
          'Bạn giữ mọi quyền với nội dung của mình. Chúng tôi chỉ xử lý nội dung để trả kết quả cho bạn.',
          'Bạn chỉ đưa lên nội dung mà mình có quyền sử dụng, kể cả tài liệu và video của người khác.',
          'Chỉ dùng giọng mẫu của chính bạn. Không tạo giọng giả người khác.',
          'Không dùng dịch vụ cho nội dung trái pháp luật, lừa đảo hoặc xâm phạm người khác.',
        ]],
        ['Chất lượng và giới hạn', [
          'Kết quả do AI tạo ra và có thể sai. Với hợp đồng, y tế, pháp lý, tài chính, bạn cần người có chuyên môn kiểm tra lại.',
          'Dịch vụ có thể gián đoạn khi bảo trì hoặc khi nhà cung cấp AI gặp sự cố.',
          'Máy chủ không giữ kết quả lâu dài. Bạn tự tải về và giữ những bản cần thiết.',
        ]],
        ['Thay đổi điều khoản', [
          'Khi điều khoản thay đổi, ngày hiệu lực ở đầu trang được cập nhật.',
        ]],
      ]} />
  );
}
