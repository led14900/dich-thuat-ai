import { siteUrl } from '@/components/site';
import { BRAND } from '@/components/format';

// Tóm tắt cho trợ lý AI và công cụ tìm kiếm (định dạng llms.txt). Đọc địa chỉ trang lúc chạy.
export const dynamic = 'force-dynamic';

export function GET() {
  const SITE = siteUrl();
  const body = `# ${BRAND}

> ${BRAND} (của Airender) là website dịch bằng AI cho người Việt, gồm ba công cụ trong một tài khoản: dịch tài liệu giữ nguyên định dạng, phiên dịch giọng nói trực tiếp (Dịch Cabin) và lồng tiếng video. Đăng nhập bằng Gmail, trả theo mức dùng bằng credit, không thuê bao.

## Công cụ

- Dịch tài liệu: PDF (cả bản scan), Word, ảnh. Giữ bảng, tiêu đề, công thức toán; xuất Word song ngữ 2 cột hoặc chỉ bản dịch. Tính tiền theo trang.
- Dịch Cabin: phiên dịch trực tiếp trên trình duyệt từ micro hoặc âm thanh tab (Zoom, Google Meet, YouTube, livestream); phụ đề song ngữ và giọng đọc bản dịch. Tính tiền theo phút.
- Lồng tiếng video: dán link YouTube hoặc tải video lên; chép lời, dịch phụ đề (.srt, .vtt) và lồng tiếng. Video dài làm từng phần.
- 18 ngôn ngữ, gồm tiếng Việt, Anh, Trung, Nhật, Hàn, Pháp, Đức, Thái, Lào, Khmer.

## Quyền riêng tư

- Máy chủ chỉ giữ tạm file trong lúc xử lý rồi xoá; kết quả lưu trên trình duyệt của người dùng.

## Trang

- [Trang chủ, bảng giá, câu hỏi thường gặp](${SITE}/)
- [Dịch tài liệu PDF, Word, ảnh scan](${SITE}/dich-tai-lieu)
- [Lồng tiếng video YouTube](${SITE}/long-tieng-video)
- [Dịch Cabin: phiên dịch trực tiếp trên web, có app Android](${SITE}/dich-cabin)
- [Đăng nhập](${SITE}/login)
`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
