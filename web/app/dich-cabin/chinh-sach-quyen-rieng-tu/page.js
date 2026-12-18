// Chính sách quyền riêng tư của app Android "Dịch Cabin" (đường dẫn khai báo trên Google Play).
// Trang tĩnh, công khai.
import { BRAND } from '@/components/format';
import { siteUrl } from '@/components/site';

const TITLE = 'Chính sách quyền riêng tư – Dịch Cabin';
const DESCRIPTION = 'Ứng dụng Dịch Cabin dùng dữ liệu nào, gửi đi đâu và lưu ở đâu.';
const URL_PATH = '/dich-cabin/chinh-sach-quyen-rieng-tu';
export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL_PATH },
  // Khai báo lại: openGraph/twitter của trang ghi đè cả khối của layout, không gộp.
  openGraph: { type: 'website', locale: 'vi_VN', siteName: BRAND, url: URL_PATH, title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/opengraph-image.png'] },
};

function Section({ title, children }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <div className="mt-2 space-y-3">{children}</div>
    </section>
  );
}

export default function DichCabinPrivacyPage() {
  const site = siteUrl();
  return (
    <main className="wrap py-10 leading-relaxed text-ink/85">
      <h1 className="text-2xl font-bold text-ink">Chính sách quyền riêng tư – Dịch Cabin</h1>
      <p className="mt-1 text-sm text-muted">Hiệu lực từ ngày 18/12/2026 · Nhà phát triển: Phạm Ngọc Tú</p>

      <p className="mt-6">
        Dịch Cabin là ứng dụng Android dịch giọng nói trực tiếp, chép lời cuộc họp, tạo biên bản và dịch chữ qua
        camera. Trang này giải thích ứng dụng dùng những dữ liệu nào, gửi đi đâu và lưu ở đâu.
      </p>

      <Section title="1. Dữ liệu ứng dụng sử dụng">
        <ul className="list-disc space-y-2 pl-5">
          <li><b>Âm thanh từ micro:</b> chỉ thu khi bạn bấm bắt đầu Dịch, Hội thoại hoặc Ghi họp. Âm thanh được gửi trực tiếp tới dịch vụ AI để dịch hoặc chép lời.</li>
          <li><b>Hình ảnh từ camera:</b> dùng để đọc chữ. Việc đọc chữ và dịch chữ chạy hoàn toàn trên điện thoại; hình ảnh không được gửi đi và không được lưu.</li>
          <li><b>Tệp ghi âm bạn chọn:</b> chỉ gửi đi khi bạn yêu cầu chép lời tệp đó.</li>
          <li><b>Khoá API:</b> do bạn tự nhập, lưu mã hoá trên điện thoại và chỉ dùng để gọi dịch vụ AI bạn đã đăng ký.</li>
        </ul>
      </Section>

      <Section title="2. Dữ liệu được gửi tới đâu">
        <p>
          Âm thanh, tệp ghi âm và nội dung lời nói (khi tạo biên bản) được gửi qua kết nối mã hoá HTTPS tới cổng dịch
          vụ AI <b>ProxyAI</b> (proxyai.mailpilot.vn). Cổng này dùng các mô hình AI của Google để dịch, chép lời và tóm tắt.
        </p>
        <p>
          Lần đầu mở ứng dụng, Google ML Kit tải các gói dịch ngoại tuyến từ máy chủ Google. Việc này không gửi nội dung
          của bạn đi.
        </p>
        <p>
          Ứng dụng <b>không</b> có quảng cáo, <b>không</b> dùng công cụ phân tích hay theo dõi, <b>không</b> bán hoặc
          chia sẻ dữ liệu cho bên thứ ba vì mục đích quảng cáo.
        </p>
      </Section>

      <Section title="3. Dữ liệu lưu trên điện thoại">
        <p>
          Bản chép lời, bản dịch, biên bản và tệp ghi âm chỉ được lưu trong bộ nhớ riêng của ứng dụng trên điện thoại
          của bạn. Nhà phát triển không thu thập các dữ liệu này. Ứng dụng tắt sao lưu đám mây để dữ liệu không rời
          khỏi máy.
        </p>
      </Section>

      <Section title="4. Xoá dữ liệu">
        <p>Bạn có thể xoá từng phiên trong mục Lưu trữ, xoá khoá API trong Cài đặt, hoặc gỡ ứng dụng để xoá toàn bộ dữ liệu.</p>
      </Section>

      <Section title="5. Trẻ em">
        <p>Ứng dụng không dành cho trẻ em dưới 13 tuổi và không cố ý thu thập dữ liệu của trẻ em.</p>
      </Section>

      <Section title="6. Liên hệ">
        <p>
          Email: <a className="font-medium text-accent-dark underline" href="mailto:led14900@gmail.com">led14900@gmail.com</a> ·
          Website: <a className="font-medium text-accent-dark underline" href={site}>{new URL(site).host}</a>
        </p>
        <p className="text-sm text-muted">Chính sách có thể được cập nhật; ngày hiệu lực ở đầu trang sẽ thay đổi theo.</p>
      </Section>
    </main>
  );
}
