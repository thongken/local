"""Load the local VieNeu model on demand and generate WAV with cached multi-clip voice cloning."""

from collections import OrderedDict
import hashlib
import io
import os
from pathlib import Path
from threading import Lock
import wave

import numpy as np


MAX_WAV = 256 * 1024**2
MAX_REFERENCE = 4 * 1024**2
MAX_SCRIPT = 80_000
PRESET_VOICES = ("", "Minh Quân", "Mai Anh", "Adam", "Ái Hân")
MIN_REFERENCE_SECONDS = 3
MAX_REFERENCE_SECONDS = 30
MIN_REFERENCE_LEVEL = 32
EMBED_CLIP_SECONDS = 8
MAX_EMBED_CLIPS = 3
MAX_VOICE_CACHE = 16
DEFAULT_TURBO_TEMPERATURE = 0.78


class JobCancelled(Exception):
    """Raised when an in-flight narration job is cancelled by the caller."""


def validate_reference(raw):
    if len(raw) > MAX_REFERENCE:
        raise ValueError("voiceformat")
    try:
        with wave.open(io.BytesIO(raw), "rb") as wav:
            channels = wav.getnchannels()
            rate = wav.getframerate()
            frames = wav.getnframes()
            if wav.getsampwidth() != 2 or channels not in (1, 2) or not 8_000 <= rate <= 48_000:
                raise ValueError("voiceformat")
            if not MIN_REFERENCE_SECONDS * rate <= frames <= MAX_REFERENCE_SECONDS * rate:
                raise ValueError("voiceformat")
            samples = wav.readframes(frames)
        if len(samples) != frames * channels * 2:
            raise ValueError("voiceformat")
        pcm = np.frombuffer(samples, dtype="<i2").astype(np.float32).reshape(-1, channels).mean(axis=1)
        if float(np.std(pcm)) < MIN_REFERENCE_LEVEL:
            raise ValueError("voiceformat")
    except (EOFError, wave.Error):
        raise ValueError("voiceformat") from None


def _split_wav_clips(raw):
    """Split a validated reference WAV into 1-3 clean segments for multi-clip speaker averaging."""
    with wave.open(io.BytesIO(raw), "rb") as wav:
        params = wav.getparams()
        rate = params.framerate
        frames = params.nframes
        pcm = wav.readframes(frames)
    frame_bytes = params.nchannels * params.sampwidth
    duration = frames / rate
    if duration <= EMBED_CLIP_SECONDS + 4:
        return [raw]

    clip_frames = EMBED_CLIP_SECONDS * rate
    clips = []
    offset = 0
    while offset < frames and len(clips) < MAX_EMBED_CLIPS:
        remaining = frames - offset
        if remaining < MIN_REFERENCE_SECONDS * rate:
            break
        take = min(clip_frames, remaining)
        chunk_bytes = pcm[offset * frame_bytes : (offset + take) * frame_bytes]
        buf = io.BytesIO()
        with wave.open(buf, "wb") as out:
            out.setparams((params.nchannels, params.sampwidth, rate, 0, "NONE", "not compressed"))
            out.writeframes(chunk_bytes)
        clips.append(buf.getvalue())
        offset += take
    return clips or [raw]


class SpeechModel:
    def __init__(self):
        self.model = None
        self.lock = Lock()
        self.voice_cache = OrderedDict()
        self.mode = os.environ.get("MICROLEARNING_SPEECH_MODEL", "v3turbo")
        if self.mode not in ("v3nano", "v3turbo"):
            raise RuntimeError("MICROLEARNING_SPEECH_MODEL must be v3nano or v3turbo")
        try:
            self.temperature = float(os.environ.get("MICROLEARNING_SPEECH_TEMPERATURE", str(DEFAULT_TURBO_TEMPERATURE)))
        except ValueError:
            self.temperature = DEFAULT_TURBO_TEMPERATURE

    def _supports_preencoded_voice(self):
        return callable(getattr(type(self.model), "encode_reference", None))

    def _get_or_encode_reference(self, reference, workdir):
        key = (self.mode, hashlib.sha256(reference).hexdigest())
        cached = self.voice_cache.get(key)
        if cached is not None:
            self.voice_cache.move_to_end(key)
            return cached

        clips = _split_wav_clips(reference)
        embeddings = []
        primary_codes = None
        for idx, clip_bytes in enumerate(clips):
            clip_path = Path(workdir) / f"ref_clip_{idx}.wav"
            clip_path.write_bytes(clip_bytes)
            try:
                spk, codes = self.model.encode_reference(str(clip_path), denoise=True)
            finally:
                try:
                    clip_path.unlink(missing_ok=True)
                except OSError:
                    pass
            emb = np.asarray(spk, dtype=np.float32)
            embeddings.append(emb)
            if idx == 0:
                primary_codes = codes

        if len(embeddings) == 1:
            avg_emb = embeddings[0]
        else:
            # Preserve the encoder's natural L2 norm (~12-15 in v3turbo) instead of shrinking to 1.0.
            mean_norm = float(np.mean([np.linalg.norm(emb) for emb in embeddings]))
            avg_emb = np.mean(np.stack(embeddings, axis=0), axis=0).astype(np.float32)
            avg_norm = float(np.linalg.norm(avg_emb))
            if avg_norm > 0.0 and mean_norm > 0.0:
                avg_emb = (avg_emb * (mean_norm / avg_norm)).astype(np.float32)

        profile = {
            "speaker_emb": avg_emb,
            "style": primary_codes,
            "codes": primary_codes,
        }
        self.voice_cache[key] = profile
        while len(self.voice_cache) > MAX_VOICE_CACHE:
            self.voice_cache.popitem(last=False)
        return profile

    def _ensure_model(self):
        if self.model is None:
            from vieneu import Vieneu

            options = {"backend": "onnx"} if self.mode == "v3turbo" else {}
            self.model = Vieneu(mode=self.mode, **options)

    def _base_infer_options(self, voice, reference, workdir):
        options = {}
        has_preencode = self._supports_preencoded_voice()
        if reference:
            if has_preencode:
                options["voice"] = self._get_or_encode_reference(reference, workdir)
            else:
                sample = Path(workdir) / "reference.wav"
                sample.write_bytes(reference)
                options["ref_audio"] = str(sample)
        elif voice:
            options["voice"] = "Thùy Dung" if voice == "Ái Hân" and self.mode == "v3turbo" else voice

        if self.mode == "v3turbo" and has_preencode:
            options["temperature"] = self.temperature
        return options

    def synthesize(self, text, voice, reference, destination, cancel_event=None):
        if cancel_event is not None and cancel_event.is_set():
            raise JobCancelled()
        if reference:
            validate_reference(reference)
        if not self.lock.acquire(timeout=10):
            raise TimeoutError("speechbusy")
        try:
            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()
            self._ensure_model()
            import soundfile as sf

            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()

            options = {"text": text}
            options.update(self._base_infer_options(voice, reference, Path(destination).parent))

            # Write each completed chunk to one WAV so long lectures do not accumulate in memory.
            with sf.SoundFile(destination, mode="w", samplerate=self.model.sample_rate,
                              channels=1, format="WAV", subtype="PCM_16") as wav:
                for chunk in self.model.infer_stream(**options):
                    if cancel_event is not None and cancel_event.is_set():
                        raise JobCancelled()
                    if (wav.tell() + len(chunk)) * 2 + 44 > MAX_WAV:
                        raise ValueError("narrationwavlimit")
                    wav.write(chunk)
                if not wav.tell():
                    raise RuntimeError("Empty narration")
        finally:
            self.lock.release()

    def synthesize_segments(self, segments, voice, reference, destination, segment_dir, cancel_event=None, on_progress=None):
        """Synthesize each slide script to its own WAV while also writing one combined narration WAV."""
        if cancel_event is not None and cancel_event.is_set():
            raise JobCancelled()
        if reference:
            validate_reference(reference)
        if not self.lock.acquire(timeout=10):
            raise TimeoutError("speechbusy")
        try:
            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()
            self._ensure_model()
            import soundfile as sf

            if cancel_event is not None and cancel_event.is_set():
                raise JobCancelled()

            workdir = Path(destination).parent
            seg_root = Path(segment_dir)
            seg_root.mkdir(parents=True, exist_ok=True)
            base_options = self._base_infer_options(voice, reference, workdir)
            sample_rate = int(self.model.sample_rate)
            gap_samples = np.zeros(int(round(sample_rate * 0.35)), dtype=np.float32)

            timings = []
            total = len(segments)
            spoken_count = 0

            with sf.SoundFile(destination, mode="w", samplerate=sample_rate,
                              channels=1, format="WAV", subtype="PCM_16") as combined:
                for index, raw_text in enumerate(segments):
                    if cancel_event is not None and cancel_event.is_set():
                        raise JobCancelled()
                    seg_text = raw_text.strip()
                    if not seg_text:
                        cursor = round(combined.tell() / sample_rate, 3)
                        timings.append({
                            "index": index,
                            "has_audio": False,
                            "start": cursor,
                            "end": cursor,
                            "duration": 0.0,
                            "filename": "",
                        })
                        if on_progress is not None:
                            on_progress(index + 1, total)
                        continue

                    if spoken_count > 0 and len(gap_samples):
                        if (combined.tell() + len(gap_samples)) * 2 + 44 > MAX_WAV:
                            raise ValueError("narrationwavlimit")
                        combined.write(gap_samples)

                    start_frame = combined.tell()
                    seg_name = f"slide_{index + 1}.wav"
                    seg_path = seg_root / seg_name
                    seg_options = dict(base_options)
                    seg_options["text"] = seg_text

                    with sf.SoundFile(seg_path, mode="w", samplerate=sample_rate,
                                      channels=1, format="WAV", subtype="PCM_16") as seg_wav:
                        for chunk in self.model.infer_stream(**seg_options):
                            if cancel_event is not None and cancel_event.is_set():
                                raise JobCancelled()
                            if (combined.tell() + len(chunk)) * 2 + 44 > MAX_WAV:
                                raise ValueError("narrationwavlimit")
                            seg_wav.write(chunk)
                            combined.write(chunk)
                        seg_frames = seg_wav.tell()

                    if seg_frames <= 0:
                        try:
                            seg_path.unlink(missing_ok=True)
                        except OSError:
                            pass
                        cursor = round(start_frame / sample_rate, 3)
                        timings.append({
                            "index": index,
                            "has_audio": False,
                            "start": cursor,
                            "end": cursor,
                            "duration": 0.0,
                            "filename": "",
                        })
                    else:
                        end_frame = combined.tell()
                        spoken_count += 1
                        timings.append({
                            "index": index,
                            "has_audio": True,
                            "start": round(start_frame / sample_rate, 3),
                            "end": round(end_frame / sample_rate, 3),
                            "duration": round(seg_frames / sample_rate, 3),
                            "filename": seg_name,
                        })

                    if on_progress is not None:
                        on_progress(index + 1, total)

                if not combined.tell():
                    raise RuntimeError("Empty narration")
            return timings
        finally:
            self.lock.release()
