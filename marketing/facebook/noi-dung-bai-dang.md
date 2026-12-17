# Nội dung đăng Facebook cho Dịch AI

Ảnh đi kèm xuất ở mật độ 2x (cạnh ngang 2160–2400px, mỗi ảnh 1–2 MB): Facebook thu ảnh bảng tin về tối đa ~2048px, ảnh to hơn chỉ bị nén lại mạnh tay. Ảnh không lưu trong Git; tạo lại bằng `node marketing/facebook/render.js` (cần Playwright), file ra cùng thư mục. Tỉ lệ đúng chuẩn Facebook (4:5, 1:1, 1,91:1):

| File | Dùng cho |
|---|---|
| `banner-portrait-2160x2700.png` | Bài đăng trên trang/nhóm, quảng cáo bảng tin. Chiếm nhiều màn hình điện thoại nhất. |
| `banner-square-2160x2160.png` | Bài đăng, quảng cáo băng chuyền, Instagram. |
| `banner-landscape-2400x1256.png` | Bài chia sẻ link, quảng cáo dạng link, ảnh bìa sự kiện. Khổ này chỉ có chữ lớn (tiêu đề, giá, quà, tên miền) và không có mã QR, vì trên điện thoại ảnh chỉ còn ~360px bề ngang. |

Mã QR trên banner vuông/dọc dẫn tới https://dich.airender.vn (đã quét thử). Người xem trên điện thoại không quét được màn hình của chính họ, nên tên miền in to cạnh mã QR và bài đăng vẫn cần có link.

Các con số (nạp 1.500đ/credit tức 100 credit = 150.000đ, 1 credit = 1 USD phí AI, tặng 5 credit cho tài khoản mới, 18 ngôn ngữ) nằm ở một chỗ: `campaign.js`. Banner đọc số từ file này; `render.js` đối chiếu nó với bài đăng này và với cài đặt mặc định của web (`web/server/db.js`, `web/server/ingest.js`) rồi mới xuất ảnh, lệch chỗ nào thì dừng và báo chỗ đó. Đổi giá trong trang quản trị thì sửa `campaign.js` và bài đăng, chạy lại `render.js`.

"Hàng nghìn trang với 5 credit" là ước tính của trang cho model rẻ nhất đang bật (GPT-6 Luna, khoảng 0,0023 credit một trang A4 chữ dày, song ngữ); trang ít chữ thì rẻ hơn, model đắt thì ít trang hơn nhiều. Đổi bảng giá model thì kiểm tra lại câu này.

---

## Bài 1: Bài đăng chính (trang cá nhân / fanpage)

Ai từng dịch một file PDF dài chắc biết cảnh này: copy sang công cụ dịch thì bảng vỡ, tiêu đề lẫn vào đoạn văn, công thức thành một dãy ký tự lạ. Dịch xong lại mất cả buổi căn chỉnh.

Mình làm Dịch AI để bỏ bước đó.

Tải PDF, Word hoặc ảnh chụp lên, chọn ngôn ngữ, vài phút sau nhận file Word đã dịch:
✅ Giữ cấu trúc bảng, tiêu đề, danh sách như bản gốc
✅ Công thức toán ra phương trình thật trong Word, bấm vào sửa được
✅ Dịch được cả bản scan và ảnh chụp bằng điện thoại
✅ Chọn song ngữ 2 cột để đối chiếu, xen kẽ, hoặc chỉ bản dịch
✅ 18 ngôn ngữ, dịch qua lại theo chiều nào cũng được

Chỉ trả cho phần đã dịch xong (theo token thực tế), không thuê bao. Hết credit giữa chừng thì phần đã dịch vẫn tải về được.

🎁 Tài khoản Google đăng ký lần đầu được tặng 5 credit dịch thử, ước tính đủ khoảng hai nghìn trang với model rẻ nhất (tuỳ độ dày chữ).
💰 Đang khuyến mại: nạp 100 credit chỉ 150.000đ.

File gốc bị xoá khỏi máy chủ ngay khi dịch xong. Bản dịch chuyển về lưu trong trình duyệt bạn đang dùng rồi xoá khỏi máy chủ (chậm nhất sau 24 giờ nếu chưa mở lại). Bản lưu trên trình duyệt không tự sang máy khác, nên tải file Word / Markdown về nếu cần giữ lâu.

👉 Dịch thử: https://dich.airender.vn

---

## Bài 2: Bản ngắn (đăng lại, nhóm)

Đăng Story thì chưa có mẫu ảnh dọc 9:16; dùng chữ ngắn này kèm nhãn dán liên kết (link sticker) tới trang, vì người xem không bấm được địa chỉ in trên ảnh.

Dịch PDF, Word, ảnh scan sang tiếng Việt mà vẫn giữ bảng và công thức.
Nhận file Word, có bản song ngữ 2 cột để đối chiếu.

Tài khoản Google mới nhận 5 credit dịch thử. Nạp 100 credit chỉ 150k.
👉 https://dich.airender.vn

---

## Bài 3: Cho sinh viên, giảng viên, người làm nghiên cứu

Đọc paper tiếng Anh mà công thức nhiều, dịch kiểu copy-paste là hỏng hết phần toán.

Dịch AI đọc công thức thành LaTeX, chỉ dịch phần chữ, giữ nguyên ký hiệu. Kết quả có 2 file:
📄 Word: công thức là phương trình thật, như khi gõ bằng Insert → Equation
📝 Markdown: giữ nguyên `$...$`, mở bằng Obsidian, Typora hay VS Code là thấy công thức

Chọn song ngữ 2 cột để đọc bản gốc và bản dịch cạnh nhau. Bài giảng chụp bằng điện thoại cũng dịch được.

Tài khoản Google đăng ký lần đầu được tặng 5 credit dịch thử.
👉 https://dich.airender.vn

---

## Bài 4: Cho dân văn phòng, xuất nhập khẩu, pháp lý

Hợp đồng, catalogue, hướng dẫn kỹ thuật bằng tiếng Trung, Nhật, Hàn, Anh... cần bản tiếng Việt gửi sếp hay khách trong ngày?

Tải file lên Dịch AI, chọn chuyên ngành (pháp lý, tài chính, logistics, kỹ thuật, y khoa...), nhận lại file Word giữ cấu trúc bản gốc: bảng giá vẫn là bảng, điều khoản giữ số thứ tự (nên đối chiếu lại số liệu trước khi gửi đi). Cần dịch ngược từ tiếng Việt sang ngôn ngữ khác cũng được.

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
📊 Bảng giá vẫn là bảng, điều khoản giữ số thứ tự, tiêu đề giữ cấp như bản gốc
🔁 Chọn song ngữ 2 cột để đối chiếu từng câu trước khi gửi đi
🌏 18 ngôn ngữ, dịch tiếng Việt sang tiếng Anh, Trung, Nhật, Hàn... cũng được
🏷️ Chọn chuyên ngành: pháp lý, tài chính, logistics, kỹ thuật, xây dựng...

Vì là token dư nên giá rất mềm: nạp 100 credit chỉ 150.000đ, dịch một trang A4 chỉ từ vài đồng (tuỳ model bạn chọn). Không thuê bao, dịch bao nhiêu trả bấy nhiêu.

🎁 Tài khoản Google mới được tặng 5 credit dịch thử, ước tính đủ khoảng hai nghìn trang với model rẻ nhất.

Tài liệu công ty thì yên tâm: file gốc xoá khỏi máy chủ ngay khi dịch xong, bản dịch được lưu về trình duyệt của bạn rồi xoá khỏi máy chủ (chậm nhất sau 24 giờ). Bản lưu chỉ nằm trên trình duyệt đó, nên tải file Word về nếu cần giữ lâu.

App mới ra nên chắc chắn còn chỗ chưa ổn. Mời anh em vào dùng thử, góp ý thẳng tay giúp mình: chỗ nào dịch chưa chuẩn, chỗ nào khó dùng, cần thêm tính năng gì cứ bình luận ngay dưới bài này 👇

Trên điện thoại đã mở trang dùng được luôn, thêm ra màn hình chính như một app. Nếu mọi người thấy okie, mình sẽ làm thêm nhiều thứ hay ho nữa. Dùng thấy được thì ủng hộ mình bằng cách giới thiệu đồng nghiệp nhé 🙏
👉 https://dich.airender.vn

**Bản ngắn cho Meta Ads** (văn bản chính):
> Dư token Gemini, GPT nên mình làm app dịch tài liệu giá gốc. PDF, Word, ảnh scan ra file Word giữ bảng. Tặng 5 credit.

**Phương án kêu gọi góp ý** (văn bản chính):
> Dư token Gemini, GPT nên mình làm app dịch tài liệu giá gốc. Mời anh em dùng thử và góp ý giúp mình nhé.

**Dòng tiêu đề:**
- Dư token AI, làm app dịch giá gốc
- Dịch hợp đồng, báo giá giữ nguyên bảng
- Tặng 5 credit dịch thử miễn phí

**Nhắm đối tượng gợi ý:** 23–45 tuổi; nhân viên văn phòng, hành chính, thư ký, trợ lý, xuất nhập khẩu, mua hàng, kế toán, pháp chế; sở thích Microsoft Office, xuất nhập khẩu, thương mại quốc tế, tiếng Trung, tiếng Nhật, tiếng Hàn.

---

## Bài 6: Mở web chia sẻ anh em, chạy trên máy tính tại nhà

Đi kèm bộ ảnh `banner-ai-*.png` (tạo bằng `node marketing/facebook/render-ai.js`): lõi AI ở giữa, lời chào nhiều thứ tiếng chảy vào, ra "Xin chào!" tiếng Việt. Banner không nhắc chuyện dư token, chuyện đó chỉ kể trong bài.

Web hiện dịch bằng model GPT và Gemini. Claude chỉ có trong câu mở đầu (quota dư của bản thân), không có trong danh sách model trên web, nên đừng ghi "dịch bằng Claude".

**Bản đầy đủ:**

Do dư token GPT và Gemini, cùng thừa quota Claude, ứng dụng dịch thuật AI lần trước mình share được anh em quan tâm khá nhiều. Nên nay mình build hẳn một website để chia sẻ anh em dùng, khỏi phải cài đặt gì.

Đặc biệt: website này được host ngay trên máy tính tại nhà mình 🏠 Anh em thử truy cập xem tốc độ thế nào nhé!

Dịch AI làm được gì:
📄 Tải PDF, Word, ảnh chụp hoặc bản scan lên, nhận lại file Word đã dịch
📊 Giữ nguyên bảng, tiêu đề, danh sách; công thức toán ra phương trình thật trong Word
🔁 Chọn song ngữ 2 cột để đối chiếu, xen kẽ, hoặc chỉ bản dịch
🌏 18 ngôn ngữ, dịch qua lại chiều nào cũng được: Anh, Trung, Nhật, Hàn, Pháp, Đức, Thái...
🤖 Chọn model GPT hoặc Gemini tuỳ tài liệu: model rẻ cho tài liệu thường, model mạnh cho tài liệu khó
📱 Điện thoại mở trang là dùng được, thêm ra màn hình chính như một app

🎁 Tài khoản Google mới được tặng 5 credit dịch thử, ước tính đủ khoảng hai nghìn trang với model rẻ nhất (tuỳ độ dày chữ). Chỉ trả cho phần đã dịch xong, không thuê bao.

Riêng tư: file gốc xoá khỏi máy chủ ngay khi dịch xong, bản dịch lưu về trình duyệt của anh em rồi xoá khỏi máy (chậm nhất sau 24 giờ). Tải file Word về nếu cần giữ lâu.

Vì chạy trên máy nhà nên có lúc mạng nhà mình chập chờn hoặc nhiều người dịch cùng lúc sẽ chậm hơn. Anh em vào thử rồi bình luận giúp mình: mở trang nhanh hay chậm, dịch mất bao lâu, đang dùng mạng gì (Viettel, VNPT, FPT, 4G...). Có lỗi hay cần thêm tính năng gì cứ góp ý thẳng tay nhé 👇

👉 https://dich.airender.vn

**Bản ngắn (đăng nhóm):**

Dư token GPT, Gemini và quota Claude, mình build web dịch tài liệu AI chia sẻ anh em. Web chạy trên máy tính tại nhà mình, anh em vào thử xem tốc độ thế nào nhé!
PDF, Word, ảnh scan ra file Word giữ nguyên bảng, công thức. 18 ngôn ngữ. Tài khoản Google mới tặng 5 credit dịch thử.
👉 https://dich.airender.vn

**Bình luận ghim:**

Link: https://dich.airender.vn
Anh em báo giúp mình tốc độ mở trang và thời gian dịch, kèm nhà mạng đang dùng. Gặp lỗi cứ chụp màn hình bình luận ở đây, mình xem ngay.

**Văn bản chính cho Meta Ads** (dưới 125 ký tự):
> Web dịch tài liệu AI chạy trên máy nhà mình. PDF, Word, ảnh scan giữ nguyên bảng. Tặng 5 credit thử.

**Dòng tiêu đề:**
- Web dịch AI chạy tại nhà, thử tốc độ
- Dịch PDF, Word giữ nguyên bảng
- Tặng 5 credit dịch thử

**Hashtag:** #DichAI #DichTaiLieu #DichThuatAI #SelfHosted #GPT #Gemini

---

## Quảng cáo trả phí (Meta Ads)

**Văn bản chính** (hiện trên ảnh, nên dưới 125 ký tự):
> Dịch PDF, Word, ảnh scan bằng AI. Giữ bảng, tiêu đề, công thức. Tài khoản mới tặng 5 credit.

**Phương án khác:**
> Nhận file Word đã dịch, giữ cấu trúc bản gốc. 18 ngôn ngữ. Nạp 100 credit chỉ 150k.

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
Tài khoản Google mới được tặng 5 credit, ước tính đủ khoảng hai nghìn trang với model rẻ nhất. Ai gặp lỗi khi dịch cứ bình luận ở đây, mình xem ngay.

---

## Hashtag (chọn 3–5 cái, đừng dùng hết)

#DichTaiLieu #DichPDF #DichThuatAI #DichAI #SongNgu #HocTiengAnh #XuatNhapKhau #NghienCuuKhoaHoc
