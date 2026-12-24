"""Exercise document import and the private speech API without downloading model weights."""

import base64
import io
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import Mock, patch
import wave
from zipfile import ZipFile

import imageio_ffmpeg
import numpy as np
from fastapi.testclient import TestClient
from pptx import Presentation
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject


TEST_TOKEN = "synthetic-test-token-0000000000000"
with patch.dict(os.environ, {"MICROLEARNING_SPEECH_TOKEN": TEST_TOKEN}):
    from server import app, speech
from synthesis import MAX_SCRIPT


def make_wav(seconds, silent_seconds=0, amplitude=5000):
    rate = 16_000
    samples = (amplitude * np.sin(np.arange(seconds * rate) * 0.2)).astype("<i2")
    samples[:silent_seconds * rate] = 0
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes(samples.tobytes())
    return buffer.getvalue()


def make_docx(xml_body):
    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{xml_body}</w:body></w:document>"
    ).encode("utf-8")
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr("word/document.xml", document_xml)
    return buffer.getvalue()


class SpeechApiTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.headers = {"Authorization": f"Bearer {TEST_TOKEN}"}

    def extract(self, kind, raw):
        return self.client.post(
            "/v1/documents/extract",
            headers=self.headers,
            json={"kind": kind, "content": base64.b64encode(raw).decode()},
        )

    def test_service_requires_a_token(self):
        self.assertEqual(self.client.get("/v1/health").status_code, 401)
        self.assertEqual(self.client.get("/v1/health", headers=self.headers).json()["status"], "ok")

    def test_utf8_text_sections_and_invalid_bytes(self):
        result = self.extract("txt", "Giới thiệu\n---\nNội dung bài học".encode())
        self.assertEqual(result.status_code, 200)
        self.assertEqual([part["text"] for part in result.json()["slides"]], ["Giới thiệu", "Nội dung bài học"])
        self.assertEqual(self.extract("txt", b"\xff").json()["detail"], "documentformat")
        self.assertEqual(self.extract("txt", b" ").json()["detail"], "documentempty")

    def test_pptx_text_and_speaker_notes(self):
        pptx = Presentation()
        slide = pptx.slides.add_slide(pptx.slide_layouts[0])
        slide.shapes.title.text = "Lecture title"
        slide.notes_slide.notes_text_frame.text = "Speaker notes"
        buffer = io.BytesIO()
        pptx.save(buffer)
        result = self.extract("pptx", buffer.getvalue())
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["slides"][0], {
            "title": "Lecture title", "text": "Lecture title", "notes": "Speaker notes"
        })

    def test_pdf_with_text_and_scanned_page_fallback(self):
        pdf = PdfWriter()
        page = pdf.add_blank_page(595, 842)
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({NameObject("/F1"): DictionaryObject({
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            })}),
        })
        source = DecodedStreamObject()
        source.set_data(b"BT /F1 20 Tf 50 750 Td (Lecture extract) Tj ET")
        page.replace_contents(source)
        pdf.add_blank_page(595, 842)
        buffer = io.BytesIO()
        pdf.write(buffer)
        result = self.extract("pdf", buffer.getvalue())
        self.assertEqual(result.status_code, 200)
        self.assertEqual([part["text"] for part in result.json()["slides"]], ["Lecture extract", ""])

    def test_invalid_voice_and_overlength_script(self):
        for amplitude in (5000, 0):
            result = self.client.post("/v1/voices/validate", headers=self.headers,
                                      json={"reference": base64.b64encode(make_wav(4, amplitude=amplitude)).decode()})
            self.assertEqual(result.status_code, 200 if amplitude else 422)
        result = self.client.post("/v1/synthesize", headers=self.headers, json={"text": "x" * (MAX_SCRIPT + 1)})
        self.assertEqual(result.json()["detail"], "scriptlimit")

    def test_long_script_is_written_in_full_with_the_selected_voice(self):
        script = "Mo dau. " + "Noi dung bai giang. " * 1_000 + "Ket thuc."
        model = Mock(sample_rate=24_000)
        model.infer_stream.return_value = iter([np.full(240, 0.25), np.full(480, 0.5)])
        with patch.object(speech, "model", model):
            result = self.client.post("/v1/synthesize", headers=self.headers, json={"text": script, "voice": "Adam"})
        self.assertEqual(result.status_code, 200)
        model.infer_stream.assert_called_once_with(text=script, voice="Adam")
        with wave.open(io.BytesIO(result.content), "rb") as wav:
            self.assertEqual(wav.getnframes(), 720)
            samples = np.frombuffer(wav.readframes(720), dtype="<i2")
            self.assertEqual((int(samples[0]), int(samples[-1])), (8192, 16384))

    def test_prepare_voice_formats_from_a_long_recording(self):
        with TemporaryDirectory() as folder:
            source = Path(folder) / "recording.wav"
            source.write_bytes(make_wav(30, silent_seconds=12))
            for kind in ("wav", "mp3", "m4a", "ogg", "aac", "flac"):
                with self.subTest(kind=kind):
                    recording = source.with_suffix("." + kind)
                    if kind != "wav":
                        subprocess.run(
                            [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-loglevel", "error", "-i", source, recording],
                            check=True, capture_output=True,
                        )
                    result = self.client.put(
                        f"/v1/voices/prepare/{kind}", headers=self.headers, content=recording.read_bytes(),
                    )
                    self.assertEqual(result.status_code, 200, result.text[:200] if result.status_code != 200 else "")
                    self.assertEqual(result.headers["content-type"], "audio/wav")
                    with wave.open(io.BytesIO(result.content), "rb") as wav:
                        self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate()), (1, 2, 44_100))
                        self.assertGreaterEqual(wav.getnframes(), 8 * 44_100)
                        self.assertLessEqual(wav.getnframes(), 24 * 44_100)
                        self.assertGreater(np.std(np.frombuffer(wav.readframes(44_100), dtype="<i2")), 32)

    def test_prepare_voice_offset_and_upload_limit(self):
        recording = make_wav(25, silent_seconds=15)
        url = "/v1/voices/prepare/wav"
        for start, status, reason in [(15, 200, None), (0, 422, "voicequiet"), (24, 422, "voicetooshort")]:
            with self.subTest(start=start):
                result = self.client.put(url, params={"start": start}, headers=self.headers, content=recording)
                self.assertEqual(result.status_code, status)
                if reason:
                    self.assertEqual(result.json()["detail"], reason)
        self.assertEqual(self.client.put(url, content=recording).status_code, 401)
        self.assertEqual(self.client.put(url, headers=self.headers, content=b"invalid").json()["detail"], "voiceformat")
        with patch("server.MAX_VOICE_UPLOAD", 100):
            for content in (recording, iter([recording[:50], recording[50:101]])):
                result = self.client.put(url, headers=self.headers, content=content)
                self.assertEqual((result.status_code, result.json()["detail"]), (413, "voiceuploadlimit"))

    def test_docx_headings_tables_and_xxe_rejection(self):
        docx = make_docx(
            '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chương 1: Giới thiệu</w:t></w:r></w:p>'
            '<w:p><w:r><w:t>Nội dung mở đầu bài giảng.</w:t></w:r></w:p>'
            '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Khái niệm</w:t></w:r></w:p></w:tc>'
            '<w:tc><w:p><w:r><w:t>Ý nghĩa</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
            '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chương 2: Ứng dụng</w:t></w:r></w:p>'
            '<w:p><w:r><w:t>Ví dụ triển khai thực tế.</w:t></w:r></w:p>'
        )
        result = self.extract("docx", docx)
        self.assertEqual(result.status_code, 200)
        slides = result.json()["slides"]
        self.assertEqual(len(slides), 2)
        self.assertEqual(slides[0]["title"], "Chương 1: Giới thiệu")
        self.assertIn("Khái niệm | Ý nghĩa", slides[0]["text"])
        self.assertEqual(slides[1]["title"], "Chương 2: Ứng dụng")
        self.assertEqual(slides[1]["text"], "Ví dụ triển khai thực tế.")

        xxe = io.BytesIO()
        with ZipFile(xxe, "w") as archive:
            archive.writestr("word/document.xml", b'<!DOCTYPE foo [<!ENTITY xxe "boom">]><w:document/>')
        self.assertEqual(self.extract("docx", xxe.getvalue()).json()["detail"], "documentformat")

    def test_empty_token_allows_internal_requests(self):
        with patch("server.TOKEN", ""):
            self.assertEqual(self.client.get("/v1/health").status_code, 200)
            self.assertIn("Adam", self.client.get("/v1/voices").json()["voices"])

    def test_async_job_lifecycle(self):
        model = Mock(sample_rate=24_000)
        model.infer_stream.return_value = iter([np.full(240, 0.25), np.full(240, 0.5)])
        with patch.object(speech, "model", model):
            created = self.client.post("/v1/jobs", headers=self.headers, json={"text": "Xin chào sinh viên.", "voice": "Adam"})
            self.assertEqual(created.status_code, 200)
            job_id = created.json()["job_id"]
            status = "queued"
            for _ in range(50):
                poll = self.client.get(f"/v1/jobs/{job_id}", headers=self.headers)
                self.assertEqual(poll.status_code, 200)
                status = poll.json()["status"]
                if status in ("done", "failed"):
                    break
                time.sleep(0.05)
            self.assertEqual(status, "done")
            audio = self.client.get(f"/v1/jobs/{job_id}/audio", headers=self.headers)
            self.assertEqual(audio.status_code, 200)
            self.assertTrue(audio.content.startswith(b"RIFF"))
            deleted = self.client.delete(f"/v1/jobs/{job_id}", headers=self.headers)
            self.assertEqual(deleted.status_code, 200)
            self.assertEqual(self.client.get(f"/v1/jobs/{job_id}", headers=self.headers).status_code, 404)

    def test_prepare_voice_from_zip_archive(self):
        archive_buffer = io.BytesIO()
        with ZipFile(archive_buffer, "w") as archive:
            archive.writestr("sample/voice.wav", make_wav(10))
        result = self.client.put("/v1/voices/prepare/zip", headers=self.headers, content=archive_buffer.getvalue())
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.headers["content-type"], "audio/wav")

    def test_multi_clip_speaker_embedding_averaging_and_cache(self):
        # 40s recording should yield 3 non-overlapping 8s clips (24s total at 44.1 kHz, < 4 MB).
        prepared = self.client.put("/v1/voices/prepare/wav", headers=self.headers, content=make_wav(40))
        self.assertEqual(prepared.status_code, 200)
        with wave.open(io.BytesIO(prepared.content), "rb") as wav:
            self.assertEqual((wav.getframerate(), wav.getnframes()), (44_100, 24 * 44_100))

        class FakeV3Model:
            sample_rate = 48_000

            def __init__(self):
                self.encoded_count = 0
                self.calls = []

            def encode_reference(self, ref_audio, denoise=True):
                idx = self.encoded_count
                self.encoded_count += 1
                vec = np.zeros(4, dtype=np.float32)
                vec[idx % 4] = 14.0
                return vec, np.full((2, 2), idx + 1, dtype=np.float32)

            def infer_stream(self, **kwargs):
                self.calls.append(kwargs)
                yield np.full(480, 0.25, dtype=np.float32)

        fake = FakeV3Model()
        ref_b64 = base64.b64encode(prepared.content).decode()
        speech.voice_cache.clear()
        with patch.object(speech, "model", fake):
            r1 = self.client.post("/v1/synthesize", headers=self.headers,
                                  json={"text": "Bài giảng phần một.", "reference": ref_b64})
            r2 = self.client.post("/v1/synthesize", headers=self.headers,
                                  json={"text": "Bài giảng phần hai.", "reference": ref_b64})
        self.assertEqual((r1.status_code, r2.status_code), (200, 200))
        # First call encodes 3 clips; second call hits the embedding cache (0 extra encodes).
        self.assertEqual(fake.encoded_count, 3)
        profile = fake.calls[0]["voice"]
        self.assertAlmostEqual(float(np.linalg.norm(profile["speaker_emb"])), 14.0, places=4)
        self.assertEqual(float(profile["codes"][0, 0]), 1.0)
        self.assertIn("temperature", fake.calls[0])

    def test_delete_cancels_running_and_queued_jobs(self):
        from threading import Event

        started = Event()
        allow_next = Event()

        class SlowModel:
            sample_rate = 24_000

            def infer_stream(self, text, **kwargs):
                if "slow" in text:
                    started.set()
                    yield np.full(240, 0.25, dtype=np.float32)
                    allow_next.wait(timeout=3)
                    yield np.full(240, 0.25, dtype=np.float32)
                else:
                    yield np.full(240, 0.5, dtype=np.float32)

        with patch.object(speech, "model", SlowModel()):
            j1 = self.client.post("/v1/jobs", headers=self.headers, json={"text": "slow job one", "voice": "Adam"}).json()["job_id"]
            self.assertTrue(started.wait(timeout=3))
            j2 = self.client.post("/v1/jobs", headers=self.headers, json={"text": "slow job two", "voice": "Adam"}).json()["job_id"]
            j3 = self.client.post("/v1/jobs", headers=self.headers, json={"text": "fast job", "voice": "Adam"}).json()["job_id"]

            # Delete both the running job (j1) and the queued job (j2).
            self.assertEqual(self.client.delete(f"/v1/jobs/{j2}", headers=self.headers).json()["deleted"], True)
            self.assertEqual(self.client.delete(f"/v1/jobs/{j1}", headers=self.headers).json()["deleted"], True)
            allow_next.set()

            status = "queued"
            for _ in range(60):
                st = self.client.get(f"/v1/jobs/{j3}", headers=self.headers)
                if st.status_code == 200:
                    status = st.json()["status"]
                    if status in ("done", "failed"):
                        break
                time.sleep(0.05)
            self.assertEqual(status, "done")
            self.client.delete(f"/v1/jobs/{j3}", headers=self.headers)

    def test_segmented_job_synthesizes_individual_slides_and_combined_audio(self):
        class SegmentModel:
            sample_rate = 24_000

            def infer_stream(self, text, **kwargs):
                frames = 480 if "một" in text else 720
                yield np.full(frames, 0.3, dtype=np.float32)

        with patch.object(speech, "model", SegmentModel()):
            created = self.client.post(
                "/v1/jobs",
                headers=self.headers,
                json={"segments": ["Giảng slide một.", "", "Giảng slide ba."], "voice": "Adam"},
            )
            self.assertEqual(created.status_code, 200)
            self.assertEqual(created.json()["segment_count"], 3)
            job_id = created.json()["job_id"]
            data = {}
            for _ in range(50):
                poll = self.client.get(f"/v1/jobs/{job_id}", headers=self.headers)
                self.assertEqual(poll.status_code, 200)
                data = poll.json()
                if data["status"] in ("done", "failed"):
                    break
                time.sleep(0.05)
            self.assertEqual(data["status"], "done")
            self.assertEqual(data["progress"], {"done": 3, "total": 3})
            self.assertEqual(len(data["timings"]), 3)
            self.assertTrue(data["timings"][0]["has_audio"])
            self.assertFalse(data["timings"][1]["has_audio"])
            self.assertTrue(data["timings"][2]["has_audio"])

            seg0 = self.client.get(f"/v1/jobs/{job_id}/segments/0", headers=self.headers)
            seg1 = self.client.get(f"/v1/jobs/{job_id}/segments/1", headers=self.headers)
            seg2 = self.client.get(f"/v1/jobs/{job_id}/segments/2", headers=self.headers)
            full = self.client.get(f"/v1/jobs/{job_id}/audio", headers=self.headers)
            self.assertEqual((seg0.status_code, seg1.status_code, seg2.status_code, full.status_code), (200, 404, 200, 200))
            with wave.open(io.BytesIO(seg0.content), "rb") as w0, wave.open(io.BytesIO(seg2.content), "rb") as w2:
                self.assertEqual(w0.getnframes(), 480)
                self.assertEqual(w2.getnframes(), 720)
            self.client.delete(f"/v1/jobs/{job_id}", headers=self.headers)

    def test_extract_pdf_with_render_images(self):
        pdf = PdfWriter()
        page = pdf.add_blank_page(640, 360)
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({NameObject("/F1"): DictionaryObject({
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            })}),
        })
        source = DecodedStreamObject()
        source.set_data(b"BT /F1 24 Tf 40 200 Td (Slide 1 Title) Tj ET")
        page.replace_contents(source)
        buffer = io.BytesIO()
        pdf.write(buffer)
        result = self.client.post(
            "/v1/documents/extract",
            headers=self.headers,
            json={"kind": "pdf", "content": base64.b64encode(buffer.getvalue()).decode(), "render_images": True},
        )
        self.assertEqual(result.status_code, 200)
        slide = result.json()["slides"][0]
        self.assertEqual(slide["text"], "Slide 1 Title")
        self.assertIn("image", slide)
        self.assertIn("image_mime", slide)
        if slide["image"]:
            decoded = base64.b64decode(slide["image"])
            self.assertTrue(decoded.startswith(b"\x89PNG") or decoded.startswith(b"\xff\xd8\xff"))

    def test_long_txt_without_separators_auto_splits_into_cards(self):
        para1 = "Phần 1: Khái niệm cơ bản\n" + ("Đây là nội dung giải thích chi tiết về tiến trình. " * 20)
        para2 = "Phần 2: Cơ chế lập lịch\n" + ("Hệ điều hành điều phối CPU theo nhiều thuật toán khác nhau. " * 20)
        result = self.extract("txt", (para1 + "\n\n" + para2).encode("utf-8"))
        self.assertEqual(result.status_code, 200)
        slides = result.json()["slides"]
        self.assertGreaterEqual(len(slides), 2)
        self.assertEqual(slides[0]["title"], "Phần 1: Khái niệm cơ bản")
        self.assertEqual(slides[1]["title"], "Phần 2: Cơ chế lập lịch")
