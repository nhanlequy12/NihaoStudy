# Linh vật gấu trúc của Nǐ hǎo

Ảnh 3D tạo xong thì bỏ vào `public/mascot/`, đặt đúng tên tệp trong bảng dưới. Trong lúc chờ, trang dùng bản SVG tạm vẽ bằng `node docs/mascot/panda-svg.mjs`.

## Nhân vật

- Gấu trúc con **tròn vo, mũm mĩm**: đầu tròn to hơn nửa chiều cao, má phính, thân như quả bóng, bụng phệ, tay chân ngắn mập. Nhìn từ xa chỉ thấy các hình tròn, không có góc cạnh, không thấy cổ.
- Mắt đen láy ánh nâu, đặt thấp và cách xa nhau, có hai đốm sáng, **không có viền trắng quanh mắt** (dễ thành trợn mắt). Quầng mắt nhỏ, xuôi ra ngoài và xuống dưới. Mũi, miệng nhỏ xíu nằm sát nhau. Má hồng.
- **Dấu nhận diện:** khăn quàng đỏ son `#d63d2a`, huy hiệu tròn vàng `#f2b632` khắc chữ 你. Có ở mọi tư thế, trừ khi bị cảnh che.
- Lông trắng ngà `#f8f3ea`, phần đen ngả tím than `#322f3d`, không dùng đen tuyền.
- Không làm giống linh vật của trang khác: không khăn xanh, không huy hiệu dấu tick, không mèo.

## Cách tạo

1. Tạo tư thế `cheer` trước và chọn một ảnh ưng ý làm ảnh gốc.
2. Đưa ảnh gốc vào làm ảnh tham chiếu nhân vật cho các tư thế còn lại, để cùng một chú gấu.
3. Ghép **phần chung** với **phần tư thế** trong bảng.

**Phần chung (dán vào mọi prompt):**

> Cute 3D rendered baby panda mascot, extremely round and chubby like a plush ball, oversized round head wider than tall with puffy cheeks, ball-shaped body with a big belly, no visible neck, very short stubby arms and legs, soft matte plush-vinyl toy material, glossy dark eyes with a warm brown glow and two highlights, eyes set low and wide apart, small soft eye patches sloping outward and down, rosy cheeks, tiny black nose, ivory-white and warm charcoal fur, wearing a vermilion red scarf with a round gold medallion engraved with the Chinese character 你. Soft key light from the upper left, gentle warm rim light, subtle ambient occlusion. Full subject in frame with a small margin, isolated on a transparent background, no ground, no text other than what is described, no watermark.

**Phần loại trừ (nếu công cụ có ô negative):**

> slim body, long limbs, visible neck, white sclera, staring eyes, angry look, cat, green scarf, check mark badge, extra limbs, extra fingers, realistic fur, dark mood, background scenery, latin text, blurry, cropped

## Các tư thế

| Tệp | Chỗ dùng | Phần tư thế |
|---|---|---|
| `ride.webp` | Hero | sitting on a large tilted flying paper flashcard with a thin red border and the character 飞, one paw waving, the other holding the edge, scarf blowing back in the wind, joyful open mouth |
| `cards.webp` | Thẻ từ vựng | standing and hugging a fan of three ivory flashcards showing 山, 茶, 灯, proud smile |
| `exam.webp` | Đề thi thử | sitting at a small wooden desk, writing on an exam sheet with a pencil, small alarm clock beside it, focused look with the tongue slightly out |
| `mic.webp` | Luyện nói | holding a retro gold microphone with both paws, singing with eyes closed happily |
| `listen.webp` | Luyện nghe | wearing big gold and red headphones, head tilted, content smile, one paw touching the headphone |
| `flag.webp` | Kế hoạch mỗi ngày | standing on three steps of jade blocks, raising a gold triangular flag, confident look |
| `trophy.webp` | Bảng phút học | hugging a gold trophy bigger than its body, delighted |
| `books.webp` | Cảnh "nỗi đau" | napping on a tall stack of colourful books, cheek squished on the cover, eyes closed |
| `cheer.webp` | Kết trang, kết quả đạt | jumping with both arms raised, wide open smile, scarf bouncing |
| `peek.webp` | Cảnh chuyển, góc thẻ | only the head and two paws peeking over a straight horizontal edge, bottom of the image cut flat at that edge, curious look upward |
| `assist.webp` | Nút trợ lý | bust portrait from the chest up, facing the camera, one paw waving |

## Yêu cầu tệp

- WebP nền trong suốt, cạnh dài 1024px; riêng `assist` thêm bản `assist-256.webp`.
- Mỗi ảnh dưới 150KB, `ride` dưới 200KB vì hiện ngay đầu trang.
- Cắt sát nhân vật, chừa lề khoảng 3%. `peek` phẳng mép dưới, không chừa lề dưới.
- Chữ Hán trong ảnh hay bị công cụ vẽ sai nét. Kiểm từng chữ; nếu sai thì để thẻ và huy hiệu trống, chữ sẽ được chồng lên bằng SVG.
