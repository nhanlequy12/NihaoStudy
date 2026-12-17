# Trang giới thiệu Nǐ hǎo

Trang giới thiệu nằm ở `gioi-thieu.html`, app học vẫn ở `index.html`. Khách mới mở trang gốc được chuyển sang trang giới thiệu; người đã có tiến độ, app đã cài (PWA) và mọi đường dẫn `index.html#/...` vào thẳng app.

| Tệp | Vai trò |
|---|---|
| `css/tokens.css` | Design token: màu, chữ, khoảng cách, bo góc, bóng, chuyển động. Dùng chung cho app và trang giới thiệu |
| `css/landing.css` | Bố cục và thành phần |
| `css/landing-motion.css` | Mọi transition, keyframes và phần giảm chuyển động |
| `js/landing.js` | Hiện khi cuộn, viết chữ theo nét, các mockup bấm được |

## Chạy thử

Trang tĩnh, không cần cài gì và không có bước build. Ở thư mục gốc của dự án:

```powershell
python -m http.server 8787
```

Mở <http://localhost:8787/gioi-thieu.html>. Nên chạy qua máy chủ như trên thay vì mở thẳng tệp, vì service worker chỉ chạy trên `http`. Sửa tệp xong mà trang chưa đổi thì tải lại thêm một lần: service worker trả bản lưu trước rồi mới cập nhật.

Khi đổi chữ Hán hoặc thêm chữ mới, thêm chữ đó vào tham số `text=` của link Noto Sans SC trong `<head>`, nếu không sẽ hiện phông dự phòng.

## 1. Style cũ rút ra thành token

- **Màu:** giấy ấm `--bg`, đỏ son `--primary` (một hành động chính mỗi màn hình), xanh lá `--green` là màu nhấn duy nhất (đúng, đã xong), còn lại là thang xám ấm. `--tone1…5` là màu dữ liệu của thanh điệu, chỉ xuất hiện trên pinyin và biểu đồ thanh điệu.
- **Chữ:** Be Vietnam Pro và Noto Sans SC. 7 cỡ `--fs-xs … --fs-3xl`. Ngoại lệ duy nhất: chữ Hán trên thẻ ôn tập lớn gấp 1,6 lần `--fs-3xl`, vì chữ đó là hình chính của thẻ.
- **Khoảng cách:** `--space-1 … --space-9`, bội số của 4.
- **Bo góc:** 4, 8 (chi tiết nhỏ), 12 (nút, ô), 16 (thẻ), 22 (khối lớn, khung mockup). **Bóng:** `sm`, `base`, `lg`.
- **Chuyển động:** `--ease-out`, `--ease-in-out`, `--ease-drawer`; 120 / 160 / 220 / 400ms.

## 2. Animation và style cũ → phiên bản mới

| Cũ (app) | Ở đâu | Mới (trang giới thiệu) |
|---|---|---|
| Hoạt hình thứ tự nét (Hanzi Writer, tải CDN) | Luyện viết | Hero: 你好 tự viết từng nét, SVG nhúng sẵn, chỉ dùng `transform`, có nút viết lại |
| Thẻ chữ lật, `reveal` 160ms | Ôn tập | Khối Ôn tập: lật thẻ, mặt sau hiện so le |
| Vuốt thẻ trái/phải, bật về | Ôn tập | Khối Ôn tập: vuốt được bằng tay và chuột, có nút thay thế |
| `shake` ±3px 180ms, `fb-in` 120ms | Câu trả lời sai, phản hồi | Câu đố thanh điệu |
| Biểu đồ cao độ và trường độ | Giai đoạn 0, Bài 1 | Khối thanh điệu: chọn thanh, chấm chạy theo đường cao độ |
| `mic-ring` 1s | Luyện nói | Khối Luyện nói: vòng sóng chạy khi bấm |
| `result-in` 280ms (scale 0.97) | Màn kết quả | Khối Luyện nói: kết quả hiện ra sau khi máy nghe xong |
| Bảng tra nhanh `lk-pop` (mờ + trượt 4px) | Bài đọc | Khối bài đọc: khung tra luôn mở sẵn một từ, chỉ nội dung đổi nên trang không nhảy |
| Thanh tiến độ, dự báo, heatmap | Trang chủ, Thi thử | Bảng điểm thi thử và biểu đồ số từ: thanh chạy bằng `scaleX`. Khối Mỗi ngày đứng yên |
| Nhấn co 0.97, đổi màu 160ms | Mọi nút | Giữ nguyên, thêm nhấc 2px khi trỏ |
| Mũi tên `chev` xoay khi mở | Hội thoại, lộ trình | FAQ |
| Khối hero đỏ chuyển sắc, chữ 学 mờ | Trang chủ app | CTA cuối trang |
| `sheet` trượt từ dưới lên, `--ease-drawer` | Bảng «Thêm» | Menu điện thoại |
| `prefers-reduced-motion` | Toàn app | Giữ đổi màu và mờ dần, bỏ dịch chuyển |

Không đưa sang trang giới thiệu: `sk` (khung chờ tải, trang này không có gì phải chờ), trò chơi Mưa từ vựng (canvas, thế giới hình ảnh riêng), kéo thả sắp xếp câu. Cả ba vẫn nguyên trong app.

## 3. Biên bản duyệt của 3 Senior

Qua mốc khi cả ba DUYỆT với điểm từ 8, tối đa 3 vòng sửa mỗi mốc. Không mốc nào phải dùng tới vòng 3.

| Mốc | Vòng | Design | System | Content |
|---|---|---|---|---|
| 1. Hệ thống thiết kế | 1 | Chưa duyệt, 7,5 | Duyệt, 8,5 | Chưa duyệt, 7,5 |
| | 2 | Duyệt, 8,5 | (giữ kết quả vòng 1) | Duyệt, 8,5 |
| 2. Đầu trang và hero | 1 | Duyệt, 8,8 | Duyệt, 8,7 | Chưa duyệt, 7,8 |
| | 2 | (giữ kết quả vòng 1) | (giữ kết quả vòng 1) | Duyệt, 8,7 |
| 3. Toàn trang | 1 | Duyệt, 8,8 | Duyệt, 8,8 | Chưa duyệt, 7,9 |
| | **2** | **Duyệt, 9,0** | **Duyệt, 9,2** | **Duyệt, 8,6** |

### Kết luận cuối (2026-12-16)

**Senior Design: DUYỆT, 9/10.** Lỗi nghiêm trọng: không. Góp ý nhỏ, đã sửa: từ 准备 bị cắt đôi và dòng cuối lẻ chữ ở 375, số bị tách khỏi đơn vị, tiêu đề lệch mép với đoạn văn bên phải, đường kẻ hai cột ở Tài liệu, nhãn ĐẬU sát chữ, chưa ghi ngoại lệ cỡ chữ của thẻ ôn.

**Senior System: DUYỆT, 9,2/10.** Lỗi nghiêm trọng: không. Góp ý nhỏ, đã sửa: ba class và thuộc tính thừa; khi `landing.js` lỗi giữa chừng thì trang tự về bản không JavaScript.

**Senior Content: DUYỆT, 8,6/10.** Lỗi nghiêm trọng: không. Góp ý nhỏ, đã sửa: hai câu nói quá (âm Hán Việt có ở đa số từ, bài viết đoạn văn chỉ được máy kiểm tra sơ bộ) và năm câu gượng.

Các góp ý nhỏ được sửa sau khi duyệt và Lead tự kiểm lại, không gửi duyệt thêm vòng nữa.

### Số đo sau lần sửa cuối

| Hạng mục | Kết quả |
|---|---|
| Lighthouse mobile | Performance 98, Accessibility 100, Best Practices 100, SEO 100. LCP 1,8 giây, CLS 0 |
| Lighthouse desktop | 100 cả bốn mục. LCP 0,5 giây |
| axe | 0 lỗi ở 375 và 1440, sáng và tối, mở hết phần hỏi đáp |
| Tràn ngang | Không có ở 320, 375, 768, 1280, 1440 |
| Thao tác mockup | 162 bước ở 375 và 1440, có và không giảm chuyển động: 0 lỗi |
| `landing.js` lỗi | Đủ nội dung, menu ngang hiện lại |

Đo trên máy chủ cục bộ bằng Chrome. Chưa kiểm: Safari và iOS, Firefox, điện thoại thật, trình đọc màn hình thật, nâng cấp từ service worker v2 trên máy người dùng cũ.
