"""Decode, denoise, and select clean speech segments for zero-shot voice cloning."""

import io
from pathlib import Path
import subprocess
from threading import Event, Timer
import wave
from zipfile import BadZipFile, ZipFile

import imageio_ffmpeg
import numpy as np

from synthesis import MIN_REFERENCE_LEVEL, MIN_REFERENCE_SECONDS, validate_reference


INPUT_FORMATS = {"wav": "wav", "mp3": "mp3", "m4a": "mov", "ogg": "ogg", "aac": "aac", "flac": "flac"}
UPLOAD_FORMATS = set(INPUT_FORMATS) | {"zip"}
MAX_ZIP_ENTRIES = 200
MAX_ZIP_BYTES = 500 * 1024**2
SAMPLE_RATE = 44_100
SECOND_BYTES = SAMPLE_RATE * 2
CLIP_SECONDS = 8
MANUAL_CLIP_SECONDS = 12
MAX_MULTI_CLIPS = 3
CLIP_GAP_SECONDS = 2
MAX_SCAN_SECONDS = 300
TARGET_RMS = 3_200.0
PEAK_CEILING = 29_500.0
DECODE_TIMEOUT = 120
# Only strip sub-bass electrical hum; leave denoising to VieNeu's built-in 44.1 kHz neural denoiser.
PREFILTER = "highpass=f=50"


def _frame_stats(chunk):
    samples = np.frombuffer(chunk, dtype="<i2").astype(np.float64)
    if samples.size == 0:
        return 0.0, False, 0.0
    centered = samples - np.mean(samples)
    rms = float(np.sqrt(np.mean(centered * centered)))
    audible = rms >= MIN_REFERENCE_LEVEL
    clipped = float(np.mean(np.abs(samples) >= 32_000))
    return rms, audible, clipped


def _window_score(stats, start_idx, length):
    window = stats[start_idx : start_idx + length]
    active = sum(1 for _, audible, _ in window if audible)
    if active < MIN_REFERENCE_SECONDS:
        return None
    rms_vals = [rms for rms, audible, _ in window if audible]
    mean_rms = float(np.mean(rms_vals)) if rms_vals else 0.0
    # Prefer clear speech with consistent loudness, full window activity, and minimal clipping.
    clip_penalty = sum(clipped for _, _, clipped in window) * 5_000.0
    rms_consistency = float(np.std(rms_vals)) if len(rms_vals) > 1 else 0.0
    starts_clean = 1.0 if window[0][1] else 0.0
    ends_clean = 1.0 if window[-1][1] else 0.0
    energy_term = min(mean_rms, 6_000.0) / 6_000.0
    consistency_term = max(0.0, 1.0 - rms_consistency / (mean_rms + 1.0))
    return (
        active / length,
        starts_clean + ends_clean,
        energy_term + 0.5 * consistency_term - clip_penalty,
    )


def select_reference_clips(stream):
    """Scan up to MAX_SCAN_SECONDS and select 1-3 cleanest non-overlapping speech clips.

    The highest-scoring clip is always placed first so it serves as the primary
    prosody/style reference and sounds clean when previewed in Moodle.
    """
    frames = []
    stats = []
    while len(frames) < MAX_SCAN_SECONDS:
        chunk = stream.read(SECOND_BYTES)
        if not chunk:
            break
        if len(chunk) < SECOND_BYTES:
            if len(chunk) >= SECOND_BYTES // 2 and not frames:
                frames.append(chunk)
                stats.append(_frame_stats(chunk))
            break
        frames.append(chunk)
        stats.append(_frame_stats(chunk))

    total = len(frames)
    if total < MIN_REFERENCE_SECONDS:
        return b"".join(frames), False

    clip_len = min(CLIP_SECONDS, total)
    candidates = []
    for idx in range(0, total - clip_len + 1):
        score = _window_score(stats, idx, clip_len)
        if score is not None:
            candidates.append((score, idx))

    if not candidates:
        return b"".join(frames[:clip_len]), False

    candidates.sort(key=lambda item: item[0], reverse=True)
    selected_starts = []
    for score, idx in candidates:
        # Only add extra clips when they have strong speech activity (at least 75% active).
        if selected_starts and score[0] < 0.75:
            continue
        if all(abs(idx - existing) >= clip_len + CLIP_GAP_SECONDS for existing in selected_starts):
            selected_starts.append(idx)
            if len(selected_starts) >= MAX_MULTI_CLIPS:
                break

    if not selected_starts:
        return b"".join(frames[:clip_len]), False

    segments = [b"".join(frames[s : s + clip_len]) for s in selected_starts]
    return b"".join(segments), True


def _normalize_pcm(pcm):
    samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32)
    if samples.size == 0:
        return pcm
    samples = samples - float(np.mean(samples))
    rms = float(np.sqrt(np.mean(samples * samples)))
    if rms < MIN_REFERENCE_LEVEL:
        return pcm
    gain = TARGET_RMS / rms
    peak = float(np.max(np.abs(samples)))
    if peak > 0:
        gain = min(gain, PEAK_CEILING / peak)
    # Avoid excessive amplification on very quiet signals.
    gain = min(gain, 6.0)
    normalized = np.clip(samples * gain, -32_768.0, 32_767.0).astype("<i2")
    return normalized.tobytes()


def _extract_zip_audio(archive_path):
    try:
        with ZipFile(archive_path) as archive:
            entries = archive.infolist()
            if len(entries) > MAX_ZIP_ENTRIES or sum(entry.file_size for entry in entries) > MAX_ZIP_BYTES:
                raise ValueError("voiceuploadlimit")
            if any(entry.flag_bits & 1 for entry in entries):
                raise ValueError("voiceformat")
            for entry in entries:
                if entry.is_dir() or "__MACOSX" in entry.filename.split("/"):
                    continue
                ext = Path(entry.filename).suffix.lower().lstrip(".")
                if ext not in INPUT_FORMATS or entry.file_size <= 0:
                    continue
                extracted = Path(archive_path).with_name(f"extracted.{ext}")
                written = 0
                with archive.open(entry, "r") as source, extracted.open("wb") as target:
                    while chunk := source.read(1024 * 1024):
                        written += len(chunk)
                        if written > MAX_ZIP_BYTES:
                            raise ValueError("voiceuploadlimit")
                        target.write(chunk)
                return extracted, ext
    except BadZipFile:
        raise ValueError("voiceformat") from None
    raise ValueError("voiceformat")


def prepare_reference(path, kind, start):
    if kind == "zip":
        path, kind = _extract_zip_audio(path)
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-hide_banner", "-loglevel", "error",
        "-protocol_whitelist", "file,pipe", "-threads", "1", "-filter_threads", "1", "-f", INPUT_FORMATS[kind],
    ]
    if start is not None:
        command.extend(["-ss", str(start)])
    command.extend(["-i", str(path)])
    if start is not None:
        command.extend(["-t", str(MANUAL_CLIP_SECONDS)])
    else:
        command.extend(["-t", str(MAX_SCAN_SECONDS)])
    command.extend([
        "-map", "0:a:0", "-vn", "-sn", "-dn",
        "-af", PREFILTER,
        "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "s16le", "pipe:1",
    ])
    with subprocess.Popen(
        command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ) as decoder:
        timed_out = Event()

        def stop_decoder():
            timed_out.set()
            decoder.kill()

        timer = Timer(DECODE_TIMEOUT, stop_decoder)
        timer.daemon = True
        timer.start()
        try:
            if start is None:
                pcm, found = select_reference_clips(decoder.stdout)
            else:
                pcm, found = decoder.stdout.read(), False
            status = decoder.wait()
            if timed_out.is_set():
                raise TimeoutError("voicepreparetimeout")
            if status and not found:
                raise ValueError("voiceformat")
        finally:
            timer.cancel()
            if decoder.poll() is None:
                decoder.kill()

    if len(pcm) < MIN_REFERENCE_SECONDS * SECOND_BYTES:
        raise ValueError("voicetooshort")

    # Reject quiet/silent clips before normalizing so room noise is never amplified into a valid sample.
    raw_samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32)
    if float(np.std(raw_samples)) < MIN_REFERENCE_LEVEL:
        raise ValueError("voicequiet")

    pcm = _normalize_pcm(pcm)
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        wav.writeframes(pcm)
    reference = output.getvalue()
    try:
        validate_reference(reference)
    except ValueError:
        raise ValueError("voicequiet") from None
    return reference
