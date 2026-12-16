# Nội dung đăng Facebook cho Dịch AI

Ảnh đi kèm xuất 4K, cạnh ngang 3840px. Ảnh nặng (~19 MB) nên không lưu trong Git; tạo lại bằng `node marketing/facebook/render.js` (cần Playwright), file ra cùng thư mục. Tỉ lệ đúng chuẩn Facebook (4:5, 1:1, 1,91:1); Facebook tự thu nhỏ khi hiển thị:

| File | Dùng cho |
|---|---|
| `banner-portrait-3840x4800.png` | Bài đăng trên trang/nhóm, quảng cáo bảng tin. Chiếm nhiều màn hình điện thoại nhất. |
| `banner-square-3840x3840.png` | Bài đăng, quảng cáo băng chuyền, Instagram. |
| `banner-landscape-3840x2010.png` | Bài chia sẻ link, quảng cáo dạng link, ảnh bìa sự kiện. |

Mã QR trên banner dẫn tới https://dich.airender.vn (đã quét thử). Người xem trên điện thoại không quét được màn hình của chính họ, nên bài đăng vẫn cần có link.

Các con số trong bài lấy theo cài đặt hiện tại của trang: nạp 1.500đ/credit, tặng 5 credit khi đăng ký, 18 ngôn ngữ. Đổi giá trong trang quản trị thì sửa lại bài cho khớp.

---

## Bài 1: Bài đăng chính (trang cá nhân / fanpage)

Ai từng dịch một file PDF dài chắc biết cảnh này: copy sang công cụ dịch thì bảng vỡ, tiêu đề lẫn vào đoạn văn, công thức thành một dãy ký tự lạ. Dịch xong lại mất cả buổi căn chỉnh.

Mình làm Dịch AI để bỏ bước đó.

Tải PDF, Word hoặc ảnh chụp lên, chọn ngôn ngữ, vài phút sau nhận file Word đã dịch:
✅ Bảng, tiêu đề, danh sách nằm đúng chỗ như bản gốc
✅ Công thức toán ra phương trình thật trong Word, bấm vào sửa được
✅ Dịch được cả bản scan và ảnh chụp bằng điện thoại
✅ Chọn song ngữ 2 cột để đối chiếu, xen kẽ, hoặc chỉ bản dịch
✅ 18 ngôn ngữ, dịch qua lại theo chiều nào cũng được

Chỉ trả cho phần đã dịch xong (theo token thực tế), không thuê bao. Hết credit giữa chừng thì phần đã dịch vẫn tải về được.

🎁 Đăng nhập bằng Gmail là có sẵn 5 credit để dịch thử, đủ dịch hàng nghìn trang với model rẻ nhất.
💰 Đang khuyến mại: nạp 100 credit chỉ 150.000đ.

File gốc bị xoá khỏi máy chủ ngay khi dịch xong. Bản dịch lưu trong trình duyệt của bạn, bạn tự xoá lúc nào cũng được.

👉 Dịch thử: https://dich.airender.vn

---

## Bài 2: Bản ngắn (đăng lại, story, nhóm)

Dịch PDF, Word, ảnh scan sang tiếng Việt mà bảng và công thức vẫn đúng chỗ.
Nhận file Word, có bản song ngữ 2 cột để đối chiếu.

Đăng nhập Gmail nhận ngay 5 credit dịch thử. Nạp 100 credit chỉ 150k.
👉 https://dich.airender.vn

---

## Bài 3: Cho sinh viên, giảng viên, người làm nghiên cứu

Đọc paper tiếng Anh mà công thức nhiều, dịch kiểu copy-paste là hỏng hết phần toán.

Dịch AI đọc công thức thành LaTeX, chỉ dịch phần chữ, giữ nguyên ký hiệu. Kết quả có 2 file:
📄 Word: công thức là phương trình thật, như khi gõ bằng Insert → Equation
📝 Markdown: giữ nguyên `$...$`, mở bằng Obsidian, Typora hay VS Code là thấy công thức

Chọn song ngữ 2 cột để đọc bản gốc và bản dịch cạnh nhau. Bài giảng chụp bằng điện thoại cũng dịch được.

Đăng nhập Gmail là có sẵn 5 credit dịch thử.
👉 https://dich.airender.vn

---

## Bài 4: Cho dân văn phòng, xuất nhập khẩu, pháp lý

Hợp đồng, catalogue, hướng dẫn kỹ thuật bằng tiếng Trung, Nhật, Hàn, Anh... cần bản tiếng Việt gửi sếp hay khách trong ngày?

Tải file lên Dịch AI, chọn chuyên ngành (pháp lý, tài chính, logistics, kỹ thuật, y khoa...), nhận lại file Word giữ nguyên bố cục: bảng giá vẫn là bảng, điều khoản vẫn đánh số đúng. Cần dịch ngược từ tiếng Việt sang ngôn ngữ khác cũng được.

Chỉ trả cho phần đã dịch xong. Nạp 100 credit chỉ 150.000đ.
Tài liệu không bị giữ trên máy chủ: file gốc xoá ngay khi dịch xong.

👉 https://dich.airender.vn

---

## Bài 5: Quảng cáo cho dân văn phòng, kể chuyện "dư token"

Bài này nói thẳng vì sao giá rẻ, nên người đọc dễ tin hơn một bài khuyến mại thông thường. Hợp đăng trang cá nhân rồi chạy quảng cáo từ bài đó.

**Bản đầy đủ:**

Chuyện là mình đang dư khá nhiều token Gemini và GPT, để không thì phí. Nên mình viết luôn một ứng dụng dịch tài liệu cho anh em văn phòng dùng, tính đúng giá token chứ không cộng thêm.

Ai làm văn phòng chắc gặp cảnh này rồi: khách gửi hợp đồng tiếng Trung, catalogue tiếng Nhật, báo giá tiếng Anh, sếp cần bản tiếng Việt trước giờ họp. Copy vào công cụ dịch thì bảng vỡ, điều khoản nhảy lung tung, dịch xong mất thêm cả tiếng ngồi căn lại.

Dịch AI làm phần đó cho bạn:
📄 Tải PDF, Word hoặc ảnh chụp lên, nhận lại file Word đã dịch
📊 Bảng giá vẫn là bảng, điều khoản vẫn đánh số đúng, tiêu đề đúng chỗ
🔁 Chọn song ngữ 2 cột để đối chiếu từng câu trước khi gửi đi
🌏 18 ngôn ngữ, dịch tiếng Việt sang tiếng Anh, Trung, Nhật, Hàn... cũng được
🏷️ Chọn chuyên ngành: pháp lý, tài chính, logistics, kỹ thuật, xây dựng...

Vì là token dư nên giá rất mềm: nạp 100 credit chỉ 150.000đ, dịch một trang A4 chỉ từ vài đồng (tuỳ model bạn chọn). Không thuê bao, dịch bao nhiêu trả bấy nhiêu.

🎁 Đăng nhập Gmail là có sẵn 5 credit dịch thử, đủ dịch hàng nghìn trang với model rẻ nhất.

Tài liệu công ty thì yên tâm: file gốc xoá khỏi máy chủ ngay khi dịch xong, bản dịch được lưu về trình duyệt của bạn rồi xoá khỏi máy chủ (chậm nhất sau 24 giờ).

App mới ra nên chắc chắn còn chỗ chưa ổn. Mời anh em vào dùng thử, góp ý thẳng tay giúp mình: chỗ nào dịch chưa chuẩn, chỗ nào khó dùng, cần thêm tính năng gì cứ bình luận ngay dưới bài này 👇

Nếu mọi người thấy okie, mình sẽ làm tiếp app trên điện thoại và thêm nhiều thứ hay ho nữa. Dùng thấy được thì ủng hộ mình bằng cách giới thiệu đồng nghiệp nhé 🙏
👉 https://dich.airender.vn

**Bản ngắn cho Meta Ads** (văn bản chính):
> Dư nhiều token Gemini, GPT nên mình làm app dịch tài liệu giá gốc. PDF, Word, ảnh scan ra file Word giữ nguyên bảng biểu. Tặng 5 credit dùng thử.

**Phương án kêu gọi góp ý** (văn bản chính):
> Dư token Gemini, GPT nên mình làm app dịch tài liệu giá gốc. Mời anh em dùng thử, góp ý giúp. Okie mình làm tiếp app điện thoại.

**Dòng tiêu đề:**
- Dư token AI, làm app dịch giá gốc
- Dịch hợp đồng, báo giá giữ nguyên bảng
- Tặng 5 credit, dịch thử hàng nghìn trang

**Nhắm đối tượng gợi ý:** 23–45 tuổi; nhân viên văn phòng, hành chính, thư ký, trợ lý, xuất nhập khẩu, mua hàng, kế toán, pháp chế; sở thích Microsoft Office, xuất nhập khẩu, thương mại quốc tế, tiếng Trung, tiếng Nhật, tiếng Hàn.

---

## Quảng cáo trả phí (Meta Ads)

**Văn bản chính** (hiện trên ảnh, nên dưới 125 ký tự):
> Dịch PDF, Word, ảnh scan bằng AI. Bảng, tiêu đề, công thức giữ nguyên. Đăng nhập Gmail tặng 5 credit.

**Phương án khác:**
> Nhận file Word đã dịch, bố cục giống hệt bản gốc. 18 ngôn ngữ. Nạp 100 credit chỉ 150k.

**Dòng tiêu đề** (dưới ảnh, nên dưới 40 ký tự):
- Dịch tài liệu, giữ nguyên định dạng
- Dịch PDF sang Word trong vài phút
- Tặng 5 credit dịch thử miễn phí

**Mô tả:** dich.airender.vn · Chỉ trả phần đã dịch, không thuê bao

**Nút kêu gọi hành động:** Đăng ký (Sign up) hoặc Tìm hiểu thêm (Learn more)

**Link đích:** https://dich.airender.vn

**Gợi ý nhắm đối tượng:** 20–45 tuổi; sở thích: dịch thuật, xuất nhập khẩu, nghiên cứu khoa học, du học, giảng dạy, Microsoft Word, tiếng Trung, tiếng Nhật, tiếng Hàn.

---

## Bình luận ghim (đặt ngay dưới bài)

Link dịch thử: https://dich.airender.vn
Đăng nhập Gmail là có 5 credit, đủ dịch hàng nghìn trang với model rẻ nhất. Ai gặp lỗi khi dịch cứ bình luận ở đây, mình xem ngay.

---

## Hashtag (chọn 3–5 cái, đừng dùng hết)

#DichTaiLieu #DichPDF #DichThuatAI #DichAI #SongNgu #HocTiengAnh #XuatNhapKhau #NghienCuuKhoaHoc
