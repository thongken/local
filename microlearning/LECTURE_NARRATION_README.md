# Automated Lecture Narration Module (`local_microlearning`)

Technical documentation covering the workflow, architecture, key engineering techniques, and core algorithms implemented for the **Lecture Narration** subsystem of `local_microlearning` on **Moodle 5.3**.

---

## 1. Scope and Business Workflow

This subsystem enables instructors to convert course materials (`.pptx`, `.pdf`, `.docx`, `.txt`) into natural Vietnamese spoken lectures—using either preset voices or their own cloned voice—and publish them directly as standard Moodle course activities for students.

### Role-Based Access Control (RBAC)

| Role | Moodle Capability | Responsibilities |
| --- | --- | --- |
| **Site Administrator** | `moodle/site:config` | Configures AI providers centrally once under *Site administration → General → AI → AI providers* (supports Gemini, OpenAI, Anthropic, DeepSeek, local Ollama, Azure AI, AWS Bedrock) with rate limits and audit logging. No manual speech-token setup is required for internal/Docker deployments. |
| **Editing Teacher** | `local/microlearning:managenarration`, `moodle/course:manageactivities` | Never handles API keys or service tokens. Records a personal voice sample via browser microphone or uploads an existing recording; uploads teaching material in **Quick lecture** → reviews and edits the AI-generated script (**Human-in-the-Loop**) → confirms synthesis → publishes automatically or manually to a chosen course section. |
| **Student** | Enrolled in course (`is_enrolled`) | Opens **Audio lecture: `<Title>`** directly in the course section to stream audio via HTML5 `<audio>` and read the accompanying script. Consumes zero AI tokens during playback and cannot access private drafts or instructor voice samples. |

### End-to-End Pipeline

```text
[Course Material: .pptx / .pdf / .docx / .txt]
        │
        ▼
(1) Structured Extraction ────────► Speech Engine (POST /v1/documents/extract)
        │
        ▼
(2) Pedagogical Script Drafting ──► Moodle 5.3 Core AI (\core_ai\manager)
        │
        ▼
(3) Human-in-the-Loop Review ─────► Instructor edits & confirms on quick_lecture.php
        │
        ▼
(4) Asynchronous TTS Synthesis ───► Speech Engine (POST /v1/jobs -> VieNeu-TTS v3 Turbo)
        │                             ▲
        │                             └── Instructor voice profile (browser mic WAV / uploaded audio)
        ▼
(5) Storage & Course Publishing ──► Moodle mod_page (course_publisher.php + published_narration)
        │
        ▼
[Enrolled Students listen in-course — 0 AI tokens consumed]
```

---

## 2. System Architecture and Modules

The subsystem is split into two services communicating over an internal HTTP/JSON boundary:

1. **Moodle Plugin (PHP 8.3 — `local/microlearning/`):** handles authentication, RBAC, UI workflows, Moodle Core AI routing, job synchronization, Moodle File API storage, and `mod_page` course publishing.
2. **Speech Engine (Python 3.12 / FastAPI — `local/microlearning/engine/`):** performs safe document extraction, 44.1 kHz reference-audio preprocessing and clip selection, and 48 kHz ONNX neural speech synthesis (`VieNeu-TTS`).

| File | Responsibility |
| --- | --- |
| `quick_lecture.php`, `classes/form/quick_lecture_form.php` | Default two-stage workspace on one page: material/voice upload → inline script review & confirmation → non-blocking AJAX status polling (`?action=poll`). |
| `voices.php`, `classes/form/voice_form.php` | Instructor voice management: browser-based uncompressed WAV microphone recorder (with suggested Vietnamese reading script) and audio/ZIP file upload. |
| `import_content.php`, `narration.php` | Advanced workflow for manual script editing, browser audio transcription, synthesis management, and manual per-section publishing. |
| `classes/local/narration_ai.php` | Routes script drafting strictly through Moodle 5.3 Core AI (`\core_ai\manager`, `generate_text`), handles long-document chunking and TTS text sanitization. |
| `classes/local/course_publisher.php` | Lists course sections, copies WAV audio into `published_narration`, creates `mod_page` via `prepare_new_moduleinfo_data()` + `add_moduleinfo()`, and rebuilds course cache. |
| `classes/local/narration_service.php` | Job lifecycle (`enqueue`, `sync_job`, `sync_active_jobs`, `process`, `retry`, `delete`, `publish_job`), distributed locking (`core\lock`), and privacy/course cleanup. |
| `classes/local/speech_client.php`, `settings.php` | Environment/Docker auto-configuration (`resolve_config`), optional Bearer auth, and REST client for the Speech Engine. |
| `lib.php` | `local_microlearning_pluginfile()`: serves `published_narration` to enrolled users (checking `uservisible`) with HTTP Range support; restricts `narration` and `voice` to the owner. |
| `engine/server.py` | FastAPI service with optional internal no-token mode, timing-safe Bearer auth (`secrets.compare_digest`), serialized `/v1/jobs` worker pool, and cooperative job cancellation. |
| `engine/documents.py` | Safe `.docx` (OOXML stdlib parser with XXE/zip-bomb checks), `.pptx`, `.pdf`, and `.txt` extractors. |
| `engine/reference_audio.py` | 44.1 kHz preprocessing, sliding-window speech quality scoring, greedy multi-clip selection, and peak-guarded RMS normalization. |
| `engine/synthesis.py` | `VieNeu-TTS` (`v3turbo` 48 kHz / `v3nano` 24 kHz) inference, norm-preserving multi-clip speaker embedding averaging, LRU voice cache, and chunk-streamed WAV output. |

---

## 3. Key Engineering Techniques

- **Vendor-Agnostic Moodle 5.3 Core AI Integration:** Uses `\core\di::get(\core_ai\manager::class)->process_action(new \core_ai\aiactions\generate_text(...))` instead of hardcoding a single LLM vendor. Multi-provider failover, per-user/site rate limiting, and audit trails (`ai_action_register`) are handled natively by Moodle.
- **Cron-Independent Asynchronous Execution & Cooperative Cancellation:** `narration_service::enqueue()` immediately dispatches to `POST /v1/jobs` (`ThreadPoolExecutor(max_workers=1)`) while keeping a Moodle ad-hoc task as backup. The UI polls `?action=poll` via `fetch()` without page reloads so audio playback and editing are never interrupted. Deleting an active job triggers `DELETE /v1/jobs/{job_id}`, setting a per-job `threading.Event` (`cancel_event`) checked after every synthesized chunk to abort immediately and free CPU resources.
- **Uncompressed Client-Side PCM WAV Capture:** Captures raw `Float32Array` microphone frames via Web Audio API with speech-call DSP disabled (`echoCancellation`, `noiseSuppression`, `autoGainControl` off) and a zero-gain feedback guard (`GainNode(0)`), encoding 16-bit mono RIFF/WAVE directly in-browser via `DataView` at native sample rate (44.1 / 48 kHz).
- **Idempotency, Concurrency Control & File Security:** Uses 128-bit `requestkey` deduplication, Moodle Lock API (`core\lock\lock_config`), zip-bomb/XXE guards on OOXML/ZIP uploads, HTML escaping via `s()`, and Moodle `send_stored_file()` HTTP `206 Partial Content` streaming for cross-platform Web/iOS/Android playback.

---

## 4. Core Algorithms

Only the non-trivial algorithms requiring custom signal-processing, embedding-space, or LLM orchestration design are detailed below.

### 4.1. Sliding-Window Multi-Clip Speech Selection and Peak-Guarded Normalization
**Implementation:** `engine/reference_audio.py` (`_frame_stats`, `_window_score`, `select_reference_clips`, `_normalize_pcm`)

A fixed initial 6-second slice frequently captures room noise, silence, or mid-word cuts, degrading zero-shot voice fidelity. Additionally, downsampling to 16 kHz or applying spectral-subtraction denoising before VieNeu's built-in 44.1 kHz neural denoiser causes double-denoising distortion and strips upper vocal harmonics (8–22 kHz).

**Algorithm:**
1. **High-Bandwidth Single-Pass Prefiltering:** Decode up to $T_{\max} = 300\text{ s}$ into 16-bit mono PCM at $44.1\text{ kHz}$ with only a $50\text{ Hz}$ high-pass filter (`highpass=f=50`) to strip electrical hum while preserving natural vocal timbre for VieNeu's internal neural denoiser.
2. **Per-Second Frame Feature Extraction:** Partition the stream into 1-second frames $t = 0, \dots, T-1$ and compute:
   - DC-removed RMS energy:
     $$\text{RMS}_t = \sqrt{\frac{1}{N}\sum_{i=1}^{N}(x_i - \bar{x})^2}$$
   - Voice activity flag: $a_t = \mathbb{I}[\text{RMS}_t \ge 32]$
   - Clipping ratio: $c_t = \frac{1}{N}\sum_{i=1}^{N}\mathbb{I}[|x_i| \ge 32000]$
3. **Lexicographic Sliding-Window Scoring ($L = 8\text{ s}$):** For every candidate window $W_k = [k, k+L-1]$ containing at least 3 active seconds, compute a 3-tuple score:
   $$\text{Score}(W_k) = \left(\frac{\sum_{t \in W_k} a_t}{L},\; a_k + a_{k+L-1},\; \frac{\min(\overline{\text{RMS}}, 6000)}{6000} + 0.5\left(1 - \frac{\sigma_{\text{RMS}}}{\overline{\text{RMS}} + 1}\right) - 5000\sum_{t \in W_k} c_t\right)$$
   This prioritizes high speech density, clean start/end boundaries, steady loudness, and zero clipping.
4. **Greedy Non-Overlapping Multi-Clip Selection:** Sort windows in descending score order. Select the top window first (placed at offset 0 to serve as the primary acoustic prompt), then greedily select up to 2 additional windows satisfying activity $\ge 75\%$ and minimum separation $|k_i - k_j| \ge L + 2\text{ s}$ (yielding up to **3 clips × 8 s = 24 s**).
5. **Pre-Normalization Quiet Gate & Peak-Guarded Gain:** Reject recordings with raw $\sigma < 32$ *before* normalization so background hiss is never amplified. Normalize valid clips toward $\text{RMS}_{\text{target}} = 3200$ using bounded gain:
   $$g = \min\left(\frac{3200}{\text{RMS}},\; \frac{29500}{\max_i |x_i|},\; 6.0\right)$$

### 4.2. Norm-Preserving Multi-Clip Speaker Embedding Averaging with LRU Caching
**Implementation:** `engine/synthesis.py` (`_split_wav_clips`, `_get_or_encode_reference`, `synthesize`)

In `VieNeu-TTS v3 Turbo` (ONNX), zero-shot cloning relies on two complementary representations:
- `speaker_emb` $\in \mathbb{R}^{192}$: global speaker identity from `OnnxSpeakerEncoder`.
- `ref_codes` $\in \mathbb{Z}^{T \times n_{\text{vq}}}$: fine-grained 48 kHz acoustic/prosodic prompt from the MOSS codec encoder (capped at 8 s per clip).

Empirically, `v3turbo`'s preset speaker embeddings carry a natural L2 norm of $\approx 12\text{--}15$ rather than unit norm $1.0$. Naively averaging and L2-normalizing to unit length collapses the speaker anchor magnitude by an order of magnitude and weakens vocal similarity.

**Algorithm:**
1. **Reference Cache Lookup:** Compute key $k = (\text{mode},\; \text{SHA-256}(\text{wav}))$. On hit in the bounded LRU `OrderedDict` (capacity 16), return the cached `{speaker_emb, style, codes}` profile in $O(1)$.
2. **Multi-Clip Encoding:** Split references longer than 12 s into $K \in \{1, 2, 3\}$ non-overlapping 8-second segments and run `encode_reference(clip_i, denoise=True)` on each, obtaining $(\mathbf{e}_i, \mathbf{C}_i)$.
3. **Norm-Preserving Centroid Aggregation:** Retain $\mathbf{C}_0$ from the highest-scoring primary clip for clean prosody anchoring, and aggregate speaker embeddings while preserving the encoder's natural mean norm $\bar{r}$:
   $$\bar{r} = \frac{1}{K}\sum_{i=1}^{K}\|\mathbf{e}_i\|_2, \qquad \bar{\mathbf{e}} = \frac{1}{K}\sum_{i=1}^{K}\mathbf{e}_i, \qquad \mathbf{e}_{\text{final}} = \bar{\mathbf{e}} \cdot \frac{\bar{r}}{\|\bar{\mathbf{e}}\|_2}$$
4. **Bounded-Memory Streaming Synthesis:** Invoke `infer_stream(text=..., voice=profile, temperature=0.78)` and stream each float32 chunk directly to a 16-bit PCM WAV file on disk (`SoundFile`), enforcing `MAX_WAV = 256 MB` and checking `cancel_event` between chunks.

### 4.3. Boundary-Preserving Document Chunking with Positional Continuity
**Implementation:** `classes/local/narration_ai.php` (`generate_lecture_script`, `build_lecture_instructions`)

Long slide decks and Word documents exceed single-turn LLM output limits, causing truncation (`MAX_TOKENS`) or repetitive greetings if naively split into independent prompts.

**Algorithm:**
1. **Semantic Grouping:** Pack extracted slide/heading blocks sequentially into chunks up to `CHUNK_SOURCE_CHARS = 9000` characters without splitting inside an individual slide or heading block.
2. **Positional State Conditioning:** Assign each chunk $i \in \{0, \dots, M-1\}$ a structural role:
   - $M = 1 \Rightarrow \text{single}$: full lecture arc (greeting + topic overview → explanations with examples → closing recap).
   - $i = 0 \Rightarrow \text{first}$: opening greeting and transition forward; closing suppressed.
   - $0 < i < M-1 \Rightarrow \text{middle}$: seamless continuation; both opening greeting and closing recap suppressed.
   - $i = M-1 \Rightarrow \text{last}$: continuation into final topics followed by a concise summary recap.
3. **Prompt-Injection Isolation & TTS Sanitization:** Mark all extracted source text as untrusted quoted material and post-process outputs to strip Markdown/list syntax so neural TTS reads naturally without verbalizing formatting tokens.

---

## 5. Setup and Verification

### Moodle Setup
1. Upgrade plugin schema and purge caches:
   ```bash
   php admin/cli/upgrade.php --non-interactive
   php admin/cli/purge_caches.php
   ```
2. Enable at least one AI provider for **Generate text** under **Site administration → General → AI → AI providers** (`/ai/configure.php`).
3. Leave URL/Token empty under **Site administration → Plugins → Local plugins → Microlearning** for automatic internal/Docker discovery (`SPEECH_URL` / `http://speech:8010` / `http://127.0.0.1:8010`, no-token internal mode).

### Running the Speech Engine
```bash
cd local/microlearning/engine
pip install -r requirements.txt
MICROLEARNING_SPEECH_MODEL=v3turbo MICROLEARNING_SPEECH_TEMPERATURE=0.78 python -B server.py
```

### Automated Tests
- **PHP syntax check:**
  ```bash
  find local/microlearning -name "*.php" -exec php -l {} \;
  ```
- **Speech Engine unit test suite (14 tests covering DOCX/PPTX/PDF/TXT extraction, XXE defense, token/no-token auth, 44.1 kHz multi-clip preparation, norm-preserving embedding averaging + LRU cache, async `/v1/jobs`, and cooperative job cancellation):**
  ```bash
  cd local/microlearning/engine
  python -B -m unittest discover -s tests -v
  ```
- **Moodle CLI integration smoke test:**
  ```bash
  php public/local/microlearning/tests/cli/smoke_narration.php --run
  ```
