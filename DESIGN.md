# Nǐ hǎo: hệ thống thiết kế

Web tự học tiếng Trung cho người Việt. Đây là giao diện để **làm việc** (học, ôn, luyện mỗi ngày), nên ưu tiên dễ đọc, nhất quán, phản hồi nhanh; cá tính nằm ở chi tiết nhỏ, không ở hiệu ứng.

Mọi giá trị dưới đây là biến CSS trong `css/tokens.css` (`:root` và `:root[data-theme="dark"]`), dùng chung cho app và trang giới thiệu ([docs/trang-gioi-thieu.md](docs/trang-gioi-thieu.md)). Khi thêm thành phần mới, dùng biến, không gõ số cứng.

## Màu

| Biến | Dùng cho |
|---|---|
| `--bg`, `--surface`, `--surface-2`, `--surface-3` | Nền trang, thẻ, nền phụ (ô, thanh tab), nền nhấn |
| `--text`, `--text-2`, `--muted` | Chữ chính, chữ phụ, chú thích |
| `--border`, `--border-strong` | Viền thẻ, viền nút |
| `--border-input` | Viền ô nhập (ô tìm, ô chọn, ô số): đậm hơn để đạt 3:1 |
| `--cta`, `--on-cta` (vàng) | Chỉ cho **một** hành động chính mỗi màn hình |
| `--primary` (đỏ son) | Huy hiệu đếm thẻ, mục đang phát, nhấn phụ |
| `--green` / `--danger` / `--gold` / `--blue` | Đúng, sai, đang học/nhắc nhở, thông tin |
| `--tone1`…`--tone5` | Màu thanh điệu của pinyin (1 xanh dương, 2 xanh lá, 3 tím, 4 đỏ, nhẹ xám đậm) |
| `--hero-from`, `--hero-to`, `--hero-ink`, `--hero-sub` | Khối kêu gọi cuối trang giới thiệu |
| `--selected`, `--on-selected` | Mục đang chọn: tab, chip, đáp án đã chọn, số câu, nút cài đặt |

App và trang giới thiệu dùng chung bộ màu gấu trúc (`data-skin="panda"`) và chung lựa chọn sáng/tối; lần đầu là nền tối. Nút chính màu `--cta` (vàng), chữ `--on-cta`. Thanh trạng thái điện thoại (`theme-color`) đổi theo.

## Chữ

- Giao diện: **Be Vietnam Pro**, đậm tối đa 700. Link phông con chứa ǎ ǐ ǒ ǔ ǚ phải đứng trước link phông chính. Chữ Hán: **Noto Sans SC** (`.zh`), chữ Khải cho trang trí (`.zh-serif`).
- Cỡ chữ Hán nhân với `--zh-scale` (Cài đặt → Cỡ chữ Hán: 1 / 1,2 / 1,4).
- Tiêu đề `text-wrap: balance`; đoạn mô tả tối đa ~68 ký tự một dòng.

### Thứ bậc một từ

Luôn theo thứ tự, mỗi lớp khác nhau rõ:

1. **Chữ Hán**: lớn nhất, Noto Sans SC, màu chữ chính.
2. **Pinyin**: đậm, tô màu theo thanh điệu (`pyHtml()`).
3. **Hán Việt**: phần tử `.hv`, có nhãn nhỏ **HV** đứng trước, không nghiêng (để không lẫn với pinyin thanh nhẹ).
4. **Nghĩa**: màu chữ chính; từ loại là chú thích `--muted`.

Câu ví dụ: chữ Hán màu chữ chính, pinyin tô màu thanh, nghĩa ở dòng dưới.

## Khoảng cách, bo góc, đổ bóng

- Khoảng cách theo thang 4px: `--space-1` (4) … `--space-7` (48).
- Bo góc 3 mức: `--radius-sm` 12px (nút, ô nhập, ô nhỏ), `--radius` 16px (thẻ), `--radius-lg` 22px (khối lớn, bảng trượt, hộp thoại). Viên thuốc (`999px`) cho nhãn và chip.
- Bóng: `--shadow-sm` (thẻ), `--shadow` (nổi khi trỏ), `--shadow-lg` (bảng nổi, hộp thoại).

## Icon

Bộ icon nét mảnh 24×24 vẽ riêng trong `js/ui.js`, nét 1,8, gọi bằng `ic("tên")`. Không dùng emoji thay icon trong thành phần mới.

## Điều hướng

- **Máy tính**: thanh bên 7 mục: Trang chủ, Học, Luyện tập, Ôn tập, Thi thử, Từ điển, và Cài đặt ở dưới cùng. Không thêm mục con vào thanh bên.
- **Dải chip** ở đầu trang (mọi cỡ màn, `SUB` trong `js/app.js`) chứa mục con. *Học*: Lộ trình · Bài học · Từ vựng · Hội thoại · Đọc hiểu · Video · Pinyin · Bộ thủ. *Luyện tập*: Dạng bài · Luyện viết · Luyện nói · Sổ tay.
- **Điện thoại**: thanh tab 5 mục (Trang chủ, Học, Ôn tập, Luyện tập, Thêm). Bảng «Thêm» chỉ có những mục chưa nằm ở thanh tab hay dải chip.
- **Địa chỉ gốc** luôn mở trang giới thiệu, app ở `#/…`; app đã cài lên máy thì vào thẳng app. Máy đã học dở thì nút chính của trang giới thiệu là «Học tiếp».
- **Trang chủ app** chỉ có việc hôm nay, bốn thói quen, video và tiến độ; số liệu khác ở trang Thống kê.
- **Luyện tập**: 10 dạng bài, mỗi dòng có lựa chọn HSK 2.0 / HSK 3.0; chuẩn dùng gần nhất được nhớ lại.

## Chuyển động

Nguyên tắc: ít mà có lý do. Đổi tab và phím tắt **không** có hiệu ứng; chuyển trang thì ngắn (dưới 0,4 giây) và không chặn thao tác tiếp theo.

| Biến | Giá trị | Dùng cho |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Phản hồi, hiện ra, bật về |
| `--ease-spring` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | Hộp thoại bật ra, gấu trúc ló lên |
| `--ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | Nội dung cũ rời đi khi chuyển trang |
| `--ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` | Bảng «Thêm» trượt lên |
| `--dur-press` | 120ms | Co lại khi nhấn (`:active`) |
| `--dur-fast` | 180ms | Đổi màu, khung nhận xét hiện ra |
| `--dur-base` | 250ms | Bật về sau khi vuốt, mũi tên mở/đóng |

- Chỉ animate `transform` và `opacity`; không dùng `transition: all`.
- Hiệu ứng hover luôn nằm trong `@media (hover: hover) and (pointer: fine)` để không bị «dính» trên điện thoại.
- Chuyển trang trong app: `Motion.dir()` chọn hướng (vào bài thì tiến, ra thì lùi, cùng cấp thì mờ), đổi tab trong một trang thì không chạy. Thanh điều hướng đứng yên.
- Màn kết quả dùng `UI.resultArt(đạt, tỉ lệ)`; số cần đếm lên gắn `data-count`. Lớp chuyển động dùng chung ở `css/motion.css`.
- Trang giới thiệu có hai nút nổi: «Xem tự chạy» (trái) tự cuộn qua từng cảnh, dừng ngay khi cuộn tay, chạm hoặc bấm phím; trợ lý gấu trúc (phải) là bảng `popover` dẫn tới 5 chỗ hay cần, không phải khung chat. Màn dưới 1344px có lề hẹp hơn nút, nên gấu trúc nằm trên header (`.guide-top`) và nút tự chạy ẩn khi đã cuộn. Nội dung cố định ở hai góc dưới phải chừa chỗ cho hai nút này. Bắt đầu cuộn thì nút tự chạy thu thành nút tròn 44px; trên điện thoại nó ẩn đi trừ khi đang chạy.
- Thẻ học (hero, xấp thẻ, thẻ ôn tập) luôn là giấy, kể cả nền tối, để màu thanh điệu đọc được. Các phần cùng mục hiện so le 60ms qua `--i`; gấu trúc thở lệch nhịp qua `--phase`.
- Câu mới trong bài luyện hiện cả cụm cùng lúc, mờ từ 0,4 (không từ 0) để không chớp trống.
- Có `prefers-reduced-motion`: bỏ chuyển động vị trí và co giãn (rung khi sai, co khi nhấn, bảng trượt chỉ mờ dần), giữ đổi màu và mờ dần.
- Sai: rung ±3px trong 180ms; đúng: dấu ✓ bật nảy và tự vẽ trong 250ms. Pháo giấy chỉ ở màn kết quả khi đạt. Khung chờ tải: mờ nhịp 1.2s, trễ 300ms.

## Cử chỉ

- **Ôn tập**: thẻ đã lật vuốt phải = Tốt, vuốt trái = Quên. Kéo đủ 35% bề rộng hoặc vuốt nhanh thì chấm; chưa đủ thì bật về. Trả lời sai thì không vuốt phải được (có lực cản).
- **Sắp xếp câu**: kéo cụm bằng Pointer Events, bóng kéo đi bằng `transform`, có vạch báo chỗ chèn; thả xong cụm trượt về chỗ mới.
- **Bảng «Thêm»**: kéo tay nắm xuống để đóng; nền mờ nhạt dần theo quãng kéo.

## Điện thoại

- `viewport-fit=cover` + `env(safe-area-inset-*)` cho tai thỏ, vạch Home, cạnh cong khi xoay ngang.
- `100dvh` thay `100vh`; ô nhập tối thiểu 16px trên màn cảm ứng (iPhone không tự phóng to).
- `touch-action: manipulation` cho mọi thứ bấm được; nhãn nút không bị bôi chọn khi giữ tay.

## Trò chơi Mưa từ vựng

Thế giới riêng (retro, nền tím than, font Press Start 2P chỉ tải khi mở trò chơi). Hiệu năng: nền tĩnh và chữ trên bong bóng vẽ sẵn một lần; khi tạm dừng không vẽ lại; sân chơi trên điện thoại tính theo vùng nhìn thấy thật để bàn phím không che ô gõ.
