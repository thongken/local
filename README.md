# Microlearning và PDF Quiz AI cho Moodle 5.3

Repo này chứa hai plugin Moodle `local_microlearning` và `local_pdfquiz`. Giảng viên có thể tạo trắc nghiệm và bài giảng từ PDF, Audio hoặc Ghi âm, duyệt bản nháp trước khi đưa nội dung vào khóa học và tạo WAV thuyết minh bằng giọng AI. Sinh viên có hai mục **Hỗ trợ quiz** và **Hỗ trợ bài giảng** để tự học và mở lại nội dung đã lưu.

Hướng dẫn dưới đây dùng **Windows, Laragon và PowerShell**. Lệnh clone lấy nhánh mặc định `main` của [thongken/local](https://github.com/thongken/local) để cài trên Moodle 5.3, build `20261005`.

## 1. Chuẩn bị Moodle và Laragon

1. Tải [Moodle 5.3 ZIP](https://download.moodle.org/download.php/stable503/moodle-5.3.zip) và dùng **Extract All** để giải nén vào vị trí bạn chọn. Thư mục gốc Moodle có `public\index.php`, `public\version.php` và `admin\cli`. Xem `public\version.php` để xác nhận build trước khi áp dụng bộ vá Activity Chooser.
2. Cài [Laragon](https://laragon.org/download) và [Git for Windows](https://git-scm.com/download/win). Cấu hình VirtualHost riêng ở bước 4 cho phép Moodle nằm ở vị trí đã giải nén.
3. Trong Laragon, chọn **Apache**, **PHP 8.3 x64** và **MySQL 8.4**. Từ menu PHP, mở `php.ini`, đặt `max_input_vars = 5000` hoặc cao hơn. Bật các extension Moodle yêu cầu, chẳng hạn `mysqli`, `intl`, `curl`, `sodium`, `gd`, `zip` và `mbstring`. [Yêu cầu Moodle 5.3](https://moodledev.io/general/releases/5.3)
4. Cài [Python 3.13 x64](https://www.python.org/downloads/windows/) và thêm Python vào `PATH` nếu cần thử PDF hoặc tạo WAV. Mở PowerShell mới và chạy `python --version` để kiểm tra.

## 2. Clone hai plugin

### Moodle mới giải nén

1. Trong File Explorer, mở thư mục `public` bên trong thư mục Moodle vừa giải nén.
2. Xóa thư mục `local` gốc của gói ZIP nếu trong đó chỉ có `readme.txt` và `upgrade.txt`.
3. Ngay tại thư mục `public`, gõ `powershell` vào thanh địa chỉ và nhấn **Enter**. Chạy lệnh sau.

   ~~~powershell
   git clone https://github.com/thongken/local.git
   ~~~

Git tự tạo `public\local` theo tên repo. Sau khi clone, mở `local` để kiểm tra có hai thư mục `microlearning` và `pdfquiz`. Repo có sẵn JavaScript đã build để dùng sau khi cài plugin.

### Moodle đã có plugin trong public/local

Giữ thư mục `public\local` hiện có. Clone repo vào một thư mục riêng ngoài `public`, rồi chép hai thư mục `microlearning` và `pdfquiz` vào `public\local`. Nếu cập nhật một site đã cài hai plugin, sao lưu database, `moodledata` và mã nguồn site trước. Nếu `public\local` đã là bản clone trên nhánh `main` của repo này, cập nhật ngay trên `main`.

## 3. Áp dụng bộ vá Activity Chooser

### Đặt biến đường dẫn

Mở PowerShell tại thư mục gốc Moodle, nơi có `public` và `admin\cli`. Nếu đang ở `public` sau khi clone, gõ `cd ..` để về thư mục gốc. Chạy khối sau để đặt đường dẫn cho bộ vá và dịch vụ Python.

~~~powershell
$moodleRoot = (Get-Location).Path
$moodlePublic = Join-Path $moodleRoot 'public'
$pluginRoot = Join-Path $moodlePublic 'local'
$moodleData = Join-Path (Split-Path -Parent $moodleRoot) 'moodledata'

if (!(Test-Path -LiteralPath (Join-Path $moodlePublic 'version.php') -PathType Leaf) -or
    !(Test-Path -LiteralPath (Join-Path $moodleRoot 'admin\cli') -PathType Container)) {
    throw 'Hãy mở PowerShell tại thư mục gốc Moodle, nơi có public và admin\cli.'
}
~~~

Mặc định `$moodleData` là thư mục `moodledata` ngang cấp với thư mục Moodle. Nếu site của bạn dùng một thư mục khác, đặt `$moodleData` theo giá trị `$CFG->dataroot` lúc cấu hình hoặc trong `config.php`. Giữ dữ liệu và môi trường Python bên ngoài thư mục web `public`. [Hướng dẫn thư mục dữ liệu](https://docs.moodle.org/503/en/Installing_Moodle)

### Sao chép bộ vá

Sao chép ba file từ `microlearning\moodle-core\public` sang đúng vị trí dưới `moodle\public`. Bộ này mở hộp chọn nguồn khi giảng viên thêm **Trắc nghiệm** hoặc **Bài học**. Nếu site đã tùy chỉnh Activity Chooser, sao lưu ba file đích trước khi ghi đè.

~~~powershell
$patchRoot = Join-Path $pluginRoot 'microlearning\moodle-core\public'
$coreFiles = @(
    'course\format\amd\src\local\activitychooser\dialogue.js'
    'course\format\amd\build\local\activitychooser\dialogue.min.js'
    'course\format\amd\build\local\activitychooser\dialogue.min.js.map'
)

foreach ($file in $coreFiles) {
    if (!(Test-Path -LiteralPath (Join-Path $patchRoot $file) -PathType Leaf)) {
        throw "Thiếu file trong bộ vá: $file"
    }
    if (!(Test-Path -LiteralPath (Join-Path $moodlePublic $file) -PathType Leaf)) {
        throw "Thiếu file Moodle đích: $file"
    }
}

foreach ($file in $coreFiles) {
    Copy-Item -LiteralPath (Join-Path $patchRoot $file) `
        -Destination (Join-Path $moodlePublic $file) -Force -ErrorAction Stop
}
~~~

`Copy-Item` giữ cả ba file nguồn trong repo để dùng lại khi cài trên máy khác. Sau khi cập nhật mã Moodle hoặc plugin, kiểm tra lại bộ vá tương ứng với bản Moodle trước khi áp dụng.

## 4. Cấu hình Laragon và cài Moodle

### VirtualHost và HTTPS

1. Bật **Auto SSL** trong Laragon. Dùng **Menu → Apache → SSL → Add laragon.crt to Trust Store** để Windows tin cậy chứng chỉ Laragon. Kiểm tra chứng chỉ có tên miền `moodle.test`. [Auto SSL của Laragon](https://laragon.org/docs/auto-ssl)
2. Nếu file `C:\Windows\System32\drivers\etc\hosts` chưa có tên miền này, mở file bằng trình soạn thảo có quyền quản trị và thêm dòng sau.

   ~~~text
   127.0.0.1 moodle.test
   ~~~

3. Tạo VirtualHost `moodle.test.conf` trong thư mục `etc\apache2\sites-enabled` của Laragon. Nếu `moodle.test` đã có VirtualHost, sửa cấu hình hiện có. Với cấu hình tự tạo có tiền tố `auto.`, Laragon hướng dẫn bỏ tiền tố đó trước khi chỉnh. [VirtualHost của Laragon](https://laragon.org/docs/pretty-urls)
4. Mẫu dưới đây dùng Laragon tại `C:\laragon`. Dùng `$moodlePublic -replace '\\', '/'` trong PowerShell để lấy giá trị điền vào `MOODLE_PUBLIC`. Thay hai đường dẫn chứng chỉ theo vị trí Laragon và chứng chỉ thực tế. DocumentRoot của Moodle 5.3 trỏ vào `public`. [Cấu trúc Moodle 5.3](https://moodledev.io/docs/5.3/guides/restructure)

~~~apache
Define MOODLE_PUBLIC "C:/Projects/moodle/public"

<Directory "${MOODLE_PUBLIC}">
    Options FollowSymLinks
    AllowOverride None
    Require all granted
    DirectoryIndex index.php
    AcceptPathInfo On
    FallbackResource /r.php
    AddType application/wasm .wasm
</Directory>

<VirtualHost *:80>
    ServerName moodle.test
    DocumentRoot "${MOODLE_PUBLIC}"
</VirtualHost>

<VirtualHost *:443>
    ServerName moodle.test
    DocumentRoot "${MOODLE_PUBLIC}"
    SSLEngine on
    SSLCertificateFile "C:/laragon/etc/ssl/laragon.crt"
    SSLCertificateKeyFile "C:/laragon/etc/ssl/laragon.key"
</VirtualHost>
~~~

Bấm **Start All** để chạy Apache và MySQL. Nếu hai dịch vụ đã chạy, bấm **Reload** sau khi sửa VirtualHost. Dùng `https://moodle.test` để trình duyệt có thể cấp quyền micro.

### Database và trình cài đặt web

1. Với site cài mới, mở **Database** trong Laragon để vào HeidiSQL. Kết nối MySQL rồi tạo database trống bằng một tài khoản có quyền tạo database.

   ~~~sql
   CREATE DATABASE moodle53 CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ~~~

2. Tạo thư mục dữ liệu mới và kiểm tra đường dẫn để điền vào trình cài. Chọn một thư mục trống cho site mới.

   ~~~powershell
   New-Item -ItemType Directory -Path $moodleData -Force | Out-Null
   Write-Output $moodleData
   ~~~

3. Mở `https://moodle.test` rồi chạy trình cài đặt với **MySQL (mysqli)**. Tên database và thông tin kết nối phải khớp với máy bạn.

   | Mục | Giá trị |
   | --- | --- |
   | Địa chỉ web | `https://moodle.test` |
   | Thư mục dữ liệu | Đường dẫn `$moodleData` in ở bước trên |
   | Máy chủ và cổng MySQL | `127.0.0.1` và `3306` theo cấu hình mặc định |
   | Tên database | `moodle53` nếu dùng lệnh mẫu |
   | Tên đăng nhập và mật khẩu | Tài khoản MySQL có quyền trên database này |
   | Tiền tố bảng | `mdl_` |

4. Moodle tạo `config.php` ở thư mục gốc. Nếu trình cài yêu cầu tự lưu, lưu nội dung nó cung cấp vào `config.php` tại vị trí đó rồi tiếp tục.
5. Tạo tài khoản quản trị, đặt tên site và hoàn tất cài hai plugin nếu còn thông báo cập nhật tại **Quản trị hệ thống → Thông báo**.

**Nếu Moodle đã cài**, dùng database và thư mục dữ liệu ghi trong `config.php`. Sau khi chép plugin và áp dụng bản vá, mở **Terminal** của Laragon, vào thư mục gốc Moodle rồi chạy `php .\admin\cli\upgrade.php` để Moodle cài hoặc nâng cấp plugin.

Sau khi cài hoặc cập nhật, dùng Terminal Laragon để xóa cache. Nếu Terminal đang dùng Command Prompt, gõ `powershell` trước. Khi được hỏi, nhập đường dẫn đến thư mục gốc Moodle mà bạn đã giải nén.

~~~powershell
Set-Location -LiteralPath (Read-Host 'Nhap duong dan thu muc goc Moodle') -ErrorAction Stop
php -v
php .\admin\cli\purge_caches.php
~~~

Kiểm tra `php -v` đang dùng PHP 8.3 x64 của Laragon. Trở lại trình duyệt và nhấn **Ctrl+F5**.

## 5. Khởi động dịch vụ theo tính năng

| Tính năng | Cần chạy |
| --- | --- |
| Tạo Quiz hoặc bài giảng từ PDF | Dịch vụ PDF cổng `8002` và Gemini |
| Tạo Quiz hoặc bài giảng từ Audio/Ghi âm | Trình duyệt chạy Whisper và gọi Gemini |
| Nhập slide, chuẩn bị mẫu giọng và tạo WAV thuyết minh | Dịch vụ Speech cổng `8010`. Tạo WAV cần Moodle cron. Biên tập kịch bản bằng Gemini là tùy chọn. |

### PDF Quiz AI trên cổng 8002

Mở PowerShell tại thư mục gốc Moodle và chạy khối **Đặt biến đường dẫn** ở bước 3. Tạo môi trường và cài thư viện một lần.

~~~powershell
$pdfService = Join-Path $pluginRoot 'pdfquiz\python_service'
$pdfVenv = Join-Path $moodleData 'pdfquiz-service\venv'
$pdfPython = Join-Path $pdfVenv 'Scripts\python.exe'

python -m venv $pdfVenv
& $pdfPython -m pip install -r (Join-Path $pdfService 'requirements.txt')
~~~

Sau khi cài thư viện, chạy dịch vụ và giữ cửa sổ mở.

~~~powershell
& $pdfPython -B (Join-Path $pdfService 'server.py')
~~~

1. Mở `http://127.0.0.1:8002/health` để kiểm tra. Khi cần OCR cho PDF scan, cài thêm **Tesseract OCR** và dữ liệu ngôn ngữ tiếng Việt, tiếng Anh. Trường `has_tesseract_ocr` trong kết quả health cho biết dịch vụ đã phát hiện Tesseract.
2. Trong Moodle, vào **Quản trị hệ thống → Plugins → Local plugins → PDF Quiz AI** và đặt URL dịch vụ là `http://127.0.0.1:8002`.
3. Nhập khóa Gemini dùng chung hoặc bật tùy chọn cho người dùng nhập khóa riêng. Chọn model mà dự án Google có quyền dùng, theo dạng `gemini/<mã-model>` trong cấu hình PDF Quiz. [Thiết lập khóa Gemini](https://ai.google.dev/gemini-api/docs/api-key)
4. Lưu rồi mở [Kiểm tra kết nối dịch vụ PDF](https://moodle.test/local/pdfquiz/admin_check.php) bằng tài khoản quản trị. [Tài liệu plugin PDF](pdfquiz/README.md)

Khi khởi động lại, chạy khối **Đặt biến đường dẫn**, ba dòng gán biến PDF rồi lệnh chạy `server.py`. Giữ môi trường đã tạo để dùng lại.

### Microlearning Speech Engine trên cổng 8010

Trong Moodle, vào **Quản trị hệ thống → Plugins → Local plugins → Microlearning** và đặt **URL dịch vụ thuyết minh** là `http://127.0.0.1:8010`. Tạo token một lần bằng lệnh dưới đây, dán kết quả vào **Token dịch vụ thuyết minh** và lưu.

~~~powershell
$tokenBytes = New-Object byte[] 32
$generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$generator.GetBytes($tokenBytes)
$generator.Dispose()
[Convert]::ToBase64String($tokenBytes)
~~~

Mở cửa sổ PowerShell riêng tại thư mục gốc Moodle, chạy khối **Đặt biến đường dẫn**, rồi tạo môi trường và cài thư viện một lần.

~~~powershell
$speechEngine = Join-Path $pluginRoot 'microlearning\engine'
$speechRuntime = Join-Path $moodleData 'microlearning-speech'
$speechVenv = Join-Path $speechRuntime 'venv'
$speechPython = Join-Path $speechVenv 'Scripts\python.exe'

python -m venv $speechVenv
& $speechPython -m pip install -r (Join-Path $speechEngine 'requirements.txt')
~~~

Chạy dịch vụ và nhập đúng token đang lưu trong Moodle khi được hỏi.

~~~powershell
$env:MICROLEARNING_SPEECH_TOKEN = [System.Management.Automation.PSCredential]::new(
    'speech', (Read-Host 'Token dich vu thuyet minh' -AsSecureString)
).GetNetworkCredential().Password
$env:HF_HOME = Join-Path $speechRuntime 'models'
& $speechPython -B (Join-Path $speechEngine 'server.py')
~~~

Giữ cửa sổ dịch vụ mở. VieNeu tải model ở lần tổng hợp đầu tiên, cần kết nối Hugging Face lúc đó. Khi khởi động lại, chạy khối **Đặt biến đường dẫn**, bốn dòng gán biến Speech và khối chạy dịch vụ với token cũ. [Tài liệu Speech Engine](microlearning/engine/README.md)

## 6. Chạy thử bằng tài khoản giảng viên và sinh viên

Tạo một khóa học mẫu, dùng tài khoản có quyền chỉnh sửa hoạt động và ghi danh một tài khoản với vai trò **Sinh viên**.

### Giảng viên tạo trắc nghiệm

1. Bật **Chế độ chỉnh sửa**. Trong một phần học, chọn **Thêm nội dung → Hoạt động → Trắc nghiệm → Thêm**.
2. Chọn **Theo cách thông thường**, **Từ audio**, **Ghi âm trực tiếp** hoặc **Từ file PDF**. Thử một PDF nhỏ có lớp chữ, một MP3 ngắn hoặc ghi một đoạn qua micro. Audio và ghi âm cần nhập khóa Gemini trong form và tải Whisper ở lần đầu.
3. Xem trước kết quả, sau đó dùng nút lưu ở bản xem trước. Với Audio/Ghi âm, nút hiện là **Lưu vào lịch sử**. Kết quả của luồng trong khóa học là một hoạt động **Trắc nghiệm** ẩn để giảng viên duyệt câu hỏi trước khi bật hiển thị.

### Giảng viên tạo bài giảng dạng thẻ

1. Trong cùng phần học, chọn **Thêm nội dung → Hoạt động → Bài học → Thêm**, rồi chọn PDF, Audio hoặc Ghi âm trực tiếp.
2. Tạo bản nháp. Bấm **Chỉnh sửa nội dung**, duyệt hoặc sửa từng phần rồi chọn **Áp dụng chỉnh sửa**.
3. Bấm **Công bố bài giảng**. Moodle tạo tài nguyên **Trang** trong phần học đã chọn. Đăng nhập tài khoản sinh viên và mở Trang đó để kiểm tra các thẻ bài giảng.
4. Đăng nhập lại bằng tài khoản giảng viên, mở bài giảng và chọn **Tiến độ ôn tập** để xem số câu đã làm, số câu đúng và trạng thái của từng sinh viên.

Trong cả hai luồng, chọn nhiều PDF hoặc nhiều audio trong một lần tải để tạo một quiz hoặc bài giảng. Hệ thống xử lý theo thứ tự hiện trên form. Giới hạn dung lượng và thời lượng áp dụng cho cả lô. Khoảng trang PDF tính trên tài liệu đã ghép. Sau khi dừng micro, chọn **Tiếp tục ghi âm** để nối đoạn mới, hoặc **Ghi âm lại từ đầu** để bắt đầu bản ghi mới.

### Sinh viên tạo và lưu nội dung tự học

- **Hỗ trợ quiz** trên thanh điều hướng có ba nguồn Audio, Ghi âm và PDF để tạo tóm tắt và câu hỏi tự luyện.
- **Hỗ trợ bài giảng** có ba nguồn tương ứng để tạo bài đọc dạng thẻ. Trong **Câu hỏi ôn tập**, chọn một phương án để xem phản hồi và giải thích. Moodle tự lưu đáp án để bạn tiếp tục sau khi tải lại trang. Bài tự học được lưu vào lịch sử riêng khi bạn trả lời câu đầu tiên.
- Sau khi tạo, bấm **Lưu vào lịch sử** rồi mở **Lịch sử Audio và Ghi âm** hoặc **Lịch sử PDF** trong mục đang dùng. Mỗi mục Quiz hoặc Bài giảng mở đúng loại nội dung tương ứng.

### Giảng viên tạo WAV thuyết minh

1. Trong khóa học, vào **Xem thêm → Thuyết minh bài giảng**. Dùng **Nhập slide** cho PPTX, PDF có lớp chữ hoặc TXT. Trong **Tạo lời giảng → Từ bản ghi âm**, có thể chọn AAC, FLAC, M4A, MP3, OGG hoặc WAV và bấm **Chép lời từ bản ghi**. Luồng chép lời hỗ trợ tối đa 30 phút và 500 MB.
2. Duyệt kịch bản, chọn giọng AI có sẵn hoặc dùng mẫu giọng đã lưu ở **Giọng giảng viên**. Nếu muốn Gemini biên tập kịch bản, đặt khóa cá nhân và model ở **Cấu hình AI**, đồng ý gửi kịch bản rồi bấm **Biên tập bằng Gemini**.
3. Bấm **Tạo lời giảng**. Khi thấy **Đang chờ Moodle cron**, giữ Speech Engine chạy rồi mở Terminal Laragon tại thư mục gốc Moodle và chạy:

   ~~~powershell
   php .\admin\cli\cron.php
   ~~~

4. Bấm **Làm mới trạng thái** để nghe hoặc tải WAV khi hoàn tất. Khi chạy site thường xuyên, dùng **Windows Task Scheduler** để gọi đúng `php.exe` của Laragon với đường dẫn đến `admin\cli\cron.php` của site mỗi phút. Đặt đường dẫn đối số trong dấu nháy nếu có khoảng trắng. [Hướng dẫn Moodle cron](https://docs.moodle.org/503/en/Cron)

## 7. Khởi động lại và xử lý lỗi

Mỗi lần mở máy, bấm **Start All** trong Laragon và vào `https://moodle.test`. Bật lại dịch vụ Python theo tính năng cần dùng ở bước 5. Nếu đang thử tạo WAV, bảo đảm cron chạy sau khi gửi tác vụ.

| Hiện tượng | Cách kiểm tra |
| --- | --- |
| Clone lỗi hoặc clone ra bản khác | Kiểm tra quyền truy cập repo và chạy `git branch --show-current` trong `public\local`. Bản clone mới dùng nhánh `main`. |
| `moodle.test` mở sai site, thiếu CSS hoặc báo lỗi chứng chỉ | Kiểm tra file `hosts`, DocumentRoot trỏ đúng `public` và đường dẫn chứng chỉ trong VirtualHost. Reload Laragon. |
| Bấm **Trắc nghiệm → Thêm** hoặc **Bài học → Thêm** đi vào form mặc định | Kiểm tra ba file Activity Chooser, hai plugin đã cài và các file AMD đã build. Chạy purge cache rồi nhấn **Ctrl+F5**. |
| Thiếu **Hỗ trợ quiz** hoặc **Hỗ trợ bài giảng** | Thử tài khoản sinh viên đã ghi danh, kiểm tra quyền dùng công cụ và quyền hiển thị trên thanh điều hướng ở khóa học. |
| Trình duyệt chưa dùng được micro | Mở site qua HTTPS với chứng chỉ đã tin cậy và cấp quyền micro cho `moodle.test`. |
| Không kết nối được dịch vụ PDF | Chạy PDF service và kiểm tra `http://127.0.0.1:8002/health`. Nếu PDF scan thiếu chữ, kiểm tra cấu hình OCR/Tesseract và Vision trong plugin. |
| Speech Engine báo lỗi xác thực hoặc giọng đọc chưa sẵn sàng | Kiểm tra cổng `8010` và token trong plugin trùng với token nhập khi chạy Python. |
| WAV đứng ở **Đang chờ Moodle cron** | Giữ Speech Engine chạy, gọi `php .\admin\cli\cron.php` ở thư mục Moodle rồi bấm **Làm mới trạng thái**. |
| Gemini báo lỗi khóa, model hoặc hạn mức | Kiểm tra khóa và model đang dùng trong luồng tương ứng. Audio/Ghi âm dùng model mặc định trong [cấu hình frontend](microlearning/frontend/src/config.js). Thử đầu vào ngắn để kiểm tra lại. |
| Moodle từ chối tệp lớn | Kiểm tra `upload_max_filesize`, `post_max_size`, giới hạn site, khóa học và plugin. Reload Apache sau khi sửa `php.ini`. |

Để xem dữ liệu, mở database của site trong HeidiSQL. Tên database, tiền tố bảng và vị trí dữ liệu được cấu hình trong `config.php`. Các bảng `local_microlearning_*` và `local_pdfquiz_*` thuộc cùng database Moodle và dùng tiền tố của site, ví dụ `mdl_`.
