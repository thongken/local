# PDF Quiz AI và Lecture PDF cho Moodle

Plugin Moodle `local_pdfquiz` dùng Python, LiteLLM và Gemini để đọc tài liệu PDF, tạo quiz Moodle và tạo bài giảng theo từng phần của tài liệu.

Repository này cũng chứa bản sao của các file AMD Activity Chooser cần chép vào Moodle core. Plugin phụ thuộc vào plugin `local_microlearning` vì Activity Chooser dùng module `local_microlearning/quizchooser` để giữ các lựa chọn Quiz hiện có.

## Tính năng

### Tạo Quiz

Khi giảng viên vào khóa học, bật chế độ chỉnh sửa, chọn **Thêm nội dung → Quiz → Thêm**, Activity Chooser hiển thị 4 lựa chọn:

1. **Thủ công**: mở form Quiz gốc của Moodle.
2. **Audio**: mở luồng tạo quiz bằng file audio của `local_microlearning`.
3. **Record**: mở luồng tạo quiz bằng bản ghi âm của `local_microlearning`.
4. **PDF**: mở `local_pdfquiz/quiz.php` để tạo quiz từ PDF bằng Gemini.

Luồng PDF hỗ trợ tải file mới hoặc chọn PDF đã có trong khóa học, chọn khoảng trang, chọn model, nhập API key, xem trước, tinh chỉnh bằng yêu cầu bổ sung rồi lưu thành Quiz Moodle thật.

### Tạo bài giảng từ PDF

Khi giảng viên chọn **Thêm nội dung → Lesson → Thêm**, Activity Chooser mở luồng chọn bài giảng:

- **Bài giảng thủ công**: mở form Lesson chuẩn của Moodle.
- **Bài giảng từ PDF**: mở `local_pdfquiz/lecture.php`.

Luồng PDF lecture xử lý toàn bộ khoảng trang đã chọn. Nội dung được chia thành nhiều phần; mỗi phần có:

- Lời giảng dễ hiểu, đi thẳng vào nội dung.
- Ví dụ và các ý cần nhớ.
- Bài tập kèm đáp án mong đợi và lời giải tham khảo.
- Một số câu hỏi trắc nghiệm do Gemini tự quyết định theo nội dung phần đó; người dùng không chọn số câu.

Nếu một lần gọi Gemini cho bài tập bị rate limit, hệ thống dùng bài tập dự phòng dựa trên nội dung nguồn thay vì làm hỏng toàn bộ bài giảng.

Trong bản xem trước, nhập yêu cầu rồi bấm **Chỉnh sửa bằng AI**. Bạn có thể ghép nhiều yêu cầu, chẳng hạn “Giải thích đáp án kỹ hơn; Viết lại toàn bộ bằng tiếng Việt”. Ô nhập hỗ trợ nhiều dòng và tối đa 6.000 ký tự. Hệ thống dùng bản nháp hiện tại, kể cả phần giảng viên đã sửa, để cập nhật tóm tắt, thẻ bài giảng, ví dụ, bài tập, lời giải và câu hỏi ôn tập. Bài dài được chia thành các nhóm nội dung. Nếu AI trả thiếu hoặc sai định dạng, hệ thống thử lại phần lỗi và chỉ thay bản nháp khi nhận đủ kết quả hợp lệ.

### Kiểm chéo quiz bằng model thứ hai (chạy khi bấm nút)

Ở màn hình review của giảng viên có nút **Kiểm chéo bằng AI**, dùng được cho cả quiz từ PDF lẫn quiz từ Audio/Record. Mặc định hệ thống **không** tự kiểm chéo để tiết kiệm token. Chỉ khi bấm nút, một model **khác** (cấu hình ở Verifier model) mới đọc lại tài liệu nguồn và chấm từng câu:

1. Model kiểm tra **tự giải** câu hỏi chỉ từ tài liệu, không được biết đáp án của model sinh (chấm mù).
2. Nó phải trích **nguyên văn** một câu trong tài liệu làm bằng chứng; code kiểm tra câu trích đó có thật trong nguồn.
3. Câu đạt khi đáp án trùng, nguồn hỗ trợ rõ ràng, không mơ hồ và bằng chứng tồn tại. Kết quả hiển thị nhãn **Khớp với nguồn / Cần xem lại / Chưa kiểm tra được** cho từng câu và một thanh tổng kết. Nút này chỉ gắn nhãn, không tự sửa hay sinh lại câu hỏi.
4. Với Audio/Record, nguồn đối chiếu là transcript của đúng phần đó. Lưu ý transcript do Whisper nhận dạng nên có thể sai chính tả; việc kiểm chéo không sửa lỗi nhận dạng.
5. Lỗi của model kiểm tra (hết quota, JSON hỏng) chỉ cho kết quả **Chưa kiểm tra được**.

Tuỳ chọn *Always verify automatically when generating* trong trang quản trị bật chế độ tự kiểm chéo ngay khi sinh nội dung; câu không đạt được sinh lại một lần.

Khi bấm **Kiểm chéo bằng AI**, dịch vụ yêu cầu model trả JSON theo cấu trúc cố định. Mỗi lượt gửi tối đa 10 câu chung nguồn. Các đoạn chép lời khác nhau được kiểm tra riêng. Nếu AI trả thiếu câu, sai định dạng hoặc gặp lỗi tạm thời, dịch vụ chỉ thử lại các câu chưa có kết luận, tối đa một lần mỗi câu. Những câu đã khớp nguồn hoặc cần xem lại vẫn giữ kết quả. Khi hết thời gian, sai khóa hoặc chạm hạn mức, các câu chưa xác minh được sẽ hiển thị **Chưa kiểm tra**.

**Chỉnh vai trò của model kiểm tra bằng `SKILL.md`**: sửa file `python_service/skills/quiz-verifier/SKILL.md` (ví dụ đổi "tiến sĩ" thành vai trò hoặc tiêu chuẩn chấm khác). File được đọc lại ở mỗi lần bấm, không cần khởi động lại dịch vụ. Phần định dạng JSON và quy tắc chấm mù nằm trong code nên sửa SKILL.md không làm hỏng kết quả. Dùng biến `PDFQUIZ_VERIFY_SKILL` để trỏ tới file khác.

Cấu hình: `PDFQUIZ_VERIFY_MODEL` trong `python_service/.env`, hoặc các mục *Verifier model*, *Verifier API key* trong trang quản trị Moodle (model ngoài Gemini cần key riêng, ví dụ Groq: `groq/openai/gpt-oss-120b`). Nút ở luồng Audio/Record yêu cầu plugin `local_pdfquiz` đã cài. Test: `cd python_service && python -m unittest tests.test_verifier -v`.

### AI hỗ trợ học tập cho sinh viên

Plugin có trang PDF cá nhân và lịch sử kết quả. Sinh viên có thể tải PDF, xem tóm tắt/câu hỏi, tinh chỉnh kết quả và quản lý quyền chia sẻ theo `private`, `group`, `course` hoặc `public`.

## Cấu trúc chính

```text
local/pdfquiz/
├── amd/src/                         # JavaScript nguồn của plugin
│   ├── coursequiz.js                # Form tạo Quiz và Lecture từ PDF
│   ├── personalpdf.js               # PDF to quiz cá nhân
│   └── quizchooser.js               # Chooser dự phòng, giữ 4 chế độ Quiz
├── amd/build/                       # JavaScript đã minify
├── classes/
│   ├── external/                    # Web service tạo Quiz/Lecture và lưu dữ liệu
│   └── local/                       # PDF client, quyền, tạo nội dung Moodle
├── db/                              # Capability, hook, services, schema, upgrade
├── lang/                            # Ngôn ngữ plugin
├── templates/quizchooser.mustache   # Modal chọn cách tạo nội dung
├── python_service/
│   ├── server.py                    # FastAPI service, mặc định port 8002
│   └── src/ai_router.py             # LiteLLM/Gemini và các prompt
├── moodle-core/                     # 3 file Activity Chooser cần chép vào Moodle
├── build-amd.mjs                    # Build AMD bằng esbuild
└── tests/cli/                       # Smoke test Moodle
```

## Yêu cầu

- Moodle 5.3 hoặc phiên bản tương thích với Activity Chooser hiện tại.
- Plugin `local_microlearning` đã cài tại `public/local/microlearning`.
- PHP có các extension Moodle cần dùng, tối thiểu `curl`, `fileinfo`, `mbstring`, `intl`, `mysqli` và `openssl`.
- Python 3.10 trở lên, khuyến nghị Python 3.12.
- Node.js 20 trở lên nếu cần build lại JavaScript.
- Gemini API key.
- Tesseract OCR là tùy chọn; không có Tesseract thì PDF có text và Vision LLM vẫn hoạt động.

## Cài đặt từ đầu

Các lệnh dưới đây dùng PowerShell. Thay `$moodleRoot` bằng thư mục Moodle của bạn.

### 1. Clone plugin

```powershell
$moodleRoot = 'C:\laragon\www\moodle'
$pluginRoot = Join-Path $moodleRoot 'public\local\pdfquiz'

git clone https://github.com/leduc2005/PDF_plugin.git $pluginRoot
```

Đảm bảo plugin tồn tại ở:

```text
<moodle-root>/public/local/pdfquiz
```

### 2. Chép thay đổi Activity Chooser vào Moodle core

Chạy sau khi clone plugin:

```powershell
$coreFiles = @(
    'public\course\format\amd\src\local\activitychooser\dialogue.js',
    'public\course\format\amd\build\local\activitychooser\dialogue.min.js',
    'public\course\format\amd\build\local\activitychooser\dialogue.min.js.map'
)

foreach ($relativePath in $coreFiles) {
    $source = Join-Path (Join-Path $pluginRoot 'moodle-core') $relativePath
    $destination = Join-Path $moodleRoot $relativePath
    Copy-Item -LiteralPath $source -Destination $destination -Force
}
```

Ba file core này là phần duy nhất cần chép ra ngoài thư mục plugin. Patch chỉ can thiệp vào `submitAddSelectedModule()` của Activity Chooser:

- `add=quiz` mở chooser của `local_microlearning`.
- `add=lesson` mở chooser bài giảng.
- Các hoạt động khác vẫn đi theo Moodle gốc.
- Nếu module chooser không tải được, trình duyệt fallback về URL Moodle gốc.

Không sửa PHP core, database core hoặc theme core.

### 3. Cài và chạy Python service

```powershell
$serviceRoot = Join-Path $pluginRoot 'python_service'
Set-Location $serviceRoot

python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Mở `python_service/.env` và đặt API key:

```dotenv
GEMINI_API_KEY=your_gemini_api_key
PDFQUIZ_MODEL=gemini/gemini-3.5-flash-lite
PDFQUIZ_HOST=127.0.0.1
PDFQUIZ_PORT=8002
```

Khởi động service:

```powershell
Set-Location $serviceRoot
.\.venv\Scripts\python.exe server.py
```

Giữ cửa sổ terminal này mở. Kiểm tra service ở terminal khác:

```powershell
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8002/health
```

Kết quả phải có `status: ok` và `service: process-pdf`.

### 4. Cài plugin vào Moodle và xóa cache

```powershell
Set-Location $moodleRoot
php admin/cli/upgrade.php --non-interactive
php admin/cli/purge_caches.php
```

Sau đó mở lại trình duyệt bằng `Ctrl+F5`.

### 5. Cấu hình trong Moodle

Vào:

```text
Site administration → Plugins → Local plugins → PDF Quiz AI
```

Thiết lập:

- Service URL: `http://127.0.0.1:8002`
- Gemini API key dùng chung, nếu muốn giảng viên không phải nhập key mỗi lần.
- Model Gemini mặc định.
- Giới hạn dung lượng và số trang.
- Vision và OCR nếu cần.

Sau đó mở:

```text
/local/pdfquiz/admin_check.php
```

Trang này phải báo kết nối thành công tới Python service.

## Build lại AMD khi phát triển

Chỉ cần Node.js khi sửa JavaScript nguồn hoặc Moodle core source:

```powershell
Set-Location $pluginRoot
npm install
npm run build:amd
```

Lệnh trên build:

- `amd/src/*.js` thành `amd/build/*.min.js` và sourcemap.
- `moodle-core/.../dialogue.js` thành `moodle-core/.../dialogue.min.js` và sourcemap.

Sau khi build, chép lại 3 file core bằng lệnh ở bước 2, rồi chạy:

```powershell
Set-Location $moodleRoot
php admin/cli/purge_caches.php
```

Cuối cùng nhấn `Ctrl+F5` trong trình duyệt.

## Kiểm tra

Smoke test không giữ lại dữ liệu thử:

```powershell
Set-Location $moodleRoot
php public/local/pdfquiz/tests/cli/smoke_pdf_quiz.php --check
php public/local/pdfquiz/tests/cli/smoke_pdf_quiz.php --run
```

Kiểm tra thủ công:

1. Thêm Quiz và xác nhận đủ **Thủ công, Audio, Record, PDF**.
2. Thêm Lesson và xác nhận có **Bài giảng thủ công, Bài giảng từ PDF**.
3. Tạo lecture từ PDF 24 trang và kiểm tra nội dung chạy đến trang 24.
4. Kiểm tra `http://127.0.0.1:8002/health` khi terminal Python đang chạy.

## Xử lý lỗi thường gặp

### Chỉ thấy Quiz PDF hoặc chỉ thấy Quiz thủ công

Kiểm tra Moodle core build đang gọi đúng module:

```powershell
Select-String -Path (Join-Path $moodleRoot 'public\course\format\amd\build\local\activitychooser\dialogue.min.js') `
    -Pattern 'local_microlearning/quizchooser'
```

Nếu không thấy, chép lại 3 file core ở bước 2, purge cache và nhấn `Ctrl+F5`.

### `Cannot connect to 127.0.0.1:8002`

Python service chưa chạy hoặc đang chạy sai port:

```powershell
Set-Location (Join-Path $pluginRoot 'python_service')
.\.venv\Scripts\python.exe server.py
```

### `Missing Gemini API key`

Đặt key trong `python_service/.env`, trong cấu hình Admin Moodle hoặc nhập key trực tiếp trên form nếu Admin cho phép.

### Gemini trả lỗi `429 Rate Limit`

Đây là giới hạn quota/API key, không phải lỗi PHP. Chờ quota hồi lại hoặc dùng API key khác. Service có exponential backoff; lecture cũng có bài tập dự phòng để không làm hỏng toàn bộ kết quả khi riêng một request bài tập bị giới hạn.

### Lỗi HTTP 500 khi Moodle nâng cấp plugin

Xóa cache trước rồi chạy lại:

```powershell
Set-Location $moodleRoot
php admin/cli/purge_caches.php
```

Nếu vẫn lỗi, bật debugging Moodle và kiểm tra log PHP/Apache. File ngôn ngữ của `local_microlearning` không phải file cấu hình Python service.

## Hoàn tác thay đổi Moodle core

Khôi phục 3 file Moodle core từ bản Moodle gốc tương ứng, sau đó xóa cache:

```powershell
Set-Location $moodleRoot
php admin/cli/purge_caches.php
```

Không xóa thư mục plugin để hoàn tác; chỉ cần khôi phục đúng 3 file Activity Chooser.
