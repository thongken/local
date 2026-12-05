# Khung Đánh Giá Nhận Thức Thích Nghi (CodeLit × Bloom) & Hệ Thống Rà Soát Chất Lượng MCQ bằng AI cho Moodle 5.3

Tài liệu này mô tả chi tiết phần mở rộng **Khung đánh giá nhận thức thích nghi (09 nhóm kỹ năng đọc/nghe hiểu tổ chức theo 06 bậc Bloom cải tiến)**, **Cổng rà soát chất lượng câu hỏi 2 tầng theo Rubric 6 tiêu chí**, **Bảng kết quả theo kỹ năng & Đề ôn cá nhân hóa khép kín (Adaptive Quiz)**, và **Dashboard thống kê lớp học** tích hợp vào hai plugin Moodle của dự án: `local_pdfquiz` và `local_microlearning`.

---

## Mục lục

1. [Tổng quan, Phạm vi triển khai & Giới hạn bài toán](#1-tổng-quan-phạm-vi-triển-khai--giới-hạn-bài-toán)
2. [Cơ sở lý thuyết, Nguồn tài liệu tham khảo & Tiêu chí đánh giá](#2-cơ-sở-lý-thuyết-nguồn-tài-liệu-tham-khảo--tiêu-chí-đánh-giá)
3. [Chi tiết các chức năng nghiệp vụ đã xây dựng](#3-chi-tiết-các-chức-năng-nghiệp-vụ-đã-xây-dựng)
4. [Chi tiết thay đổi Source Code Moodle (so với nhánh `main`)](#4-chi-tiết-thay-đổi-source-code-moodle-so-với-nhánh-main)
5. [Hướng dẫn tích hợp vào nhánh `main` của Moodle hiện tại](#5-hướng-dẫn-tích-hợp-vào-nhánh-main-của-moodle-hiện-tại)
6. [Giới hạn hiện tại, Kế hoạch thực nghiệm & Hướng phát triển](#6-giới-hạn-hiện-tại-kế-hoạch-thực-nghiệm--hướng-phát-triển)

---

## 1. Tổng quan, Phạm vi triển khai & Giới hạn bài toán

### 1.1. Mục tiêu
Khắc phục hai hạn chế phổ biến của hệ thống sinh câu hỏi trắc nghiệm tự động bằng LLM trên LMS:
1. Câu hỏi sinh ra thường thiên về ghi nhớ bề mặt (bậc Nhớ/Hiểu), thiếu kiểm soát mục tiêu nhận thức và dễ có phương án nhiễu kém chất lượng (*"Tất cả đều đúng"*, đáp án đúng dài bất thường, sai mục tiêu Bloom/kỹ năng, hoặc suy diễn không có căn cứ).
2. Người học làm xong trắc nghiệm chỉ thấy điểm số tổng mà chưa có tổng hợp tỷ lệ đúng theo nhóm kỹ năng để gợi ý ôn tập có trọng tâm.

### 1.2. Phạm vi triển khai trong hệ thống AI-LMS của nhóm
Hệ thống hiện tại triển khai theo phạm vi **AI-LMS đa nguồn học liệu** của nhóm trên Moodle 5.3, áp dụng **đồng nhất cho cả 03 nguồn đầu vào** (bao gồm học liệu lý thuyết lẫn slide lập trình/KHMT có nhúng đoạn mã):
- **Tài liệu PDF** (`local_pdfquiz`): Tạo Quiz khóa học, Bài giảng khóa học (`mod_page`), Quiz cá nhân và Bài giảng tự học.
- **Tệp Audio tải lên** (`local_microlearning`, `kind=audio`): Tạo Quiz khóa học, Bài giảng khóa học, Quiz cá nhân và Bài giảng tự học.
- **Ghi âm trực tiếp từ Micro** (`local_microlearning`, `kind=record`): Tạo Quiz khóa học, Bài giảng khóa học, Quiz cá nhân và Bài giảng tự học.

### 1.3. Phân định phạm vi so với bài toán CodeLit gốc
- **Abstract công khai của CodeLit [7]** xác định trọng tâm bài toán là kiểm tra mức độ hiểu **mã nguồn do sinh viên nộp**. **Goodfellow et al. [2]** triển khai sinh câu hỏi từ bài nộp kèm đề bài, ngôn ngữ lập trình và skeleton code (tr. 3–4).
- Trong phạm vi đồ án AI-LMS đa phương thức hiện tại trên Moodle, **CodeLit đóng vai trò nguồn cảm hứng để xây dựng khung kỹ năng thích nghi** áp dụng cho học liệu PDF / Audio / Ghi âm; kiểu cá nhân hóa đã triển khai là **cá nhân hóa theo kết quả làm bài** (tổng hợp tỷ lệ đúng theo nhóm kỹ năng và sinh bộ đề ôn tập tập trung vào nhóm kỹ năng có tỷ lệ đúng thấp). Luồng tiếp nhận bài nộp mã nguồn sinh viên (CodeRunner/Assignment) được ghi nhận là **hướng mở rộng** ở Mục 6.

### 1.4. Ranh giới loại trừ (không can thiệp)
- **Không** áp dụng và **không** chỉnh sửa luồng thuyết minh giọng nói AI / xuất file WAV TTS (`narration.php`, `voices.php`, `import_content.php`, `microlearning/engine` trên cổng `8010`).
- **Không** chỉnh sửa lõi vòng lặp thử lại (retry loop) của hàm sinh quiz chính trong `local_microlearning` (`generateQuiz`).
- **Không** chỉnh sửa mã nguồn Moodle Core và **không** thay đổi cấu trúc bảng CSDL (**Zero DB Migration**).

---

## 2. Cơ sở lý thuyết, Nguồn tài liệu tham khảo & Tiêu chí đánh giá

> **Định vị cơ sở lý thuyết:** Hệ thống kế thừa ý tưởng sinh câu hỏi có điều khiển theo kỹ năng đọc hiểu từ Ghanem et al. [1], động lực kiểm tra hiểu sâu và phát hiện hiểu nhầm từ Goodfellow et al. [2] & Whalley et al. [3], điều khiển mục tiêu nhận thức theo Bloom từ Elkins et al. [4] & Saputro et al. [6], và các nguyên tắc chất lượng MCQ từ Doughty et al. [5]. Trên cơ sở đó, đồ án đề xuất **một khung 09 nhóm kỹ năng thích nghi tổ chức theo 06 bậc Bloom**, **rubric 6 tiêu chí rà soát chất lượng mở rộng** và **cơ chế gợi ý ôn tập thích nghi**. Các ánh xạ, ngưỡng và tỷ lệ phân bổ là **lựa chọn thiết kế ban đầu của đồ án**, cần được thẩm định tiếp qua đánh giá chuyên môn và thực nghiệm.

### 2.1. Danh mục nguồn tài liệu tham khảo & Phạm vi kế thừa

| Mã | Công trình nghiên cứu | Phần kế thừa vào hệ thống | Giới hạn — Phần do đồ án tự thích nghi / mở rộng |
|---|---|---|---|
| **[1]** | **Ghanem, B., Coleman, L. L., Dexter, J. R., von der Ohe, S. M., & Fyshe, A. (2022).** *Question Generation for Reading Comprehension Assessment by Modeling How and What to Ask.* Findings of ACL 2022, tr. 2131–2146. | Tư tưởng sinh câu hỏi có điều khiển theo kỹ năng đọc hiểu và lưu ý không ép cặp nội dung–kỹ năng không phù hợp. | Khung gốc **SBRCS** (*Story-Based Reading Comprehension Skills*) thuộc miền đọc hiểu truyện (9 kỹ năng: *Basic Story Elements, Character Traits, Close Reading, Figurative Language, Inferring, Predicting, Summarizing, Visualizing, Vocabulary*), và cả 9 kỹ năng đều có câu Literal & Inferential. Bộ `S1–S9` và ánh xạ sang Bloom trong hệ thống là **khung thích nghi mới** cho học liệu đại học đa nguồn. |
| **[2]** | **Goodfellow, M., Lambert, A., Booth, R., & Fagan, A. (2026).** *From Code to Questions: Leveraging Generative AI to Support Code Comprehension in Introductory Programming.* Human-Centric Intelligent Systems (HCIS), Springer. DOI: `10.1007/s44230-026-00150-9`. | Động lực dùng Generative AI tạo MCQ phát hiện sớm lỗ hổng hiểu biết / hiểu nhầm (*misconceptions*) và tích hợp LMS Moodle. | Bài gốc sinh câu hỏi từ **mã nguồn sinh viên nộp** (kèm đề bài, skeleton code); chưa có luồng nhận bài nộp code trong bản hiện tại và không xác nhận khung `S1–S9` hay chính sách Adaptive 75/25. |
| **[3]** | **Whalley, J. L., Lister, R., Thompson, E., Clear, T., Robbins, P., Kumar, P. K. A., & Prasad, C. (2006).** *An Australasian Study of Reading and Comprehension Skills in Novice Programmers, using the Bloom and SOLO Taxonomies.* Proc. ACE 2006 (CRPIT Vol. 52), tr. 243–252. | Áp dụng thang nhận thức Bloom cải tiến vào thiết kế và phân tích câu hỏi kiểm tra hiểu nội dung/mã nguồn. | Nghiên cứu chỉ ra mức nhận thức thực tế phụ thuộc cách người học giải câu hỏi; bộ câu phân loại trong Bảng 1 tập trung vào *Understand, Apply, Analyse* (không xác nhận MCQ đủ đo mọi bậc đến Create). |
| **[4]** | **Elkins, S., Kochmar, E., Cheung, J. C. K., & Serban, I. (2024).** *How Teachers Can Use Large Language Models and Bloom's Taxonomy to Create Educational Quizzes.* AAAI / EAAI 2024 (arXiv:2401.05914v2). | Kỹ thuật *controlled Bloom prompting*, vai trò giảng viên chọn cấu hình/chỉnh sửa câu hỏi, và khái niệm *answerability* (cho phép suy luận & vận dụng có căn cứ, không ép chép nguyên văn). | Nghiên cứu sinh câu hỏi mở để giáo viên tuyển chọn và chưa đánh giá tác động trực tiếp lên kết quả học tập; không kiểm chứng pipeline MCQ 4 lựa chọn cho đủ 6 bậc. |
| **[5]** | **Doughty, J., Wan, Z., Bompelli, A., Qayum, J., Wang, T., Zhang, J., Zheng, Y., Doyle, A., Sridhar, P., Agarwal, A., Bogart, C., Keylor, E., Kultur, C., Savelka, J., & Sakr, M. (2024).** *A Comparative Study of AI-Generated (GPT-4) and Human-crafted MCQs in Programming Education.* Proc. ACE 2024, Sydney (arXiv:2312.03173v1, CMU). | Các nguyên tắc chất lượng MCQ (đủ thông tin, 1 đáp án đúng, lựa chọn khác biệt, không lộ đáp án/nhiễu hiển nhiên, phù hợp mục tiêu học tập). | Rubric gốc (Hình 4) được **con người có chuyên môn** đánh giá với nhiều mức trả lời/N/A (gồm kiểm tra cú pháp/logic code), không phải 6 tiêu chí Boolean tự chấm bằng LLM. Rubric 6 tiêu chí và ngưỡng heuristic Tầng 1 của hệ thống là **rubric tổng hợp và mở rộng**. |
| **[6]** | **Saputro, H. T., Nurhasan, U., & Wijayaningrum, V. N. (2025).** *Programming Assessment in E-Learning through Rule-Based Automatic Question Generation with Large Language Models.* JAIC, Vol. 9, No. 6, tr. 3356–3362. | Sinh JSON ràng buộc theo Bloom, tính tỷ lệ đúng theo bậc Bloom và chỉ số độ khó câu hỏi $p = B/N$. | Bài gốc dùng **bài viết code cho Apply và Create** (chỉ dùng MCQ cho Remember, Understand, Analyze, Evaluate); các ngưỡng 70%/80% và chính sách 75/25 là cấu hình riêng của đồ án. |
| **[7]** | **CodeLit** (*CodeLit: A Skill-Based Framework for Automated Assessment of Code Comprehension*, Springer). | Chỉ dùng tóm tắt công khai để đối chiếu phạm vi bài toán đánh giá hiểu mã nguồn. | **Chưa có toàn văn** trong bộ tài liệu tham khảo; không dùng nguồn này để khẳng định tên hay ánh xạ gốc của 09 kỹ năng. |

---

### 2.2. Khung thích nghi: 09 nhóm kỹ năng tổ chức theo 06 bậc Bloom (cấu trúc phân cấp)

Hệ thống tổ chức **09 nhóm kỹ năng đọc/nghe hiểu (`S1–S9`) theo cấu trúc phân cấp gắn với 06 bậc nhận thức Bloom (`B1–B6`)**, đồng bộ giữa Python, JavaScript và PHP:

| Bậc Bloom | Mã | Quy ước mức xử lý mặc định* | Mã kỹ năng | Tên nhóm kỹ năng thích nghi (Việt / Anh) | Mục tiêu tác vụ đánh giá |
|---|---|---|---|---|---|
| **Nhớ** (*Remember*) | `B1` | Tường minh (*Literal*) | `S1` | Định danh thuật ngữ & khái niệm (*Concept & Term Identification*) | Nhận diện đúng định nghĩa, thuật ngữ trọng tâm trong học liệu. |
| **Nhớ** (*Remember*) | `B1` | Tường minh (*Literal*) | `S2` | Truy xuất chi tiết tường minh (*Explicit Detail Retrieval*) | Xác định chính xác dữ kiện, điều kiện, bước thực hiện nêu trực tiếp. |
| **Hiểu** (*Understand*) | `B2` | Tường minh (*Literal*) | `S3` | Tóm tắt & diễn giải ý chính (*Main Idea & Paraphrasing*) | Nhận diện diễn giải đúng ý cốt lõi bằng cách diễn đạt khác (không chép nguyên văn). |
| **Hiểu** (*Understand*) | `B2` | Suy luận (*Inferential*) | `S4` | Phân loại & so sánh khái niệm (*Classification & Comparison*) | Đối chiếu điểm giống/khác hoặc phân loại chính xác các khái niệm/phương pháp. |
| **Vận dụng** (*Apply*) | `B3` | Suy luận (*Inferential*) | `S5` | Vận dụng vào tình huống cụ thể (*Scenario Application*) | Áp dụng nguyên lý, quy trình hoặc công thức vào một ví dụ/ngữ cảnh mới cụ thể. |
| **Phân tích** (*Analyze*) | `B4` | Suy luận (*Inferential*) | `S6` | Phân tích quan hệ nhân quả & cấu trúc (*Cause-Effect & Structural Analysis*) | Phân tích nguyên nhân – hệ quả, vai trò hoặc sự phụ thuộc giữa các thành phần. |
| **Phân tích** (*Analyze*) | `B4` | Suy luận (*Inferential*) | `S7` | Suy luận hàm ý & phát hiện sai lệch (*Inference & Misconception Detection*) | Suy luận hệ quả không nói thẳng hoặc chỉ ra hiểu nhầm phổ biến sai so với tài liệu. |
| **Đánh giá** (*Evaluate*) | `B5` | Suy luận (*Inferential*) | `S8` | Đánh giá phương án & đánh đổi (*Critical Evaluation & Trade-offs*) | Đánh giá ưu/nhược điểm, giới hạn áp dụng hoặc chọn phương án tối ưu theo tiêu chí bài học. |
| **Sáng tạo** (*Create*) | `B6` | Suy luận (*Inferential*) | `S9` | Tổng hợp & đề xuất cải tiến / thiết kế (*Synthesis & Solution Design*) | Kết hợp nhiều ý trong bài để tổng hợp, mở rộng hoặc thiết kế phương án giải quyết vấn đề mới (nếu câu chỉ yêu cầu đánh giá phương án có sẵn theo tiêu chí, bộ rà soát được phép phân loại lại sang `B5/S8`). |

**Lưu ý học thuật quan trọng về cấu trúc khung:**
1. **Cấu trúc phân cấp (không phải 2 trục độc lập):** Mỗi `skill_id` ánh xạ về một bậc Bloom mặc định (`S1–S2 → B1`, `S3–S4 → B2`, `S5 → B3`, `S6–S7 → B4`, `S8 → B5`, `S9 → B6`). Do đó, thanh thống kê theo Bloom là **tổng hợp phân cấp** từ các nhóm kỹ năng tương ứng (không diễn giải như hai phép đo độc lập).
2. **Quy ước Literal/Inferential (\*):** Khác với bảng gốc của Ghanem [1] (nơi cả 9 kỹ năng đều có câu tường minh lẫn suy luận), cột mức xử lý trên là quy ước định hướng mặc định của đồ án để hỗ trợ thiết kế prompt.
3. **Giới hạn đánh giá bậc `B6 — Sáng tạo` bằng MCQ.** Câu hỏi trắc nghiệm 4 lựa chọn cung cấp bằng chứng gián tiếp về năng lực tổng hợp và thiết kế [3], [4], [6]. Quy tắc của bản hiện tại để câu còn mang nhãn `B6` ở trạng thái cần giảng viên duyệt. Nếu reviewer sửa và xác nhận một câu theo `B5/S8`, hệ thống giữ nhãn thực tế `B5/S8` và báo mục tiêu `B6/S9` ban đầu chưa đạt.
4. **Kế hoạch Blueprint và độ bao phủ mục tiêu.** Các bộ trọng số preset (`balanced` 15/25/20/20/12/8, `foundational` 35/40/25, `higher_order` 20/35/25/20, `custom` và `adaptive` 75% nhóm yếu / 25% nhóm còn lại) là tham số khởi tạo của đồ án. `assessment_meta.blueprint_slots` lưu danh sách mục tiêu gốc. Mỗi câu giữ `requested_slot`, nhãn yêu cầu (`requested_bloom_level`, `requested_skill_id`), nhãn thực tế (`bloom_level`, `skill_id`) và `source_ref` khi có.
   > `requested_total` tính trên cả kế hoạch gốc. `matched_target` chỉ tăng khi câu hiện tại có `tier = ai_verified`, `passed = true` và nhãn thực tế khớp mục tiêu. `unmet_count` gồm vị trí chưa có câu (`missing_question`), câu lệch nhãn (`label_mismatch`), câu chưa được AI xác nhận (`unverified`) và câu đã rà soát nhưng không đạt (`not_passed`). Ví dụ, hai mục tiêu có một câu đạt và một vị trí trống được báo **1/2**, với **1 mục tiêu chưa đạt**.

---

### 2.3. Rubric 6 tiêu chí mở rộng & Quy trình rà soát chất lượng 2 tầng

Đồ án đề xuất **Rubric 6 tiêu chí rà soát MCQ**, tham khảo các nguyên tắc chất lượng câu hỏi của Doughty et al. [5] và mở rộng thêm kiểm tra căn cứ học liệu (theo tinh thần *answerability* của Elkins et al. [4]), khớp bậc Bloom và khớp kỹ năng mục tiêu:

- **Tầng 1 — Kiểm tra cấu trúc tất định (`rule_checked`, chạy tức thì, 0 chi phí API):**
  Áp dụng các **heuristic thiết kế của hệ thống**: đúng 4 phương án khác nhau, `correct_answer` khớp nguyên văn 1 phương án, độ dài tối thiểu câu hỏi (≥ 12 ký tự) và giải thích (≥ 10 ký tự), phát hiện phương án nhiễu lười (*"Tất cả đều đúng"*, *"Không có đáp án nào đúng"*, *"Cả A và B..."* — Việt/Anh), phát hiện lệch độ dài lộ đáp án (`len(correct) > 2,4 × avg_distractor_len` và chênh `> 35` ký tự), và xác thực nhãn `bloom_level` / `skill_id`.

- **Tầng 2 — Rà soát ngữ nghĩa bằng LLM & Tự sửa có kiểm định lại (`ai_verified`, tùy chọn bật/tắt):**
  Đánh giá từng câu hỏi đối chiếu với **đoạn học liệu nguồn gắn với câu đó (`source_ref`)** trên 6 tiêu chí Boolean:
  1. `grounding` (*Bám sát học liệu*): Mọi dữ kiện và suy luận đều có căn cứ hoặc suy ra hợp lý từ nguồn (cho phép vận dụng/suy luận có căn cứ, cấm bịa đặt kiến thức ngoài nguồn).
  2. `single_correct` (*1 đáp án đúng*): Duy nhất 01 đáp án đúng (không bao giờ ghi đè lỗi cấu trúc ở Tầng 1).
  3. `distractor_quality` (*Nhiễu hợp lý*): 03 phương án nhiễu hợp lý, khác biệt, không dùng nhiễu lười, không lộ đáp án.
  4. `clarity` (*Rõ ràng*): Câu hỏi và phương án rõ nghĩa, tự đủ ngữ cảnh, đúng ngôn ngữ yêu cầu.
  5. `bloom_alignment` (*Khớp bậc Bloom*): Tác vụ nhận thức thực tế khớp nhãn `bloom_level`.
  6. `skill_alignment` (*Khớp kỹ năng*): Đúng nhóm kỹ năng `S1–S9` được gán.

- **Điều kiện đạt nghiêm ngặt (Strict Core Pass Rule):**
  - Điểm `score` được giới hạn tối đa theo tỷ lệ số tiêu chí đạt (`min(ai_score, round(passed_checks / 6 × 100))`), tránh việc LLM chấm điểm cao che khuất tiêu chí không đạt.
  - Một câu hỏi chỉ đạt (`passed = true`) khi đồng thời thỏa **cả 4 tiêu chí cốt lõi** và ngưỡng điểm:
    ```text
    grounding = true
    AND single_correct = true
    AND bloom_alignment = true
    AND skill_alignment = true
    AND score >= 75
    ```
  - Nếu sai `bloom_alignment` hoặc `skill_alignment`, câu hỏi **bắt buộc bị đánh không đạt** dù điểm đạt 5/6 (~83%).
  - Trường hợp **đạt đủ 4 tiêu chí cốt lõi (`passed = true`) nhưng còn 1 tiêu chí phụ (`distractor_quality` hoặc `clarity`) chưa đạt** (vd. 5/6 = 83%): giao diện hiển thị riêng huy hiệu **`✓ Đạt cốt lõi {score}% · còn cảnh báo`** (màu xanh-lơ kèm tooltip chi tiết) thay vì màu xanh đạt trọn 6/6, giúp người dùng không hiểu nhầm tất cả 6 tiêu chí đều hoàn hảo.

- **Quy trình Tự sửa có rà soát ngữ nghĩa lại (Bounded 1-Pass Semantic Re-Verification):**
  ```mermaid
  flowchart TD
      A["Sinh câu hỏi theo Blueprint + source_ref"] --> B["Tầng 1: Kiểm tra cấu trúc tất định"]
      B --> S{"Nguồn bắt buộc có tồn tại?"}
      S -->|"Rỗng / không truy xuất được"| H1["Thiếu nguồn (insufficient_source_context, passed=false)"]
      S -->|"Có nguồn"| C{"Tầng 2: Rà soát ngữ nghĩa AI (6 tiêu chí)"}
      C -->|"Lỗi dịch vụ API (hết retry)"| H2["Rà soát AI tạm gián đoạn (ai_unavailable)"]
      C -->|"Đạt (4 tiêu chí cốt lõi + score ≥ 75)"| D["AI rà soát đạt / Đạt cốt lõi (nếu còn cảnh báo phụ)"]
      C -->|"Nguồn rút gọn & thiếu căn cứ"| H1
      C -->|"Không đạt & có revised_question hợp Tầng 1"| E["Áp dụng bản sửa (tối đa 1 vòng)"]
      E --> F{"Rà soát ngữ nghĩa lại bản đã sửa (không sửa vòng 2)"}
      F -->|"Đạt"| G["AI rà soát đạt · Đã tự sửa"]
      F -->|"Vẫn không đạt / lỗi dịch vụ"| H3["Chưa đủ điều kiện sử dụng — lưu trạng thái & lý do (passed=false)"]
      C -->|"Không đạt & không có bản sửa hợp lệ"| H3
  ```

- **Phân biệt nguồn rỗng với nguồn bị rút gọn.** Trước khi gửi một lô đi rà soát, hệ thống kiểm tra nguồn của từng câu. Nếu đoạn bắt buộc rỗng sau khi bỏ khoảng trắng hoặc thiếu tham chiếu trong bản đồ nguồn, câu nhận `insufficient_source_context = true` và `passed = false`. Các câu có đủ nguồn trong cùng lô tiếp tục được rà soát. Nguồn vượt giới hạn 36.000 ký tự có thể được rút gọn. Kết quả khi đó phụ thuộc vào việc phần còn lại có đủ căn cứ và câu đạt các tiêu chí chất lượng hay không.

- **Chính sách sử dụng câu hỏi trong đề và thống kê kỹ năng (`assessment_framework::is_stats_eligible`):**
  > **Điều kiện sử dụng trong thống kê:** Kết quả theo kỹ năng và chẩn đoán nhóm cần ôn cho Adaptive Quiz chỉ sử dụng các câu có đáp án và nhãn hợp lệ trên phiên bản nội dung hiện tại. **Chế độ `stats_provisional` chỉ được kích hoạt khi người dùng chủ động không bật rà soát AI (`rule_checked` / đề cũ không có nhãn kiểm định), không bao giờ được suy ra chỉ từ việc bộ đề không có câu AI đạt.** Khi đã bật rà soát nhưng dịch vụ lỗi cho một phần hoặc toàn bộ bộ đề, các câu tương ứng giữ `tier = 'ai_unavailable'` và bị loại khỏi thống kê kỹ năng. Các câu không đạt, thiếu nguồn hoặc sửa tay chưa rà soát lại luôn bị ưu tiên loại trừ (không thể lọt trở lại qua cơ chế tạm thời).

  | Trạng thái câu hỏi | Tự luyện / làm bài | Đưa vào thống kê kỹ năng & chọn nhóm yếu Adaptive? |
  |---|---|---|
  | `ai_verified` & `passed = true` | Có | **Có** (căn cứ chính thức của phiên bản hiện tại) |
  | `passed = false` (AI báo lỗi / thiếu nguồn) | Giữ để duyệt/sửa | **Không** (tách khỏi thống kê, đếm vào `excluded_questions`) |
  | `edited_unverified` (đã sửa tay chưa rà soát lại) | Có | **Không** (nhãn cũ chỉ để truy vết, tách khỏi thống kê) |
  | `ai_unavailable` (bật rà soát AI nhưng lỗi API — dù một phần hay toàn bộ đề) | Có | **Không** (giữ `ai_unavailable`, không tự chuyển sang `stats_provisional`) |
  | `rule_checked` trộn trong đề đã có câu `ai_verified` đạt | Có | **Không** (tránh trộn câu chưa rà soát với câu đã rà soát) |
  | Toàn bộ đề chủ động không bật rà soát AI (`rule_checked` / đề cũ) | Có | **Tạm thời** (gắn `stats_provisional = true`, hiển thị rõ *"chỉ mang tính tham khảo tạm thời cho tự luyện"*) |

- **Phiên bản câu hỏi và trạng thái rà soát.**
  - `practice_questions.php` tạo khóa SHA-256 từ nội dung đã chuẩn hóa, danh sách phương án theo thứ tự, vị trí đáp án đúng và nhãn Bloom/kỹ năng. Khóa còn phân biệt các lần xuất hiện của câu trùng trong cùng đề. Đổi nội dung, phương án, đáp án đúng hoặc nhãn sẽ tách câu khỏi lượt trả lời của phiên bản trước, kể cả khi phiên bản mới được rà soát đạt. Câu cũ chưa phân loại giữ cách tạo khóa ban đầu. Lượt trả lời đã lưu bằng khóa cũ của câu từng gắn nhãn có thể cần làm lại, vì khóa đó thiếu thông tin để xác định nhãn tại thời điểm người học trả lời.
  - Chỉnh nội dung, lời giải hoặc nhãn ở đường cập nhật đề cá nhân sẽ đánh dấu câu `edited_unverified` và tính lại Blueprint. Trình chỉnh sửa bài giảng trước khi công bố áp dụng cùng nguyên tắc cho các trường nội dung có thể sửa. Thay đổi chỉ ở lời giải làm mới trạng thái rà soát, còn khóa đáp án giữ nguyên nếu câu hỏi, phương án, đáp án đúng và nhãn giữ nguyên.
  - Refine PDF đọc lựa chọn ban đầu từ `assessment_meta.quality_check_enabled`, kể cả khi `quality_gate` đã chuyển sang `edited_unverified`. Nếu bật AI, nội dung mới được rà soát lại và kết quả chỉ phản ánh lần chạy mới. Nếu tắt AI, nội dung mới đi qua kiểm tra cấu trúc. Với bài giảng, Refine gắn câu mới theo khoảng trang gốc và giữ mục tiêu ở những phần chưa có câu thay thế. Bản cũ thiếu cờ cấu hình dùng trạng thái rà soát đã lưu để suy ra lựa chọn trước đó.

---

### 2.4. Công thức tổng hợp kết quả học viên & Tỷ lệ trả lời đúng hiện tại của lớp

1. **Tỷ lệ đúng quan sát được trên tập câu đủ điều kiện (`assessment_framework::compute_profile`):**
   $$\text{Tỷ lệ đúng}(X) = \frac{\text{Số câu trả lời đúng, đủ điều kiện, thuộc nhóm } X}{\text{Số câu đã trả lời, đủ điều kiện, thuộc nhóm } X} \times 100\%$$
   Cả tử số và mẫu số đều chỉ lấy trên **cùng tập câu đủ điều kiện thống kê** (câu không đạt / `ai_unavailable` / `edited_unverified` bị tách khỏi cả tử số lẫn mẫu số và báo riêng dạng `đúng/đủ điều kiện · K chưa tính`, tham khảo cách tổng hợp theo bậc Bloom của Saputro et al. [6] và mở rộng sang nhóm kỹ năng `S1–S9`).
   - **Diễn giải trung thực:** Giá trị này là **ước lượng tỷ lệ đúng phục vụ gợi ý ôn tập**, chưa phải kết luận chắc chắn về mức làm chủ tuyệt đối.
   - **Ngưỡng cỡ mẫu & tham số ban đầu:**
     - Hiển thị phân số **`đúng / số câu đã làm và đủ điều kiện`** bên cạnh phần trăm. Ví dụ, làm 10 câu, loại 3 câu và đúng 5 trong 7 câu đủ điều kiện thì hiển thị **5/7 (71,4%) · 3 câu chưa tính**.
     - Kỹ năng chưa trả lời câu nào (`n = 0`) **không** bị xếp vào nhóm yếu; câu hỏi cũ chưa có nhãn được tách riêng vào `untagged_questions` (*Chưa phân loại*).
     - Khi số câu trả lời của một nhóm ít (`n < 2`), gắn cờ `insufficient_evidence` (*ít dữ liệu*) và **không** xếp vào nhóm *Làm tốt* (`strong_skills` yêu cầu đồng thời `n ≥ 2` và `≥ 80%`). Nếu gợi ý ôn tập dựa trên 1 câu vừa sai (`0/1`), giao diện ghi rõ ***"Gợi ý ôn dựa trên câu vừa trả lời sai — còn ít dữ liệu"*** (không khẳng định đã chẩn đoán chắc chắn kỹ năng yếu).
     - Các ngưỡng `< 70%` (gợi ý ôn tập), `≥ 80%` (làm tốt khi `n ≥ 2`) và tỷ lệ sinh đề ôn `75% / 25%` là **tham số cấu hình thử nghiệm ban đầu của đồ án** (không tự tạo ra bảo đảm thống kê).

2. **Tỷ lệ trả lời đúng hiện tại theo từng câu hỏi chung của lớp học (`assessment_framework::compute_class_analytics`):**
   $$\text{Tỷ lệ đúng hiện tại} = \frac{B}{N}$$
   trong đó $B$ là số sinh viên hiện đang trả lời đúng và $N$ là số sinh viên duy nhất đã trả lời **cùng câu hỏi chung trên bài giảng khóa học**, tính theo **đáp án mới nhất đã lưu** (có thể bao gồm lần chọn lại sau khi xem phản hồi).
   - **Ý nghĩa diễn giải trung thực:** Vì dữ liệu hiện tại chưa tách lần trả lời đầu tiên khỏi lần làm lại sau khi xem giải thích, chỉ số này dùng để **theo dõi trạng thái luyện tập hiện tại của lớp** (hiển thị dạng `B/N (tỷ lệ%)`, kèm `· ít dữ liệu` khi $N < 3$) và **tạm bỏ phân loại độ khó Dễ / Trung bình / Khó** cho đến khi lưu tách lịch sử lượt làm đầu.
   - Tham chiếu công thức độ khó $p = B/N$ của Saputro et al. [6] chỉ áp dụng đầy đủ khi đo trên **lượt làm đầu độc lập của cùng một câu hỏi và cùng phiên bản**.

---

## 3. Chi tiết các chức năng nghiệp vụ đã xây dựng

### 3.1. Bộ chọn Khung đánh giá & Blueprint Planner đồng nhất trên cả 3 nguồn
- Xuất hiện đồng nhất trên tất cả form tạo Quiz/Bài giảng từ **PDF**, **Audio tải lên** và **Ghi âm trực tiếp** (cả Giảng viên và Sinh viên).
- Cho phép chọn Preset (`Cân bằng`, `Cơ bản B1–B3`, `Tư duy bậc cao B3–B6`, `Tùy chỉnh bậc Bloom & Kỹ năng`) và bật/tắt **`Bật kiểm định chất lượng AI (Rubric 6 tiêu chí)`**.
- Blueprint Planner tạo chỉ định từng câu `(bloom_level, skill_id, directive)`, yêu cầu sinh `option_explanations` (4 lý do riêng cho từng lựa chọn) và `cognitive_rationale`.

### 3.2. Cổng rà soát chất lượng AI 2 tầng, bám đoạn nguồn & hiển thị trạng thái trung thực
- **Đối chiếu học liệu theo từng câu.** Luồng tạo mới dùng `source_ref` và văn bản của các đoạn tương ứng để kiểm tra trước khi ghép lô rà soát (8 câu ở PDF, 6 câu ở Audio/Ghi âm). Refine PDF sử dụng văn bản trích xuất được gửi kèm nội dung. Với bài giảng, hệ thống đối chiếu khoảng trang của câu mới với các phần gốc trước khi gán lại `source_ref`.
- **Tự thử lại chống lỗi dịch vụ tạm thời:** Bộ rà soát phía Audio/Ghi âm có vòng retry 3 lần (backoff) khi gặp `503 high demand` / `429` / JSON lỗi; phía PDF dùng timeout 45s + retry qua `safe_litellm_call`.
- **Hiển thị minh bạch mọi trạng thái (không phóng đại bảo đảm của AI):**
  - `✓ AI rà soát (Rubric 6 tiêu chí): X/Y đạt · TB Z%` (màu xanh khi `X = Y`, màu vàng cảnh báo khi có câu không đạt hoặc có câu bị sửa thủ công).
  - Từng câu hiển thị: `✓ AI rà soát {score}%` (đạt cả 6/6), `✓ Đạt cốt lõi {score}% · còn cảnh báo` (đạt 4 tiêu chí cốt lõi nhưng còn cảnh báo nhiễu/rõ ràng), `⚠ Cần duyệt {score}%`, `⚠ Thiếu nguồn {score}%`, `· Đã tự sửa`, hoặc `✎ Đã sửa thủ công` sau khi chỉnh sửa ở `edit.php`.
  - Khi bỏ tích: `Chỉ kiểm tra cấu trúc (chưa bật rà soát AI)`.
  - Khi Google API quá tải suốt các lần thử lại: `⚠ Rà soát AI tạm gián đoạn — đang dùng kiểm tra cấu trúc` (có tooltip lý do).
  - Thẻ tổng quan báo `unmet_count` khi Blueprint còn mục tiêu chưa đạt. `mismatched_target` cho biết riêng số câu có nhãn thực tế lệch mục tiêu.
- **Nhất quán trên mọi nhánh chạy:**
  - Khi Refine PDF, hệ thống giữ `quality_check_enabled` và tính lại trạng thái của nội dung mới. Với quiz, số mục tiêu được tính lại khi người dùng đổi số câu yêu cầu.
  - Fallback gọi trực tiếp Gemini REST cho Adaptive Quiz trong `pdf_client.php` (khi cổng `8002` tắt) áp dụng cùng Tầng 1 tất định + Tầng 2 rà soát 6 tiêu chí nghiêm ngặt (không gán điểm cứng).
  - Trên bản nháp Audio/Ghi âm khóa học (`coursequiz.js`), bộ chọn CodeLit và ô *"Yêu cầu thêm"* được mở khóa để tạo lại ngay mà không phải chạy Whisper lại từ đầu.

### 3.3. Tích hợp Moodle Question Bank Tagging & Phản hồi theo từng lựa chọn
- Khi lưu Quiz gốc vào khóa học (từ PDF, Audio hoặc Ghi âm), tự động gắn tag `bloom:<id>`, `bloom:<B#>`, `skill:<S#>`, `codelit-ai` vào Ngân hàng câu hỏi Moodle (`core_tag_tag`) và lưu `option_explanations` vào `question_answers.feedback`.

### 3.4. Bảng kết quả theo kỹ năng & Đề ôn cá nhân hóa 1-click (Adaptive Quiz)
- Hoạt động trên **Bài giảng khóa học** (`mod_page`), **Bài giảng tự học cá nhân** và **Quiz cá nhân đã lưu** (cả `local_pdfquiz/view.php` và `local_microlearning/view.php`).
- Tự lưu đáp án vào bảng `mdl_local_pdfquiz_practice` và cập nhật tỷ lệ đúng trên số câu đủ điều kiện, kèm nhãn `ít dữ liệu` khi `n < 2`. Khi xóa quiz hoặc bài giảng cá nhân, tiến độ tương ứng được dọn cùng mục đã lưu.
- Nút **`🎯 Tạo đề ôn cá nhân hóa theo điểm yếu`** gọi `local/pdfquiz/adaptive_quiz.php` → tự xác định nhóm kỹ năng có tỷ lệ đúng thấp nhất, truyền học liệu nguồn + danh sách câu đã làm (tránh trùng lặp) → gọi `POST /api/v1/adaptive-quiz` (hoặc fallback trực tiếp Gemini REST) → sinh bộ câu hỏi luyện tập mục tiêu đã qua rà soát 6 tiêu chí và chấm điểm trực tiếp trên trang.

### 3.5. Dashboard thống kê lớp học cho Giảng viên (`lecture_progress.php`)
- Biểu đồ thanh tiến độ cấp lớp theo 06 bậc Bloom và 09 nhóm kỹ năng tính trên câu đủ điều kiện của nhóm sinh viên mà giảng viên được quyền xem. Bảng cá nhân phân trang riêng, nên chuyển trang giữ nguyên số liệu tổng hợp lớp.
- Cột *"Kỹ năng cần củng cố"* của từng sinh viên trong bảng tiến độ.
- Bảng **tỷ lệ trả lời đúng hiện tại từng câu hỏi chung** (`B/N`, kèm số sinh viên `N` và chú thích `ít dữ liệu` khi `N < 3`, ghi rõ tính theo đáp án mới nhất phục vụ theo dõi luyện tập).

### 3.6. Các cải tiến ổn định vận hành đi kèm
- **Giải phóng khóa PHP Session (`\core\session\manager::write_close()`):** Gọi trước các cURL AI kéo dài ở `prepare_quiz.php`, `process_pdf.php`, `refine_pdf.php`, `adaptive_quiz.php` giúp các tab Moodle khác của cùng phiên đăng nhập không bị đứng/lag.
- **Non-blocking threadpool & timeout 45s cho cổng `8002`:** Chạy `_process_pdf_sync` qua `run_in_threadpool` trong FastAPI và đặt `timeout=45s` + retry cho mỗi lần gọi `litellm.completion`.
- **Chống Chrome Password Manager tự điền mật khẩu vào ô Gemini API key:** Dùng `autocomplete="new-password"` (+ `readonly` mở khi tương tác ở form PDF) và bộ lọc server-side trong `pdf_client::resolve_api_key()`.
- **Nhất quán ngôn ngữ toàn bài PDF:** Truyền `user_message` xuyên suốt tất cả phân đoạn (tóm tắt, bài giảng, bài tập, câu hỏi, rà soát AI) để tránh lẫn tiếng Anh – tiếng Việt.
- **Số câu và thứ tự lựa chọn.** Quiz PDF và Adaptive chuẩn hóa câu hợp lệ theo lô nhỏ và báo lỗi khi chưa đủ số yêu cầu. Bộ sinh bài giảng Audio/Ghi âm kiểm tra số câu của từng phần theo kế hoạch, rồi phân bố lại vị trí đáp án đúng cùng giải thích tương ứng.

---

## 4. Chi tiết thay đổi Source Code Moodle (so với nhánh `main`)

> **Lưu ý:** Toàn bộ thay đổi chỉ nằm trong `public/local` (`local_pdfquiz` và `local_microlearning`). **Không** chỉnh sửa Moodle Core ngoài bộ vá Activity Chooser có sẵn trên `main`, **không** thay đổi `db/install.xml` hay `db/upgrade.php`. Các file chỉ phục vụ kiểm thử cục bộ trên máy phát triển không nằm trong tài liệu và không đưa vào commit.

### 4.1. Danh sách file THÊM MỚI (6 file mã nguồn nghiệp vụ + bản build AMD)

| Plugin | Đường dẫn file (tính từ `public/local/`) | Vai trò & Nội dung chính |
|---|---|---|
| `local_pdfquiz` | `pdfquiz/python_service/src/core/assessment_framework.py` | Lõi Python: 06 bậc Bloom, 09 nhóm kỹ năng `S1–S9`, 5 Preset, Blueprint Planner, lưu `requested_bloom_level`/`requested_skill_id`/`source_ref`, Tier-1 Rule Evaluator và `summarize_assessment_meta`. |
| `local_pdfquiz` | `pdfquiz/classes/local/assessment_framework.php` | Lõi PHP dùng chung cho 2 plugin: chuẩn hóa nhãn UTF-8, `evaluate_rule_quality`, `invalidate_quality_on_edit`, `refresh_summary_after_edit`, `is_stats_eligible`, `tag_question`, `compute_profile` (tính trên tập câu đủ điều kiện, có `eligible_answered`/`eligible_correct`, `excluded_questions`, `insufficient_evidence`, `untagged_questions`), `compute_class_analytics` (tỷ lệ trả lời đúng hiện tại `B/N` kèm cờ ít dữ liệu khi `N < 3`), và render huy hiệu/thẻ tổng quan. |
| `local_pdfquiz` | `pdfquiz/amd/src/assessment_ui.js` *(+ `amd/build/assessment_ui.min.js`, `.map`)* | Module AMD giao diện cho PDF: bộ chọn Preset/Tùy chỉnh & công tắc rà soát AI, render huy hiệu trạng thái trung thực (`AI rà soát`, `Đã sửa thủ công`, `Chỉ kiểm tra cấu trúc`, `Rà soát AI tạm gián đoạn`), và `computeProfile` realtime có cờ `insufficientEvidence`. |
| `local_pdfquiz` | `pdfquiz/adaptive_quiz.php` | Endpoint AJAX khép kín sinh đề ôn cá nhân hóa cho 5 nguồn (`course`, `pdf`, `pdfquiz`, `audio`, `audioquiz`). |
| `local_microlearning` | `microlearning/frontend/src/assessment_framework.js` | Bản ES Module của lõi khung đánh giá, Blueprint Planner, `source_ref`/`requested_*` và Tier-1 Rule Evaluator cho Audio & Ghi âm. |
| `local_microlearning` | `microlearning/frontend/src/assessment_ui.js` | Bộ tạo DOM thuần an toàn XSS cho Audio & Ghi âm: `createAssessmentSelector`, `renderQuestionBadgesNode`, `renderAssessmentSummaryNode`. |

### 4.2. Danh sách file CHỈNH SỬA trong `local_pdfquiz`

| Nhóm | Đường dẫn file | Chi tiết thay đổi cụ thể |
|---|---|---|
| **Python AI** | `pdfquiz/python_service/src/ai_router.py` | Gắn Blueprint vào prompt sinh câu, kiểm tra nguồn riêng cho từng câu rồi chia lô rà soát. Thử lại khi gặp lỗi dịch vụ hoặc timeout, và rà soát ngữ nghĩa thêm một lần sau auto-repair. Adaptive yêu cầu Gemini trả về đối tượng JSON. |
| **Python API** | `pdfquiz/python_service/server.py` | `/api/v1/process-pdf` và `/api/v1/adaptive-quiz` chuyển toàn bộ kết hoạch mục tiêu cho hàm tổng hợp. `/api/v1/refine-pdf` giữ `quality_check_enabled` và kế hoạch gốc khi số câu yêu cầu giữ nguyên. Với bài giảng, ghép kết quả theo khoảng trang gốc và giữ cả mục tiêu thiếu câu. |
| **PHP Client & AJAX** | `pdfquiz/classes/local/pdf_client.php` | - Chuyển tiếp tham số khung đánh giá & kiểm định AI trong `process_pdfs()`.<br>- Bổ sung `adaptive_quiz()` kèm fallback trực tiếp Gemini REST (`adaptive_quiz_direct_gemini` + `verify_adaptive_questions_direct_gemini`) dùng chung Tầng 1 & Tầng 2 nghiêm ngặt.<br>- Lọc chuỗi autofill mật khẩu trong `resolve_api_key()`. |
| **PHP Endpoints** | `pdfquiz/prepare_quiz.php`<br>`pdfquiz/process_pdf.php`<br>`pdfquiz/refine_pdf.php` | - Đọc/truyền tham số khung đánh giá & công tắc rà soát AI.<br>- Gọi `\core\session\manager::write_close()` trước cURL AI để tránh khóa session tab Moodle. |
| **Kiểm tra nội dung, Question Bank và chỉnh sửa** | `pdfquiz/classes/local/content_validator.php`<br>`pdfquiz/classes/local/quiz_creator.php`<br>`pdfquiz/edit.php`<br>`pdfquiz/classes/external/update_content.php`<br>`pdfquiz/amd/src/lecture_editor.js` | Kiểm tra nhãn, gắn tag Question Bank và lưu lời giải từng lựa chọn. Luồng cập nhật đề cá nhân và trình sửa bài giảng đánh dấu câu đã sửa là `edited_unverified` và cập nhật độ bao phủ Blueprint. |
| **Thẻ bài giảng và tiến độ** | `pdfquiz/classes/local/lecture_cards.php`<br>`pdfquiz/templates/lecture_cards.mustache`<br>`pdfquiz/classes/local/practice_questions.php`<br>`pdfquiz/classes/local/practice_progress.php`<br>`pdfquiz/classes/external/lecture_practice.php`<br>`pdfquiz/history.php` | Đọc nhãn và trạng thái từ HTML/JSON, gắn lượt trả lời với phiên bản câu hỏi và dùng chung bảng `mdl_local_pdfquiz_practice` cho bài giảng lẫn quiz cá nhân. Xóa mục lịch sử cùng tiến độ tương ứng. |
| **View & Dashboard** | `pdfquiz/view.php`<br>`pdfquiz/lecture_progress.php` | - `view.php`: Hiển thị thẻ tổng quan, huy hiệu, làm bài tương tác, bảng kết quả theo kỹ năng (lọc theo chính sách `is_stats_eligible`) và nút đề ôn cá nhân hóa.<br>- `lecture_progress.php`: Thống kê lớp học theo 06 bậc Bloom & 09 nhóm kỹ năng, cột *"Kỹ năng cần củng cố"* từng sinh viên, bảng **tỷ lệ trả lời đúng hiện tại (`B/N`)** theo đáp án mới nhất kèm chú thích `ít dữ liệu` khi `N < 3`. |
| **AMD Frontend & CSS** | `pdfquiz/amd/src/coursequiz.js`<br>`pdfquiz/amd/src/personalpdf.js`<br>`pdfquiz/amd/src/lecture_practice.js`<br>`pdfquiz/amd/src/lecture_legacy.js`<br>`pdfquiz/build-amd.mjs`<br>`pdfquiz/styles.css`<br>*(+ bản build `amd/build/{coursequiz,personalpdf,lecture_legacy,lecture_practice,assessment_ui}.min.js`)* | - Gắn bộ chọn CodeLit/Bloom, chống autofill mật khẩu vào API key ở `coursequiz.js` & `personalpdf.js`.<br>- `lecture_practice.js` & `lecture_legacy.js`: Bảng kết quả theo kỹ năng realtime (hiển thị `đúng/tổng`, `ít dữ liệu` khi `n < 2`, tách câu cũ chưa gắn nhãn, ghi chú giới hạn B6) + luồng gọi `adaptive_quiz.php` và chấm điểm ngay trên trang.<br>- Đăng ký `assessment_ui` trong `build-amd.mjs` và thêm CSS màu Bloom/Skill trong `styles.css`. |

### 4.3. Danh sách file CHỈNH SỬA trong `local_microlearning`

| Nhóm | Đường dẫn file | Chi tiết thay đổi cụ thể |
|---|---|---|
| **Prompt & AI Verifier** | `microlearning/frontend/src/prompt.js`<br>`microlearning/frontend/src/gemini.js`<br>`microlearning/frontend/src/lecture.js`<br>`microlearning/frontend/src/validator.js` | - Đưa Blueprint 09 nhóm kỹ năng tổ chức theo 06 bậc Bloom & quy tắc nhiễu vào prompt sinh quiz/bài giảng.<br>- `gemini.js`: Gắn `requested_*`, `source_ref` & Tier-1 Rule Check; bổ sung `verifyQuizQualityWithGemini` (bám đoạn nguồn `parts`/`source_ref`, phát hiện `source_truncated` / `insufficient_source_context`, chia lô 6 câu, retry 3 lần chống 503/429/JSON lỗi, điều kiện đạt 4 tiêu chí cốt lõi + cap điểm, rà soát ngữ nghĩa lại 1 vòng sau auto-repair, fallback tường minh `ai_unavailable`).<br>- `validator.js`: Kiểm tra tương thích ngược cho `bloom_level` & `skill_id`. |
| **Frontend UI & Bundles** | `microlearning/frontend/src/coursequiz.js`<br>`microlearning/frontend/src/app.js`<br>`microlearning/frontend/src/lecture_cards.js`<br>`microlearning/frontend/src/style.css`<br>`microlearning/dist/app.js`<br>`microlearning/dist/coursequiz.js`<br>`microlearning/dist/style.css` | - Gắn `createAssessmentSelector`, truyền `assessmentConfig` cho Audio tải lên & Ghi âm trực tiếp; render thẻ tổng quan & huy hiệu.<br>- Ở `coursequiz.js`: mở khóa bộ chọn CodeLit & ô *"Yêu cầu thêm"* ở màn hình bản nháp để tạo lại nhanh; dùng `autocomplete="new-password"`.<br>- `lecture_cards.js`: Xuất `data-bloom`, `data-skill` và huy hiệu trên thẻ bài giảng Audio/Ghi âm.<br>- Build sẵn `dist/app.js`, `dist/coursequiz.js`, `dist/style.css`. |
| **PHP Backend** | `microlearning/classes/local/content_validator.php`<br>`microlearning/classes/local/quiz_creator.php`<br>`microlearning/edit.php`<br>`microlearning/classes/external/update_content.php`<br>`microlearning/view.php`<br>`microlearning/history.php` | Kiểm tra nhãn, gắn tag Question Bank và lưu lời giải từng lựa chọn. Khi plugin PDF Quiz có mặt, dùng chung logic cập nhật Blueprint, trạng thái câu sau chỉnh sửa và lưu hoặc dọn tiến độ cá nhân. |

---

## 5. Hướng dẫn tích hợp vào nhánh `main` của Moodle hiện tại

Commit nền là `4247854`.

- Bản cập nhật dùng schema hiện tại. Câu cũ chưa gắn nhãn giữ khóa đáp án cũ và được hiển thị riêng trong phần câu chưa phân loại. Với câu đã gắn nhãn, khóa mới có thêm Bloom/kỹ năng nên các đáp án đã lưu trước cập nhật theo khóa cũ có thể cần làm lại.
- **Bundle JS đã build sẵn:** Có thể chạy ngay sau khi merge mà không bắt buộc cài thêm `node_modules`.

### Bước 1: Merge vào `main` hoặc đồng bộ vào `public/local`

**Cách A — Merge trực tiếp bằng Git (khi `public\local` đang là repo Git):**
```powershell
Set-Location "<duong-dan-moodle>\public\local"
git fetch origin
git checkout main
git pull origin main
git merge origin/feat/codelit-bloom-framework
```

**Cách B — Đồng bộ từ bản clone sang site Moodle đang chạy:**
```powershell
robocopy "<repo-local>\pdfquiz" "<duong-dan-moodle>\public\local\pdfquiz" /MIR /XD .git __pycache__ .pytest_cache node_modules
robocopy "<repo-local>\microlearning" "<duong-dan-moodle>\public\local\microlearning" /MIR /XD .git __pycache__ .pytest_cache node_modules
```
> Nếu cài Moodle mới từ đầu, vẫn áp dụng 3 file vá Activity Chooser theo [README.md](README.md) gốc của nhóm.

### Bước 2: (Chỉ khi chỉnh sửa thêm mã nguồn JS về sau) Build lại bundle

Nếu tích hợp nguyên bản từ nhánh thì **bỏ qua bước này**. Nếu cần sửa code JS:
```powershell
# 1. Build AMD cho local_pdfquiz
Set-Location "<duong-dan-moodle>\public\local\pdfquiz"
node build-amd.mjs

# 2. Build ES bundle cho local_microlearning
Set-Location "<duong-dan-moodle>\public\local"
npx esbuild microlearning/frontend/src/app.js microlearning/frontend/src/coursequiz.js --bundle --format=esm --minify --target=es2020 --outdir=microlearning/dist
npx esbuild microlearning/frontend/src/style.css --bundle --minify --outfile=microlearning/dist/style.css
```

### Bước 3: Khởi động lại dịch vụ Python PDF (cổng `8002`)

Không phát sinh thêm gói thư viện mới ngoài `pdfquiz/python_service/requirements.txt`. Tắt tiến trình cũ (nếu đang chạy) và khởi động lại để nạp `server.py` & `ai_router.py` mới:
```powershell
$env:LITELLM_LOCAL_MODEL_COST_MAP = 'True'
& "<duong-dan-venv>\Scripts\python.exe" -B "<duong-dan-moodle>\public\local\pdfquiz\python_service\server.py"
```
Kiểm tra `http://127.0.0.1:8002/health` trả về `"status": "ok"`.

### Bước 4: Kiểm tra cấu hình Moodle Admin & Xóa Cache

1. **Quản trị hệ thống → Plugins → Local plugins → PDF Quiz AI:** Kiểm tra Service URL (`http://127.0.0.1:8002`), Gemini API key dùng chung và model tương thích (mặc định `gemini/gemini-3.5-flash-lite`).
2. **Quản trị hệ thống → Tính năng nâng cao:** Đảm bảo bật **Kích hoạt thẻ (`usetags`)** để Question Bank lưu tag `bloom:*`, `skill:S#`, `codelit-ai`.
3. **HTTPS cho Audio & Ghi âm:** Truy cập qua `https://moodle.test` (Laragon Auto SSL đã tin cậy) để trình duyệt cấp quyền Web Cache API (Whisper) và Microphone.
4. Xóa cache Moodle và nhấn **`Ctrl + F5`** trên trình duyệt:
   ```powershell
   Set-Location "<duong-dan-moodle>"
   php .\admin\cli\purge_caches.php
   ```

---

## 6. Giới hạn hiện tại, Kế hoạch thực nghiệm & Hướng phát triển

### 6.1. Các giới hạn đã được nhận diện rõ
- **Phạm vi đầu vào:** Bản hiện tại xử lý học liệu đa nguồn (PDF, Audio, Ghi âm); chưa có luồng tiếp nhận mã nguồn do từng sinh viên nộp (kiểu CodeRunner/Assignment như [2], [7]).
- **Nguồn dữ liệu thống kê năng lực:** Bảng kết quả theo kỹ năng hiện lấy dữ liệu từ các câu luyện tập lưu trong `mdl_local_pdfquiz_practice` (bài giảng khóa học, bài giảng tự học và quiz cá nhân); chưa đồng bộ ngược lượt làm bài từ bảng `quiz_attempts` của Moodle Quiz chính thức, và bảng hiện tại lưu trạng thái đáp án mới nhất của từng câu (chưa tách riêng lần làm đầu tiên với lần chọn lại sau khi xem giải thích).
- **Bằng chứng đánh giá chất lượng & bậc B6:** Rà soát bằng LLM là công cụ sàng lọc tự động hỗ trợ giảng viên (không thay thế thẩm định của chuyên gia như [5]); câu hỏi MCQ bậc B6 cung cấp bằng chứng gián tiếp và chưa thay thế bài tập viết mã/thiết kế mở.

### 6.2. Kế hoạch thực nghiệm đề xuất cho báo cáo đồ án
Để có bằng chứng định lượng ngoài kiểm thử chức năng, giai đoạn thực nghiệm báo cáo dự kiến thực hiện:
1. **Thực nghiệm so sánh chất lượng câu hỏi (A / B / C):**
   - **Cấu hình A (Baseline):** Prompt sinh MCQ thông thường chưa gắn khung.
   - **Cấu hình B (Controlled Blueprint):** A + Blueprint 09 nhóm kỹ năng tổ chức theo 06 bậc Bloom.
   - **Cấu hình C (Full Pipeline):** B + Cổng rà soát 6 tiêu chí + Auto-repair có rà soát ngữ nghĩa lại.
   - **Điều kiện so sánh & kiểm soát thiên lệch:** Giữ nhất quán học liệu nguồn (bao gồm slide lập trình có code), mục tiêu đánh giá, model/phiên bản LLM và số câu yêu cầu giữa A/B/C. Xây dựng hướng dẫn gán nhãn kèm định nghĩa, ví dụ và phản ví dụ (đặc biệt cho `S6/S7` và `B5/B6`). Nhờ tối thiểu 02 người có chuyên môn **chấm mù độc lập** (không biết câu thuộc A/B/C và không thấy nhãn LLM trước khi tự gán); lưu đánh giá độc lập để tính độ đồng thuận (Cohen's κ / Fleiss' κ) trước khi thảo luận chốt nhãn cuối.
   - **Chỉ số báo cáo (phân tách theo kỹ năng, bậc Bloom và loại nguồn PDF/Audio/Record):**
     - Độ chính xác nội dung, mức độ bám nguồn, tỷ lệ khớp Bloom/kỹ năng mục tiêu, chất lượng nhiễu, độ bao phủ mục tiêu và tỷ lệ trùng lặp trong cùng bộ đề.
     - **Tỷ lệ lỗi trong tập AI chấp nhận** (trên tập mẫu chọn có hệ thống cho chuyên gia chấm):
       $$\text{Tỷ lệ lỗi trong tập AI chấp nhận} = \frac{\text{Số câu AI báo đạt nhưng chuyên gia xác định có lỗi}}{\text{Tổng số câu AI báo đạt được chuyên gia kiểm tra}}$$
     - Hiệu quả Auto-repair (giảm lỗi / có phát sinh lỗi mới không), số câu sinh–đạt–loại–mục tiêu chưa đáp ứng, và thời gian/chi phí trên mỗi câu được chấp nhận.
2. **Đánh giá hiệu quả ôn tập thích nghi (hướng mở rộng):** Nếu đánh giá tác động học tập của Adaptive Quiz, cần bài kiểm tra độc lập trước–sau (*pre-test / post-test*) có độ khó tương đương và nhóm đối chứng ôn tập không adaptive cùng thời lượng. Khi chưa triển khai thực nghiệm trên người học, kết luận báo cáo giới hạn ở tính khả thi, mức phù hợp mục tiêu và chất lượng câu hỏi.

### 6.3. Hướng phát triển tiếp theo
- Bổ sung luồng **nhận mã nguồn sinh viên nộp** (đề bài, ngôn ngữ lập trình, skeleton code, code bài nộp, phiên bản commit/submission) kết hợp kiểm chứng kỹ thuật bằng chạy thử test case cho câu hỏi về hành vi chương trình.
- Đồng bộ điểm và đáp án từ **Moodle Quiz chính thức (`mod_quiz`)** vào bảng tổng hợp kỹ năng, và bổ sung lưu lịch sử tách biệt **lần trả lời đầu tiên** với các lần làm lại.
- Tích hợp câu hỏi tự luận ngắn / bài tập viết hoặc sửa code (chấm bằng rubric / unit test) cho bậc **B3 (Vận dụng)** và **B6 (Sáng tạo)**.
