# MicroLMS — Hướng dẫn cài đặt và chạy toàn bộ hệ thống trên Moodle 5.3

Kho mã nguồn này là thư mục `moodle/public/local` của hệ thống **MicroLMS** trên **Moodle 5.3**, bao gồm hai plugin cục bộ:

- **`local_pdfquiz` (`v1.0.0`)**: Xử lý PDF đa phương thức (PyMuPDF + OpenCV + Tesseract OCR + Vision LLM), sinh Quiz/Bài giảng AI, khung đánh giá lập trình **CodeLit × Bloom** (6 bậc × 9 kỹ năng `S1–S9`) + cổng kiểm soát chất lượng 6 tiêu chí, **kiểm chéo mù bằng LLM thứ hai** (`SKILL.md`), **Đề ôn tập thích nghi (`Adaptive Quiz`)** và **Báo cáo tiến độ ôn tập** cho giảng viên.
- **`local_microlearning` (`v0.3.1`)**: Phiên âm **Audio / Ghi âm trực tiếp** ngay trên trình duyệt (Whisper Web + Silero VAD), sinh Quiz/Bài giảng từ bản ghi âm, trang tự học sinh viên (**Hỗ trợ quiz**) và phân hệ **Thuyết minh bài giảng AI Voice theo từng slide** (Moodle 5.3 Core AI + VieNeu-TTS + trình phát tương tác đồng bộ slide/audio).

Mọi lệnh trong hướng dẫn này đều dùng **biến đường dẫn di động** (không gắn cứng ổ đĩa hay thư mục cố định), nên bạn có thể đặt dự án ở bất kỳ thư mục nào trên máy của mình.

> **Tài liệu chuyên sâu trong cùng repo:**
> - Khung CodeLit × Bloom & Đề ôn thích nghi: [README_CODELIT_BLOOM.md](README_CODELIT_BLOOM.md)
> - Chi tiết plugin PDF Quiz AI & Kiểm chéo LLM thứ 2: [pdfquiz/README.md](pdfquiz/README.md)
> - Chi tiết plugin Microlearning (Audio/Ghi âm): [microlearning/README.md](microlearning/README.md)
> - Chi tiết phân hệ AI Voice & Speech Engine: [microlearning/LECTURE_NARRATION_README.md](microlearning/LECTURE_NARRATION_README.md), [microlearning/engine/README.md](microlearning/engine/README.md)

---

## Tổng quan chức năng và các dịch vụ cần bật

| Nhóm chức năng | Moodle Web (`HTTPS`) | PDF Service (`:8002`) | Speech Engine (`:8010`) | Cấu hình bổ sung |
| --- | :---: | :---: | :---: | --- |
| **Tạo Quiz & Bài giảng từ PDF** (đa tệp, OCR, Vision LLM) | Bắt buộc | Bắt buộc | — | Gemini API key (Admin hoặc `.env`) |
| **CodeLit × Bloom**, Quality Gate 6 tiêu chí, **Adaptive Quiz**, Tiến độ lớp | Bắt buộc | Bắt buộc | — | Bật **Thẻ (`usetags`)** trong Moodle |
| **Kiểm chéo mù bằng LLM thứ 2** (cho cả PDF lẫn Audio/Ghi âm) | Bắt buộc | Bắt buộc | — | Model kiểm tra + API key tương ứng |
| **Tạo Quiz & Bài giảng từ Audio / Ghi âm trực tiếp** | Bắt buộc | Chỉ khi bấm *Kiểm chéo AI* | — | HTTPS + `application/wasm` + Gemini key trên trình duyệt |
| **Thuyết minh bài giảng AI Voice theo slide** & trình phát tương tác | Bắt buộc | — | Bắt buộc | Bật **Moodle Core AI** (`Generate text`); LibreOffice hoặc Docker nếu muốn xuất ảnh slide từ `.pptx` |

### Bảng cổng & điểm kiểm tra trạng thái (Health Check)

| Dịch vụ | Địa chỉ mặc định | Endpoint kiểm tra | Mã nguồn |
| --- | --- | --- | --- |
| **Moodle 5.3 Web** | `https://<ten-mien-moodle>` *(ví dụ `https://moodle.test`)* | Mở trình duyệt / `/local/pdfquiz/admin_check.php` | `moodle/public` |
| **PDF Service** (`local_pdfquiz`) | `http://127.0.0.1:8002` | `GET http://127.0.0.1:8002/health` | `pdfquiz/python_service/server.py` |
| **Speech Engine** (`local_microlearning`) | `http://127.0.0.1:8010` | `GET http://127.0.0.1:8010/v1/health` | `microlearning/engine/server.py` |

### Lệnh chạy nhanh & thư mục cần đứng cho từng phần

> Áp dụng sau khi đã cài môi trường lần đầu (Mục 1–7). Nếu trên máy bạn đặt tên thư mục Moodle khác `moodle` hoặc đặt `moodledata` ở vị trí khác, chỉ cần thay đường dẫn tương ứng theo máy bạn.

1. **Moodle Web (bắt buộc cho tất cả chức năng)**
   - **Thao tác:** Mở **Laragon → Start All** (Apache HTTPS + MySQL).
   - **Mở trên trình duyệt:** `https://<ten-mien-moodle>` *(ví dụ `https://moodle.test`)*.

2. **PDF Quiz & Bài giảng, CodeLit × Bloom, Adaptive Quiz, Kiểm chéo mù LLM thứ 2 (cổng `8002`)**
   - **Chạy tại thư mục:** `<thu-muc-du-an>` *(thư mục cha chứa `moodle` và `moodledata`)*
   - **Lệnh chạy (PowerShell):**
     ```powershell
     $env:LITELLM_LOCAL_MODEL_COST_MAP = 'True'
     .\moodledata\pdfquiz-service\venv\Scripts\python.exe -B .\moodle\public\local\pdfquiz\python_service\server.py
     ```
   - *(Nếu bạn tạo `.venv` trực tiếp trong `moodle\public\local\pdfquiz\python_service`, đứng ngay tại thư mục đó và chạy: `$env:LITELLM_LOCAL_MODEL_COST_MAP = 'True'; .\.venv\Scripts\python.exe -B server.py`)*
   - **Kiểm tra cổng:** `Invoke-RestMethod 'http://127.0.0.1:8002/health'`

3. **Thuyết minh bài giảng AI Voice theo từng slide (cổng `8010`)**
   - **Cách A — Python trực tiếp — chạy tại thư mục:** `<thu-muc-du-an>`
     ```powershell
     $env:HF_HOME = Join-Path (Get-Location).Path 'moodledata\microlearning-speech\models'
     $env:HF_HUB_DISABLE_TELEMETRY = '1'
     $env:HF_HUB_DISABLE_IMPLICIT_TOKEN = '1'
     # Nếu có đặt token trong Moodle Admin (>= 32 ký tự ASCII), bỏ chú thích dòng dưới:
     # $env:MICROLEARNING_SPEECH_TOKEN = '<token-cua-ban>'
     .\moodledata\microlearning-speech\venv\Scripts\python.exe -B .\moodle\public\local\microlearning\engine\server.py
     ```
   - **Cách B — Docker (khuyên dùng nếu muốn xuất ảnh `.pptx` chuẩn phông tiếng Việt) — chạy tại thư mục:** `moodle\public\local\microlearning\engine`
     ```powershell
     docker build -t microlearning-speech .
     docker run --name microlearning-speech --rm -p 127.0.0.1:8010:8010 -v moodle-speech-models:/models microlearning-speech
     ```
   - **Chạy ngầm khi đóng trình duyệt *(tùy chọn)* — chạy tại thư mục:** `moodle`
     ```powershell
     php .\admin\cli\adhoc_task.php --execute --classname='\local_microlearning\task\generate_narration' --keep-alive=3600
     ```
   - **Kiểm tra cổng:** `Invoke-RestMethod 'http://127.0.0.1:8010/v1/health'`

4. **Audio Upload & Ghi âm trực tiếp (Whisper Web + Silero VAD)**
   - **Không cần chạy thêm lệnh Python** — chỉ cần bật Moodle Web qua **HTTPS** (mục 1).
   - Nếu muốn dùng thêm nút **Kiểm chéo bằng AI** cho quiz tạo từ Audio/Ghi âm, bật thêm cổng `8002` ở mục 2.

5. **Nâng cấp DB & xóa cache Moodle (chạy sau mỗi lần `git pull` hoặc chép bộ vá)**
   - **Chạy tại thư mục:** `moodle` *(thư mục chứa `config.php` và `admin\cli\`)*
   - **Lệnh chạy (PowerShell):**
     ```powershell
     php .\admin\cli\upgrade.php --non-interactive
     php .\admin\cli\purge_caches.php
     ```

---

## 1. Yêu cầu môi trường và công cụ cần chuẩn bị

### Bắt buộc
- **Moodle 5.3** (mã nguồn gốc có thư mục `public/`).
- **Laragon** trên Windows (hoặc bộ LAMP/WAMP tương đương):
  - **Apache** (hỗ trợ HTTPS / Auto SSL cho tên miền cục bộ, ví dụ `https://moodle.test`).
  - **PHP 8.3** đã bật các extension: `curl`, `fileinfo`, `gd`, `intl`, `mbstring`, `mysqli`, `openssl`, `soap`, `sodium`, `xml`, `zip`.
  - **MySQL 8.4** (hoặc MariaDB tương thích Moodle 5.3).
- **Git** và **Python 3.12** (khuyến nghị đúng nhánh **3.12**, đã kiểm thử tương thích đồng thời với cả `pdfquiz` và `microlearning/engine` — giống ảnh Docker `python:3.12-slim`).
- **Gemini API key** (tạo tại [Google AI Studio](https://aistudio.google.com/apikey)). Nếu muốn kiểm chéo chéo nhà cung cấp (ví dụ Groq, OpenAI, Anthropic) hoặc dùng Moodle Core AI, chuẩn bị thêm API key tương ứng.

### Tùy chọn theo tính năng
- **Tesseract OCR** *(chỉ cần nếu muốn đọc PDF scan dạng ảnh không có lớp text)*: cài bản Windows tại `C:\Program Files\Tesseract-OCR\` (nhớ tích chọn gói ngôn ngữ **Vietnamese (`vie`)** khi cài), hoặc thêm `tesseract` vào `PATH`. Nếu không cài, hệ thống vẫn chạy bình thường với PDF có chữ và Vision LLM.
- **LibreOffice** hoặc **Docker Desktop** *(cho AI Voice)*:
  - Khi xuất ảnh từng slide từ `.pdf`, Speech Engine dùng `pypdfium2` cài sẵn trong `requirements.txt` (**không cần LibreOffice**).
  - Khi xuất ảnh từng slide từ `.pptx`, Speech Engine gọi `soffice` (LibreOffice) trong `PATH`. Nếu máy chưa cài LibreOffice, `.pptx` vẫn trích xuất văn bản và tạo thẻ bài giảng bình thường — hoặc bạn chạy Speech Engine bằng **Docker** (Mục 7.2) đã đóng gói sẵn LibreOffice và phông tiếng Việt.
  - **Không cần cài tay FFmpeg**: `imageio-ffmpeg` đã đi kèm trong `microlearning/engine/requirements.txt`.
- **Node.js 20+** *(chỉ cần khi chỉnh sửa mã nguồn JS/CSS)*: repo đã commit sẵn toàn bộ file JS đã build (`microlearning/dist/`, `microlearning/amd/build/`, `pdfquiz/amd/build/`), nên chỉ để chạy thử hệ thống thì **không cần cài Node.js**.

---

## 2. Cấu trúc thư mục & Biến đường dẫn di động

Bố trí thư mục khuyến nghị (bạn có thể đặt `<thu-muc-du-an>` ở bất kỳ ổ đĩa nào, ví dụ `C:\laragon\www\moodle-5.3` hoặc `D:\LMS\moodle-5.3`):

```text
<thu-muc-du-an>/
├── moodle/
│   ├── admin/cli/
│   ├── config.php
│   └── public/
│       ├── course/format/amd/        <-- áp dụng 3 file vá Activity Chooser tại đây
│       └── local/                    <-- clone repo này vào đây
│           ├── microlearning/
│           ├── pdfquiz/
│           └── README.md
└── moodledata/                       <-- nằm ngoài web root
    ├── pdfquiz-service/venv/         <-- môi trường Python riêng cho cổng 8002
    └── microlearning-speech/
        ├── venv/                     <-- môi trường Python riêng cho cổng 8010
        └── models/                   <-- cache trọng số VieNeu-TTS (HF_HOME)
```

> **Vì sao đặt `venv` và `models` trong `moodledata`?** Thư mục `moodledata` nằm ngoài `moodle/public` (web root), nên Apache không bao giờ phục vụ các file môi trường/cache ra web và thư mục Git `public/local` luôn sạch sẽ.

Trước khi chạy các lệnh PowerShell ở những bước sau, mở PowerShell tại `<thu-muc-du-an>` (thư mục cha chứa đồng thời `moodle` và `moodledata`) và khai báo nhóm biến di động sau:

```powershell
# Đứng tại thư mục cha chứa "moodle" và "moodledata" trên máy của bạn
# (Hoặc thay (Get-Location).Path bằng đường dẫn thực tế, ví dụ 'C:\laragon\www\moodle-5.3')
$projectRoot  = (Get-Location).Path
$moodleRoot   = Join-Path $projectRoot 'moodle'
$moodlePublic = Join-Path $moodleRoot  'public'
$pluginRoot   = Join-Path $moodlePublic 'local'
$moodleData   = Join-Path $projectRoot 'moodledata'

# Nếu php / python chưa nằm trong PATH, thay bằng đường dẫn đầy đủ trên máy bạn
# Ví dụ Laragon: 'C:\laragon\bin\php\php-8.3.x\php.exe'
$phpExe    = 'php'
$pythonExe = 'python'   # Hoặc dùng 'py' kèm '-3.12' nếu máy có nhiều bản Python
```

> **Mẹo kiểm tra nhanh:** chạy `& $phpExe -v` và `& $pythonExe --version` để chắc chắn đúng **PHP 8.3** và **Python 3.12**.

---

## 3. Kéo mã nguồn vào `moodle/public/local`

### Trường hợp A — Cài trên Moodle 5.3 mới (chưa có plugin cục bộ khác)

Thư mục `moodle/public/local` mặc định của Moodle chỉ chứa tệp `readme.txt`. Clone trực tiếp repo này vào đúng vị trí `moodle/public/local`:

```powershell
$repoUrl = 'https://github.com/thongken/local.git'

if (Test-Path $pluginRoot) {
    $backupLocal = Join-Path $moodlePublic 'local.orig'
    if (-not (Test-Path $backupLocal)) {
        Rename-Item $pluginRoot $backupLocal
    }
}

git clone -b main $repoUrl $pluginRoot
```

### Trường hợp B — Moodle đã có sẵn các plugin khác trong `public/local`

Clone ra thư mục tạm rồi đồng bộ riêng hai thư mục plugin `microlearning` và `pdfquiz` (không ảnh hưởng plugin khác):

```powershell
$repoUrl   = 'https://github.com/thongken/local.git'
$tempClone = Join-Path $projectRoot '_local_repo_tmp'

git clone -b main $repoUrl $tempClone
robocopy (Join-Path $tempClone 'microlearning') (Join-Path $pluginRoot 'microlearning') /MIR /XD .git __pycache__ .pytest_cache node_modules
robocopy (Join-Path $tempClone 'pdfquiz')       (Join-Path $pluginRoot 'pdfquiz')       /MIR /XD .git __pycache__ .pytest_cache node_modules
Copy-Item (Join-Path $tempClone 'README.md') (Join-Path $pluginRoot 'README.md') -Force
Remove-Item $tempClone -Recurse -Force
```

### Cập nhật mã nguồn về sau (khi pull code mới)

```powershell
git -C $pluginRoot pull origin main
```

---

## 4. Áp dụng bộ vá Activity Chooser (Bắt buộc)

Để khi giảng viên bấm **Thêm hoạt động hoặc tài nguyên** rồi chọn **Trắc nghiệm** (`Quiz`) hoặc **Bài học** (`Lesson`) sẽ hiện hộp thoại chọn nguồn **PDF / Audio / Ghi âm trực tiếp / Tạo thủ công**, cần chép đè 3 tệp JavaScript của Moodle Core.

Bộ vá trong `microlearning/moodle-core` và `pdfquiz/moodle-core` là **giống hệt nhau**, chỉ cần áp dụng một lần:

```powershell
$patchRoot = Join-Path $pluginRoot 'microlearning\moodle-core\public'
$files = @(
    'course\format\amd\src\local\activitychooser\dialogue.js',
    'course\format\amd\build\local\activitychooser\dialogue.min.js',
    'course\format\amd\build\local\activitychooser\dialogue.min.js.map'
)

foreach ($rel in $files) {
    $src = Join-Path $patchRoot $rel
    $dst = Join-Path $moodlePublic $rel
    $bak = "$dst.orig"
    if ((Test-Path $dst) -and (-not (Test-Path $bak))) {
        Copy-Item $dst $bak
    }
    Copy-Item $src $dst -Force
}
```

> **Lưu ý khi nâng cấp Moodle Core sau này:** đối chiếu lại 3 tệp trên nếu Moodle thay đổi cấu trúc Activity Chooser.

---

## 5. Cấu hình Web Server (Laragon / HTTPS), PHP và Cài/Nâng cấp Moodle

### 5.1. Cấu hình `php.ini`

Trong Laragon (**Menu → PHP → php.ini**), kiểm tra và điều chỉnh các thông số sau rồi khởi động lại Apache:

```ini
max_input_vars = 5000
upload_max_filesize = 512M
post_max_size = 512M
max_execution_time = 300
memory_limit = 512M
```

Đảm bảo các extension `curl`, `fileinfo`, `gd`, `intl`, `mbstring`, `mysqli`, `openssl`, `soap`, `sodium`, `xml`, `zip` đều đã bỏ dấu `;`.

### 5.2. Cấu hình Apache VirtualHost với HTTPS và WASM

1. Bật SSL trong Laragon (**Menu → Apache → SSL → Enabled** và **Add laragon.crt to Trust Store**).
2. Chỉnh tệp VirtualHost (ví dụ `C:\laragon\etc\apache2\sites-enabled\auto.moodle.test.conf` — thay đường dẫn `DocumentRoot` theo máy của bạn):

```apache
<VirtualHost *:443>
    ServerName moodle.test
    DocumentRoot "<duong-dan-moodle>/public"

    SSLEngine on
    SSLCertificateFile "<duong-dan-laragon>/etc/ssl/laragon.crt"
    SSLCertificateKeyFile "<duong-dan-laragon>/etc/ssl/laragon.key"

    AddType application/wasm .wasm

    <Directory "<duong-dan-moodle>/public">
        Options Indexes FollowSymLinks
        AllowOverride All
        Require all granted
    </Directory>
</VirtualHost>
```

> **Quan trọng:**
> - `DocumentRoot` của Moodle 5.3 **phải trỏ vào `.../moodle/public`**, không trỏ vào `.../moodle`.
> - Dòng `AddType application/wasm .wasm` và **HTTPS** là bắt buộc để tính năng **Audio / Ghi âm trực tiếp** tải được Whisper WASM và xin quyền Microphone trên trình duyệt.

3. Khởi động lại Apache trong Laragon.

### 5.3. Tạo CSDL, cài/nâng cấp Moodle và bật Thẻ (Tags)

- **Nếu cài Moodle mới:** tạo database MySQL tên `moodle` (collation `utf8mb4_unicode_ci`), sau đó truy cập `https://moodle.test` để hoàn tất trình cài đặt Moodle (chỉ định thư mục dữ liệu là `$moodleData`).
- **Nâng cấp schema cho hai plugin và xóa cache** (chạy sau khi clone/pull code mới hoặc sau khi áp dụng bộ vá Activity Chooser):
  - **Chạy tại thư mục:** `<thu-muc-du-an>` *(hoặc đứng tại `moodle` và chạy `php .\admin\cli\upgrade.php --non-interactive`)*

```powershell
& $phpExe (Join-Path $moodleRoot 'admin\cli\upgrade.php') --non-interactive
& $phpExe (Join-Path $moodleRoot 'admin\cli\purge_caches.php')
```

Sau khi nâng cấp xong, CSDL Moodle sẽ có đủ **8 bảng plugin**:
- `local_microlearning`: `items`, `quizreq`, `voices`, `narrjobs`, `aikeys`
- `local_pdfquiz`: `items`, `quizreq`, `practice`

- **Bật Thẻ (Tags) cho CodeLit × Bloom:** đăng nhập tài khoản quản trị → **Quản trị hệ thống → Tính năng nâng cao** → đảm bảo đã tích chọn **Kích hoạt thẻ (`usetags`)** và lưu lại. Nhờ đó các câu hỏi xuất bản sang Moodle Question Bank sẽ lưu đủ nhãn `bloom:*`, `skill:S#`, `codelit-ai`.

---

## 6. Cài đặt & Khởi động Dịch vụ PDF Service (Cổng `8002`)

Dịch vụ này phục vụ: **PDF Quiz & Bài giảng**, **CodeLit × Bloom + Quality Gate**, **Đề ôn tập thích nghi (`Adaptive Quiz`)** và **Kiểm chéo mù bằng LLM thứ hai** (dùng chung cho cả PDF lẫn Audio/Ghi âm).

### 6.1. Cài đặt môi trường Python (chạy 1 lần)

- **Chạy tại thư mục:** `<thu-muc-du-an>` *(đã khai báo biến ở Mục 2)*

```powershell
$pdfServiceDir = Join-Path $pluginRoot 'pdfquiz\python_service'
$pdfRuntime    = Join-Path $moodleData 'pdfquiz-service'
$pdfVenv       = Join-Path $pdfRuntime 'venv'
$pdfPython     = Join-Path $pdfVenv 'Scripts\python.exe'

New-Item -ItemType Directory -Force -Path $pdfRuntime | Out-Null
& $pythonExe -m venv $pdfVenv
& $pdfPython -m pip install --upgrade pip
& $pdfPython -m pip install -r (Join-Path $pdfServiceDir 'requirements.txt')
```

### 6.2. Tạo tệp cấu hình `.env` (tùy chọn làm khóa dự phòng / cấu hình cổng)

- **Chạy tại thư mục:** `<thu-muc-du-an>`

```powershell
$envExample = Join-Path $pdfServiceDir '.env.example'
$envFile    = Join-Path $pdfServiceDir '.env'
if (-not (Test-Path $envFile)) {
    Copy-Item $envExample $envFile
}
```

Mở tệp `pdfquiz\python_service\.env` và điền thông tin phù hợp:

```env
# Khóa Gemini dự phòng (dùng khi Moodle Admin chưa điền API key hệ thống)
GEMINI_API_KEY=AIzaSy...

# Model mặc định theo chuẩn LiteLLM (đổi sang model khả dụng với key của bạn nếu cần, ví dụ gemini/gemini-2.5-flash)
PDFQUIZ_MODEL=gemini/gemini-3.5-flash-lite

# Địa chỉ và cổng lắng nghe (mặc định 127.0.0.1:8002)
PDFQUIZ_HOST=127.0.0.1
PDFQUIZ_PORT=8002

# Thời gian chờ mỗi lần gọi LLM (giây, mặc định 45)
PDFQUIZ_LLM_TIMEOUT=45

# Model kiểm chéo thứ 2 (nên KHÁC PDFQUIZ_MODEL để kiểm chứng khách quan)
# Ví dụ: gemini/gemini-3.8-flash, groq/openai/gpt-oss-120b, openai/gpt-4o-mini, anthropic/claude-3-5-sonnet-latest
PDFQUIZ_VERIFY_MODEL=gemini/gemini-3.8-flash

# Nếu model kiểm chéo KHÔNG phải Gemini, khai báo thêm khóa của nhà cung cấp tương ứng (hoặc nhập trong Moodle Admin):
# GROQ_API_KEY=gsk_...
# OPENAI_API_KEY=sk-...
# ANTHROPIC_API_KEY=sk-ant-...

# Tùy chọn: đường dẫn tới file tiêu chí kiểm chéo (mặc định tự đọc skills/quiz-verifier/SKILL.md mỗi lượt gọi)
# PDFQUIZ_VERIFY_SKILL=
```

> **Tùy chỉnh tiêu chí kiểm chéo không cần khởi động lại dịch vụ:** bạn có thể chỉnh trực tiếp tệp [pdfquiz/python_service/skills/quiz-verifier/SKILL.md](pdfquiz/python_service/skills/quiz-verifier/SKILL.md); dịch vụ tự đọc lại file này ở mỗi lần kiểm chéo.

### 6.3. Khởi động PDF Service (Terminal 1)

- **Chạy tại thư mục:** `<thu-muc-du-an>` *(đã khai báo biến ở Mục 2; hoặc mở trực tiếp terminal tại `moodle\public\local\pdfquiz\python_service` và gọi python trong venv chạy `server.py`)*

```powershell
$pdfServiceDir = Join-Path $pluginRoot 'pdfquiz\python_service'
$pdfPython     = Join-Path $moodleData 'pdfquiz-service\venv\Scripts\python.exe'

$env:LITELLM_LOCAL_MODEL_COST_MAP = 'True'
& $pdfPython -B (Join-Path $pdfServiceDir 'server.py')
```

Mở một cửa sổ PowerShell khác để kiểm tra cổng `8002`:

```powershell
Invoke-RestMethod 'http://127.0.0.1:8002/health'
```

Kết quả mong đợi có `"status": "ok"`, kèm các trường `default_model`, `verify_model`, `has_env_api_key`, `has_tesseract_ocr`.

### 6.4. Cấu hình trong Moodle Admin & Kiểm tra kết nối

1. Đăng nhập tài khoản quản trị → **Quản trị hệ thống → Plugins → Local plugins → PDF Quiz AI**:
   - **URL dịch vụ xử lý PDF**: `http://127.0.0.1:8002` (khớp với `PDFQUIZ_PORT`).
   - **Gemini API key dùng chung của hệ thống**: nhập API key Google AI Studio (để giảng viên và sinh viên dùng luôn không cần tự nhập key).
   - **Cho phép người dùng nhập API key riêng**: bật nếu muốn cho phép người dùng ghi đè bằng key cá nhân.
   - **Model Gemini mặc định**: ví dụ `gemini/gemini-3.5-flash-lite` (hoặc model LiteLLM khả dụng với key của bạn).
   - **Bật Vision LLM (`enablevision`)** & **Bật Selective OCR (`enableocr`)**: nên bật cả hai.
   - **Kiểm chéo bằng AI thứ hai**:
     - **Luôn tự động kiểm chéo (`enableverify`)**: mặc định **tắt** để tiết kiệm token — giảng viên vẫn luôn bấm được nút **Kiểm chéo bằng AI** theo nhu cầu ở màn hình xem trước.
     - **Model kiểm tra (`verifymodel`)**: chọn model khác model sinh đề (ví dụ `gemini/gemini-3.8-flash` hoặc `groq/openai/gpt-oss-120b`).
     - **API key của model kiểm tra (`verifyapikey`)**: để trống nếu dùng chung key Gemini hoặc đã khai báo trong `.env`; điền trực tiếp nếu dùng nhà cung cấp khác.
   - Bấm **Lưu các thay đổi**.
2. Truy cập **`https://moodle.test/local/pdfquiz/admin_check.php`** để xác nhận mọi mục (Database, PHP Fileinfo/cURL, kết nối Python `:8002`) đều hiển thị **OK / xanh**.

---

## 7. Cài đặt & Khởi động Phân hệ AI Voice — Speech Engine (Cổng `8010`)

Phân hệ này cho phép giảng viên tải slide (`.pptx`, `.pdf`, `.docx`, `.txt`), dùng AI biên tập lời giảng tiếng Việt theo từng slide (hỗ trợ duyệt và Re-prompt từng slide), tổng hợp giọng nói bằng **VieNeu-TTS** (giọng có sẵn hoặc nhân bản giọng giảng viên) và xuất bản thành bài giảng trình chiếu tương tác.

### 7.1. Bật Moodle 5.3 Core AI (Bắt buộc cho tính năng AI soạn lời giảng)

Phân hệ AI Voice gọi trực tiếp **Moodle Core AI** (`generate_text`) do quản trị viên cấu hình tập trung:

1. Đăng nhập tài khoản quản trị → **Quản trị hệ thống → Chung → AI → Nhà cung cấp AI** (hoặc mở trực tiếp `https://moodle.test/ai/configure.php`).
2. Tạo / bật ít nhất một nhà cung cấp AI (ví dụ OpenAI, Ollama hoặc Gemini provider tương thích Moodle 5.3), nhập API key và bật hành động **Generate text**.
3. *(Lưu ý: nếu chưa bật Core AI, giảng viên vẫn tải slide và tự sửa kịch bản thủ công để đọc thành tiếng được, nhưng chức năng "Soạn kịch bản bằng AI" và "Re-prompt" sẽ báo cần bật Core AI.)*

### 7.2. Khởi động Speech Engine (Chọn Cách A hoặc Cách B)

#### Cách A — Chạy trực tiếp bằng Python trên Windows (Laragon)

**Bước 1 — Cài môi trường Python (chạy 1 lần):**

- **Chạy tại thư mục:** `<thu-muc-du-an>` *(đã khai báo biến ở Mục 2)*

```powershell
$engineDir     = Join-Path $pluginRoot 'microlearning\engine'
$speechRuntime = Join-Path $moodleData 'microlearning-speech'
$speechVenv    = Join-Path $speechRuntime 'venv'
$voicePython   = Join-Path $speechVenv 'Scripts\python.exe'

New-Item -ItemType Directory -Force -Path $speechRuntime | Out-Null
& $pythonExe -m venv $speechVenv
& $voicePython -m pip install --upgrade pip
& $voicePython -m pip install -r (Join-Path $engineDir 'requirements.txt')
```

*(Tùy chọn để xuất ảnh slide từ file `.pptx` trên Windows)*: cài **LibreOffice** và thêm thư mục `program` (chứa `soffice.exe`, thường là `C:\Program Files\LibreOffice\program`) vào biến môi trường `PATH`. Nếu chưa cài, `.pdf` vẫn xuất ảnh slide bình thường nhờ `pypdfium2`, còn `.pptx` sẽ tự chuyển sang dạng thẻ văn bản.

**Bước 2 — Khởi động Speech Engine (Terminal 2):**

- **Chạy tại thư mục:** `<thu-muc-du-an>` *(nếu máy bị trùng cổng `8010`, mở terminal tại `moodle\public\local\microlearning\engine` rồi chạy `& $voicePython -m uvicorn server:app --host 127.0.0.1 --port <cong-khac>` và cập nhật lại URL tương ứng trong Moodle Admin)*

Speech Engine hỗ trợ 2 chế độ xác thực (chọn 1):
- **Chế độ nội bộ không token (nhanh nhất khi chạy local trên máy cá nhân):** để trống `MICROLEARNING_SPEECH_TOKEN` ở cả terminal lẫn trong Moodle Admin.
- **Chế độ bảo vệ bằng Bearer token:** đặt cùng một chuỗi ASCII dài **tối thiểu 32 ký tự** ở cả terminal và Moodle Admin.

```powershell
$engineDir     = Join-Path $pluginRoot 'microlearning\engine'
$speechRuntime = Join-Path $moodleData 'microlearning-speech'
$voicePython   = Join-Path $speechRuntime 'venv\Scripts\python.exe'

$env:HF_HOME                     = Join-Path $speechRuntime 'models'
$env:HF_HUB_DISABLE_TELEMETRY    = '1'
$env:HF_HUB_DISABLE_IMPLICIT_TOKEN = '1'

# Model mặc định là 'v3turbo' (VieNeu v3 Turbo ONNX). Máy RAM thấp có thể đổi sang 'v3nano':
# $env:MICROLEARNING_SPEECH_MODEL = 'v3nano'

# Tùy chọn nhiệt độ sinh âm (mặc định 0.78):
# $env:MICROLEARNING_SPEECH_TEMPERATURE = '0.78'

# Tùy chọn token bảo mật (>= 32 ký tự ASCII). Bỏ chú thích dòng dưới nếu muốn bật xác thực:
# $env:MICROLEARNING_SPEECH_TOKEN = 'thay-bang-chuoi-ngau-nhien-it-nhat-32-ky-tu-ascii'

# Nếu cài LibreOffice nhưng chưa đưa vào PATH hệ thống:
# $env:PATH = "C:\Program Files\LibreOffice\program;$env:PATH"

& $voicePython -B (Join-Path $engineDir 'server.py')
```

> **Lưu ý lần chạy đầu:** Khi tạo audio lần đầu tiên, Speech Engine sẽ tự tải trọng số mô hình **VieNeu-TTS** từ Hugging Face vào thư mục `$env:HF_HOME` (cần có kết nối Internet và đợi vài phút tùy tốc độ mạng). Các lần sau dùng trực tiếp bản đã cache.

#### Cách B — Chạy bằng Docker (Khuyên dùng nếu muốn xuất ảnh PPTX chuẩn phông tiếng Việt mà không cần cài Python/LibreOffice tay)

- **Chạy tại thư mục:** `moodle\public\local\microlearning\engine`

`Dockerfile` trong `microlearning/engine` đã đóng gói sẵn Python 3.12, `libreoffice-impress`, phông tiếng Việt (`fonts-noto-core`, `fonts-dejavu-core`, `fonts-liberation`) và `vieneu==3.8.3`:

```powershell
Set-Location (Join-Path $pluginRoot 'microlearning\engine')
docker build -t microlearning-speech .

# Chạy chế độ nội bộ không token (volume moodle-speech-models giữ cache model giữa các lần chạy):
docker run --name microlearning-speech --rm -p 127.0.0.1:8010:8010 -v moodle-speech-models:/models microlearning-speech

# Hoặc chạy kèm token (>= 32 ký tự ASCII):
# $env:MICROLEARNING_SPEECH_TOKEN = 'thay-bang-chuoi-ngau-nhien-it-nhat-32-ky-tu-ascii'
# docker run --name microlearning-speech --rm -p 127.0.0.1:8010:8010 -e MICROLEARNING_SPEECH_TOKEN -v moodle-speech-models:/models microlearning-speech
```

### 7.3. Kiểm tra Speech Engine & Cấu hình trong Moodle Admin

1. Kiểm tra cổng `8010` bằng PowerShell:
   ```powershell
   # Nếu chạy không token:
   Invoke-RestMethod 'http://127.0.0.1:8010/v1/health'

   # Nếu có đặt token:
   # Invoke-RestMethod 'http://127.0.0.1:8010/v1/health' -Headers @{ Authorization = "Bearer $env:MICROLEARNING_SPEECH_TOKEN" }
   ```
   Kết quả mong đợi: `status: ok`, `model: v3turbo` (hoặc `v3nano`).

2. Vào **Quản trị hệ thống → Plugins → Local plugins → Microlearning**:
   - **URL dịch vụ thuyết minh**: `http://127.0.0.1:8010` *(nếu để trống, plugin cũng tự mặc định gọi `http://127.0.0.1:8010`, hoặc `http://speech:8010` khi Moodle nằm trong cùng mạng Docker)*.
   - **Mã xác thực dịch vụ thuyết minh**: để **trống** nếu chạy chế độ nội bộ, hoặc nhập **đúng chuỗi token ≥ 32 ký tự** đã đặt cho Speech Engine.
   - Bấm **Lưu các thay đổi**.

### 7.4. Moodle Cron / Ad-hoc Task (Tùy chọn dự phòng cho chạy ngầm)

- Ở trang **Tạo bài giảng** (`quick_lecture.php`), Moodle gửi tác vụ trực tiếp tới Speech Engine ngay khi bấm tạo và trình duyệt tự thăm dò tiến độ để lưu file + tự xuất bản — bạn **không bắt buộc chạy cron** nếu giữ mở tab trình duyệt cho tới khi tổng hợp xong.
- Nếu muốn giảng viên có thể **đóng trình duyệt ngay** mà hệ thống vẫn tự hoàn tất và xuất bản ngầm (hoặc để chạy kiểm thử `smoke_narration.php`), bật thêm Terminal 3:
  - **Chạy tại thư mục:** `moodle` *(hoặc `<thu-muc-du-an>` như lệnh bên dưới)*

```powershell
& $phpExe (Join-Path $moodleRoot 'admin\cli\adhoc_task.php') --execute --classname='\local_microlearning\task\generate_narration' --keep-alive=3600
```

---

## 8. Cấu hình phân hệ Audio Upload & Ghi âm trực tiếp

Phân hệ này chạy **Whisper Web (ONNX Runtime WASM / WebGPU)** và **Silero VAD** trực tiếp trên trình duyệt của người dùng nên **không cần chạy thêm dịch vụ Python riêng**.

Điều kiện để hoạt động đầy đủ:
1. Truy cập Moodle qua **HTTPS** (`https://moodle.test`) để trình duyệt cấp quyền **Microphone** và **Cache API** (lưu model Whisper cho các lần sau).
2. Apache đã có dòng `AddType application/wasm .wasm` (Mục 5.2).
3. Người dùng nhập **Gemini API key** ngay trên giao diện Audio/Ghi âm (model mặc định khai báo tại [microlearning/frontend/src/config.js](microlearning/frontend/src/config.js) là `gemini-3.5-flash-lite`, có thể đổi ngay trên giao diện).
4. Nếu người dùng bấm nút **Kiểm chéo bằng AI** sau khi sinh quiz từ Audio/Ghi âm, cần bật sẵn **PDF Service cổng `8002`** (Mục 6) vì cả hai plugin dùng chung endpoint kiểm chéo `/local/pdfquiz/verify_quiz.php`.

---

## 9. Hướng dẫn chạy thử từng chức năng trên giao diện

**Tự lưu bản nháp** áp dụng cho quiz và bài giảng tạo từ PDF, audio hoặc ghi âm. Khi thấy **Đã tự lưu**, bạn có thể đóng trang. Đăng nhập lại bằng cùng tài khoản trên cùng trình duyệt và mở đúng công cụ, loại nội dung và vị trí trong khóa học để tiếp tục. Mở lại bản nháp không gọi AI. Mỗi vị trí chỉ giữ bản nháp mới nhất cho từng công cụ và loại nội dung.

Trình duyệt lưu bản nháp trong IndexedDB, gồm cả tệp âm thanh giảng viên tải lên hoặc ghi trực tiếp để có thể công bố sau. Với audio có sẵn trong khóa học, bản nháp chỉ tham chiếu đến tệp gốc. Khi lưu thành công vào Moodle, lưu vào lịch sử hoặc chọn **Bỏ bản nháp**, trình duyệt xóa bản nháp tương ứng. Xóa dữ liệu trang web cũng làm mất bản nháp. Trên máy dùng chung, hãy lưu bài hoặc bỏ bản nháp trước khi rời máy.

### 9.1. Luồng dành cho Giảng viên (trong một khóa học)

1. **Tạo Quiz hoặc Bài giảng từ PDF / Audio / Ghi âm trực tiếp:**
   - Vào một khóa học → bật **Chế độ chỉnh sửa** → bấm **Thêm hoạt động hoặc tài nguyên** → chọn **Trắc nghiệm** (`Quiz`) hoặc **Bài học** (`Lesson`).
   - Hộp chọn nguồn xuất hiện:
     - **PDF**: tải một hoặc nhiều tệp `.pdf` (hoặc chọn tệp đã có trong khóa học) → cấu hình số câu, khung đánh giá **CodeLit × Bloom** (preset *Cân bằng*, *Cơ bản B1–B2*, *Đọc hiểu & gỡ lỗi B3–B4*, *Tư duy & thiết kế B5–B6* hoặc *Tùy chỉnh* từng bậc Bloom / kỹ năng `S1–S9`), tùy chọn **Kiểm soát chất lượng 6 tiêu chí** → sinh bản nháp.
     - **Audio / Ghi âm trực tiếp**: tải tệp âm thanh (`.mp3`, `.wav`, `.m4a`, `.ogg`, `.aac`, `.flac`) hoặc bấm ghi âm ngay trên trình duyệt → Whisper tự phiên âm → gọi Gemini sinh bản nháp.
   - Ở màn hình xem trước, giảng viên có thể:
     - Chỉnh sửa nội dung câu hỏi / bài giảng hoặc yêu cầu AI tinh chỉnh lại bằng ngôn ngữ tự nhiên.
     - Bấm **Kiểm chéo bằng AI** để LLM thứ hai tự giải mù và hiển thị trạng thái (*Khớp với nguồn / Cần xem lại / Chưa kiểm tra*) kèm câu trích dẫn bằng chứng nguyên văn.
     - Bấm xuất bản: **Quiz** được tạo ở trạng thái **ẩn** trong mục khóa học để giảng viên kiểm tra lại trước khi mở cho sinh viên; **Bài giảng** được tạo dưới dạng tài nguyên **Trang (`mod_page`)** dạng thẻ tương tác.

2. **Theo dõi tiến độ ôn tập của sinh viên:**
   - Mở một **Bài giảng AI** đã công bố trong khóa học → bấm nút **Tiến độ ôn tập** (`/local/pdfquiz/lecture_progress.php`) để xem danh sách sinh viên đã làm, số câu đúng và phân tích điểm mạnh/yếu theo từng kỹ năng `S1–S9` và bậc Bloom.

3. **Tạo bài giảng thuyết minh AI Voice theo từng slide:**
   - Trên thanh điều hướng phụ của khóa học, bấm **Thuyết minh bài giảng** → mở tab **Tạo bài giảng** (`quick_lecture.php`).
   - Tải tệp `.pptx`, `.pdf`, `.docx` hoặc `.txt`, chọn giọng có sẵn (`Minh Quân`, `Mai Anh`, `Adam`, `Ái Hân`) hoặc tải lên/quản lý **Giọng giảng viên** (tab **Giọng giảng viên**, nhận tệp ghi âm 3–30 giây hoặc bài giảng tới 500 MB — hệ thống tự trích đoạn giọng sạch nhất).
   - Bấm **Tạo kịch bản để duyệt** → kiểm tra lời giảng tiếng Việt từng slide, có thể sửa trực tiếp hoặc **Re-prompt** cho từng slide/toàn bài → bấm **Xác nhận kịch bản & tạo âm thanh**.
   - Khi hoàn tất, nghe thử trình phát tương tác từng slide hoặc để hệ thống tự xuất bản thành tài nguyên **Trang (`mod_page`)** trong mục khóa học đã chọn.

### 9.2. Luồng dành cho Sinh viên

1. Trên thanh điều hướng chính của Moodle, dùng **Hỗ trợ quiz** (`/local/microlearning/index.php`) và **Hỗ trợ bài giảng** (`/local/pdfquiz/lecture_support.php`) để tự tạo câu hỏi/bài giảng ôn tập từ PDF, Audio hoặc Ghi âm và xem lại lịch sử cá nhân.
2. Trong các **Bài giảng AI** của khóa học: làm câu hỏi luyện tập ngay trên thẻ (đáp án được lưu vào tài khoản trong `mdl_local_pdfquiz_practice`), xem giải thích ngay và bấm **Tạo đề ôn tập cá nhân hóa** (`adaptive_quiz.php`) để AI sinh bộ câu hỏi mới nhắm đúng vào kỹ năng `S1–S9` / bậc Bloom còn yếu.
3. Mở các bài giảng **AI Voice** đã công bố: xem trình chiếu từng slide đồng bộ với giọng thuyết minh, bật/tắt tự chuyển slide và xem phụ đề kịch bản đi kèm.

---

## 10. Kiểm thử tự động và Build lại mã nguồn JS (dành cho phát triển)

### 10.1. Unit Test cho hai dịch vụ Python (không cần gọi API mạng)

- **Chạy tại thư mục:** `<thu-muc-du-an>` *(lệnh đã tự `Push-Location` vào `pdfquiz\python_service` và `microlearning\engine`)*

```powershell
# 1. Kiểm thử PDF Service (CodeLit/Bloom framework, PDF batch, Blind Verifier)
Push-Location (Join-Path $pluginRoot 'pdfquiz\python_service')
& (Join-Path $moodleData 'pdfquiz-service\venv\Scripts\python.exe') -B -m unittest discover -s tests -v
Pop-Location

# 2. Kiểm thử Speech Engine (xác thực, nhập PPTX/PDF/DOCX/TXT, chọn clip giọng nói, API)
# Lưu ý: FastAPI TestClient cần gói 'httpx' nếu môi trường venv chưa cài sẵn:
# & (Join-Path $moodleData 'microlearning-speech\venv\Scripts\python.exe') -m pip install httpx
Push-Location (Join-Path $pluginRoot 'microlearning\engine')
& (Join-Path $moodleData 'microlearning-speech\venv\Scripts\python.exe') -B -m unittest discover -s tests -v
Pop-Location
```

### 10.2. Smoke Test tích hợp Moodle CLI (tự rollback dữ liệu tạm)

- **Chạy tại thư mục:** `<thu-muc-du-an>` *(hoặc đứng tại `moodle` và bỏ phần `$pluginRoot`, dùng `public\local\...`)*

```powershell
# Kiểm tra trạng thái & tích hợp local_pdfquiz (tạo/rollback dữ liệu tạm trong giao dịch)
& $phpExe (Join-Path $pluginRoot 'pdfquiz\tests\cli\smoke_pdf_quiz.php') --check
& $phpExe (Join-Path $pluginRoot 'pdfquiz\tests\cli\smoke_pdf_quiz.php') --run

# Kiểm tra trạng thái & tích hợp local_microlearning (Quiz/Audio)
& $phpExe (Join-Path $pluginRoot 'microlearning\tests\cli\smoke_quiz.php') --check
& $phpExe (Join-Path $pluginRoot 'microlearning\tests\cli\smoke_quiz.php') --run

# Kiểm tra kết nối thật với Speech Engine (:8010) và tổng hợp WAV thật (yêu cầu cổng 8010 đang chạy)
& $phpExe (Join-Path $pluginRoot 'microlearning\tests\cli\smoke_narration.php') --run
```

### 10.3. Kiểm thử & Build lại JavaScript (chỉ cần khi sửa code JS/CSS)

- **Chạy tại thư mục:** `<thu-muc-du-an>` *(lệnh tự `Push-Location` vào `microlearning\frontend` và `pdfquiz`)*

```powershell
# Chạy unit test JS của local_microlearning
Push-Location (Join-Path $pluginRoot 'microlearning\frontend')
npm install
npm test
# Build lại dist/ và amd/build/ khi sửa JS/CSS của microlearning:
npm run build
npm run build:amd
Pop-Location

# Build lại amd/build/ khi sửa JS của local_pdfquiz:
Push-Location (Join-Path $pluginRoot 'pdfquiz')
npm install
npm run build:amd
Pop-Location

# Sau khi build lại AMD, xóa cache Moodle và nhấn Ctrl+F5 trên trình duyệt:
& $phpExe (Join-Path $moodleRoot 'admin\cli\purge_caches.php')
```

---

## 11. Khởi động lại hằng ngày (Tóm tắt nhanh)

Sau khi đã cài đặt lần đầu, mỗi lần mở máy chỉ cần thực hiện các bước sau. Toàn bộ các lệnh dưới đây **chạy tại thư mục `<thu-muc-du-an>`** (thư mục cha chứa `moodle` và `moodledata`):

1. **Bật Laragon** → bấm **Start All** (Apache + MySQL).
2. **Terminal 1 — Bật PDF Service (`:8002`)** *(chạy tại `<thu-muc-du-an>`)*:
   ```powershell
   $projectRoot = (Get-Location).Path
   $env:LITELLM_LOCAL_MODEL_COST_MAP = 'True'
   & (Join-Path $projectRoot 'moodledata\pdfquiz-service\venv\Scripts\python.exe') -B (Join-Path $projectRoot 'moodle\public\local\pdfquiz\python_service\server.py')
   ```
3. **Terminal 2 — Bật Speech Engine (`:8010`)** *(chạy tại `<thu-muc-du-an>`)*:
   ```powershell
   $projectRoot = (Get-Location).Path
   $env:HF_HOME = Join-Path $projectRoot 'moodledata\microlearning-speech\models'
   $env:HF_HUB_DISABLE_TELEMETRY = '1'
   $env:HF_HUB_DISABLE_IMPLICIT_TOKEN = '1'
   # Nếu bạn có cấu hình token trong Moodle Admin, đặt lại đúng biến dưới đây:
   # $env:MICROLEARNING_SPEECH_TOKEN = '<token-toi-thieu-32-ky-tu>'
   & (Join-Path $projectRoot 'moodledata\microlearning-speech\venv\Scripts\python.exe') -B (Join-Path $projectRoot 'moodle\public\local\microlearning\engine\server.py')
   ```
   *(Hoặc đứng tại `moodle\public\local\microlearning\engine` và chạy container Docker ở Mục 7.2 Cách B.)*
4. *(Tùy chọn)* **Terminal 3 — Moodle Cron cho tác vụ thuyết minh chạy ngầm khi đóng trình duyệt** *(chạy tại `<thu-muc-du-an>`)*:
   ```powershell
   $projectRoot = (Get-Location).Path
   php (Join-Path $projectRoot 'moodle\admin\cli\adhoc_task.php') --execute --classname='\local_microlearning\task\generate_narration' --keep-alive=3600
   ```

---

## 12. Xử lý lỗi thường gặp

| Triệu chứng / Lỗi | Nguyên nhân & Cách khắc phục |
| --- | --- |
| Thêm **Trắc nghiệm** hoặc **Bài học** nhưng không thấy hộp chọn nguồn PDF / Audio / Ghi âm | Chưa chép 3 tệp vá Activity Chooser (Mục 4) hoặc trình duyệt còn cache cũ. Chạy lại Mục 4, chạy `php admin/cli/purge_caches.php` và nhấn `Ctrl + F5`. |
| `Cannot connect to http://127.0.0.1:8002` khi xử lý PDF / kiểm chéo / Adaptive Quiz | PDF Service chưa chạy hoặc chạy sai cổng. Bật lại Terminal 1 (Mục 6.3) và kiểm tra `http://127.0.0.1:8002/health` hoặc `/local/pdfquiz/admin_check.php`. |
| PDF dạng scan ảnh báo không có nội dung (`has_tesseract_ocr: false`) | Máy chưa cài Tesseract OCR hoặc thiếu gói ngôn ngữ `vie`. Cài Tesseract vào `C:\Program Files\Tesseract-OCR\` (hoặc đưa vào `PATH`), bật **Selective OCR** trong Moodle Admin rồi khởi động lại cổng `8002`. |
| Lỗi gọi Gemini `404` / model không tồn tại hoặc `429` quá hạn mức | Tài khoản API key chưa hỗ trợ tên model mặc định hoặc hết quota Free Tier. Đổi **Model Gemini mặc định** (ví dụ sang `gemini/gemini-2.5-flash` hoặc `gemini/gemini-2.5-flash-lite`) trong **PDF Quiz AI** và trong `.env`. |
| Bấm **Kiểm chéo bằng AI** trả về toàn bộ *Chưa kiểm tra (`unsure`)* | Kiểm tra **Model kiểm tra** và **API key của model kiểm tra** trong cài đặt **PDF Quiz AI** (nếu dùng Groq/OpenAI/Anthropic cần cung cấp đúng key ở Moodle Admin hoặc `.env`) và kiểm tra log ở Terminal 1. |
| AI Voice báo *Quản trị viên chưa kích hoạt nhà cung cấp AI (Generate text)* | Chưa cấu hình **Moodle Core AI**. Mở `https://moodle.test/ai/configure.php`, bật ít nhất một provider hỗ trợ `Generate text` kèm API key hợp lệ (Mục 7.1). |
| AI Voice báo `speechunavailable` hoặc lỗi `401 speechauth` | Speech Engine (`:8010`) chưa chạy, hoặc token ở Moodle Admin không khớp với `$env:MICROLEARNING_SPEECH_TOKEN` (hoặc token ngắn hơn 32 ký tự ASCII). Kiểm tra `http://127.0.0.1:8010/v1/health`. |
| Tải `.pptx` trong AI Voice nhưng chỉ hiện thẻ chữ, không có ảnh slide PNG | Máy chạy Python trực tiếp chưa cài LibreOffice (`soffice` không có trong `PATH`). Cài LibreOffice và thêm vào `PATH`, hoặc chạy Speech Engine bằng Docker (Mục 7.2 Cách B). |
| Audio / Ghi âm trực tiếp không bật được micro hoặc báo lỗi tải Whisper WASM | Chưa mở Moodle bằng **HTTPS** (`https://moodle.test`), chứng chỉ SSL chưa được tin cậy, hoặc VirtualHost thiếu `AddType application/wasm .wasm` (Mục 5.2). |
| Tải tệp ghi âm/giọng mẫu lớn báo lỗi dung lượng | Tăng `upload_max_filesize = 512M` và `post_max_size = 512M` trong `php.ini` (Mục 5.1) và khởi động lại Apache. |
| Câu hỏi CodeLit × Bloom không hiện thẻ `bloom:*` / `skill:S#` trong Question Bank | Chưa bật tính năng Thẻ của Moodle. Vào **Quản trị hệ thống → Tính năng nâng cao** và bật **Kích hoạt thẻ (`usetags`)**. |
