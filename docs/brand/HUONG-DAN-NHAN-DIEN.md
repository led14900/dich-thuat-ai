# Dịch AI — Hướng dẫn nhận diện (bản 2.0, tóm tắt)

Tài liệu ngắn cho người làm giao diện, banner, ảnh mạng xã hội. Thông số máy đọc: `tokens.json`. File logo: `web/public/brand/`.
Sinh lại logo: `python3 docs/brand/gen-logo.py <thư-mục-ra> BeVietnamPro-ExtraBold.ttf` (cần `pip install fonttools` và file font từ Google Fonts).

## 1. Thương hiệu nói gì

- **Định vị:** website dịch bằng AI cho người Việt, một tài khoản cho tài liệu, Dịch Cabin (dịch trực tiếp khi họp), lồng tiếng video. Trả theo mức dùng.
- **Tính cách:** rõ ràng, nhanh, đáng tin, thân thiện. *Là* trợ lý gọn gàng; *không là* công cụ kỹ thuật khô khan, cũng không màu mè.
- **Lời:** tiếng Việt có dấu, xưng "bạn", câu ngắn, trung tính. Không nói dịch bằng Claude (model trên web là GPT và Gemini).
- **Không ghi địa chỉ web** lên logo, banner, ảnh, video: địa chỉ còn có thể đổi.

## 2. Logo "D thoại"

Chữ **D** có lòng là bong bóng thoại, đuôi thoại ở chân chữ: một hình cho cả chữ viết (tài liệu) lẫn lời nói (Cabin, lồng tiếng).
**Chấm teal** là dấu nặng của chữ "Dịch": dịch sang tiếng Việt, đúng từng dấu. Trong chữ "Dịch AI" của logo, chữ i giữ chấm trên như chữ thường, còn dấu nặng là chấm teal, cùng hàng với chấm của biểu tượng.

| File | Dùng khi |
|---|---|
| `dich-ai-lockup-ngang(.svg / -dark / -mono)` | mặc định: header, ảnh chia sẻ, slide |
| `dich-ai-lockup-doc(...)` | khung vuông, ảnh đại diện lớn, standee |
| `dich-ai-symbol(...)` | chỗ hẹp, cạnh tên đã có sẵn (footer, trang đăng nhập) |
| `dich-ai-wordmark(...)` | hiếm; khi cần chỉ chữ |
| `dich-ai-favicon.svg`, `dich-ai-app-icon.svg`, `dich-ai-maskable.svg` | tab trình duyệt, icon cài đặt, Android |

- **Bản theo nền:** nền trắng/paper dùng bản màu; nền navy hoặc ảnh tối dùng `-dark` (chữ trắng, chấm `#2bbfb8`); in một màu, khắc, thêu dùng `-mono` (`currentColor`).
- **Cỡ nhỏ nhất:** biểu tượng 16 px; logo ngang cao 20 px (chữ cao ~13 px); nhỏ hơn thì dùng biểu tượng.
- **Vùng an toàn:** hai lần đường kính chấm ở mọi phía, đo từ hộp bao gồm cả đuôi và chấm.
- **Không được:** kéo méo, xoay, đổi màu ngoài bảng, thêm bóng/viền/glow, gõ lại chữ bằng font khác, tách chấm ra khỏi D, đặt lên nền rối không có lớp phủ.
- **Trong code React:** `components/BrandLogo.js` (`BrandLockup`, `BrandSymbol`, `tone="light" | "dark"`). `LogoMark` giữ tên cũ, trỏ tới biểu tượng mới.
- **Dịch Cabin (app Android)** là sản phẩm con: biểu tượng app giữ màu riêng như trên cửa hàng; mọi banner, trang giới thiệu dùng bảng màu Dịch AI.

## 3. Màu

| Vai | Mã | Dùng | Tương phản đo được |
|---|---|---|---|
| Navy (ink) | `#0b2545` | chữ chính, nút chính, nền khối tối | 14,59:1 trên paper |
| Teal (brand) | `#0e9f9a` | chấm logo, đồ hoạ, viền, icon | 3,09:1 trên paper, **không cho chữ nhỏ** |
| Teal chữ | `#0b7f7b` | chữ nhấn, nút teal chữ trắng | 4,84:1 với trắng |
| Teal sâu | `#096a67` | chữ nhỏ trên nền teal nhạt | 6,42:1 trên trắng |
| Teal sáng (nền tối) | `#2bbfb8` | chấm logo, chữ nhấn trên navy | 6,78:1 trên navy |
| Paper / trắng | `#f7f9fc` / `#fff` | nền | — |
| Muted | `#5b6b82` | chữ phụ | 5,43:1 trên trắng |
| Line | `#e3e8ef` | viền, kẻ | — |

Tỉ lệ: trắng/paper ~60, navy ~30, teal ~10. Vàng cam (amber) chỉ dùng cho banner khuyến mại. Không thêm xanh dương, tím hay gradient nhiều màu.

## 4. Chữ

Be Vietnam Pro (OFL, đủ dấu tiếng Việt), dự phòng `system-ui`. Tiêu đề 700 (hero 30–48 px, mục 30 px), nội dung 400 16 px, giãn dòng ≥ 1,15 cho tiêu đề vì dấu chồng (Ấ, Ễ, Ộ). Chữ trong logo là 800 đã chuyển thành nét vẽ.

## 5. Yếu tố đồ hoạ

- **Chấm dấu nặng:** chấm teal 6–8 px. Đầu nhãn nhỏ (`eyebrow`), sau vạch navy dưới tiêu đề mục (`h-bar`), chip trong ảnh chia sẻ.
- **Góc bong bóng:** bo 12 px, riêng góc dưới trái 3 px như đuôi chữ D (`bubble`). Dùng cho ô biểu tượng, số bước, chip. Không áp cho thẻ lớn.
- **Mạng nút và sóng âm** ở nền hero, banner: nét mảnh, độ đậm thấp, không lấn chữ. Không dùng hoạ tiết chìm lặp lại ở nền trang (đã thử và bỏ vì rối).

## 6. Hình ảnh

- **Linh vật robot** (thân trắng, kính navy, mắt và tai nghe teal, ăng-ten bong bóng thoại) là hình chính. Mỗi công cụ một tư thế: kính lúp (tài liệu), tay giữ tai nghe (Cabin), micro (lồng tiếng).
- **Cảnh giao diện mô phỏng** (khung tài liệu, phụ đề, trình phát video) bằng màu nhận diện.
- Không dùng ảnh người thật, ảnh stock, emoji trong giao diện. Logo hãng khác chỉ dùng ở dải "Dùng cùng công cụ bạn quen".

## 7. Bố cục

- Khung `wrap` rộng tối đa 1440 px; mục xen kẽ nền trắng và paper; tiêu đề mục căn giữa kèm `h-bar`.
- Mỗi mục một ý chính, một nút hành động chính (teal chữ trắng hoặc navy). Nút phụ viền xám.
- Điện thoại: chạm ≥ 44 px, ô nhập 16 px, không cuộn ngang, hiệu ứng nặng tắt ở màn nhỏ và khi bật giảm chuyển động.

## Giới hạn

- Chưa tra trùng logo hay nhãn hiệu: trước khi đăng ký hoặc in số lượng lớn, tra tại Cục Sở hữu trí tuệ (ipvietnam.gov.vn).
- Chưa có mã CMYK/Pantone; màu in cần in thử.
- Chưa thử logo khi khắc, thêu hay in trên chất liệu thật.
