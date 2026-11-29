# Moodle core changes

Repository `PDF_plugin` không sửa PHP core, database core hoặc theme core của Moodle. Chỉ có phần AMD Activity Chooser cần chép vào Moodle để mở chooser tùy chỉnh cho Quiz và Lesson.

## Ba file cần chép

| File trong repository | File đích trong Moodle |
|---|---|
| `moodle-core/public/course/format/amd/src/local/activitychooser/dialogue.js` | `public/course/format/amd/src/local/activitychooser/dialogue.js` |
| `moodle-core/public/course/format/amd/build/local/activitychooser/dialogue.min.js` | `public/course/format/amd/build/local/activitychooser/dialogue.min.js` |
| `moodle-core/public/course/format/amd/build/local/activitychooser/dialogue.min.js.map` | `public/course/format/amd/build/local/activitychooser/dialogue.min.js.map` |

## Hành vi đã thay đổi

Trong `submitAddSelectedModule()`:

- Khi URL có `add=quiz`, Moodle tải `local_microlearning/quizchooser`.
- Quiz vẫn giữ đủ 4 lựa chọn: thủ công, audio, record và PDF.
- Khi URL có `add=lesson`, Moodle mở chooser bài giảng thủ công hoặc bài giảng từ PDF.
- Các hoạt động khác vẫn chuyển hướng theo Moodle gốc.
- Nếu module tùy chỉnh không tải được, code fallback về URL gốc của Moodle.
- Có cờ `openingQuizChooser` để tránh mở hai modal khi người dùng click nhanh/double-click.

## Build

Từ thư mục plugin:

```powershell
npm install
npm run build:amd
```

Sau khi build, chép 3 file ở bảng trên vào Moodle rồi xóa cache:

```powershell
php admin/cli/purge_caches.php
```

Nhấn `Ctrl+F5` trong trình duyệt để tải AMD build mới.

## Hoàn tác

Khôi phục 3 file tương ứng từ bản Moodle gốc cùng phiên bản, sau đó chạy:

```powershell
php admin/cli/purge_caches.php
```

Không cần xóa plugin để hoàn tác phần thay đổi core.
