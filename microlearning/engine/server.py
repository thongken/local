"""Private HTTP service used by Moodle for document import and lecture narration."""

import base64
import binascii
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import json
import logging
import os
from pathlib import Path
import secrets
import shutil
from tempfile import TemporaryDirectory, mkdtemp
from threading import Event, Lock
import time
import uuid

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from documents import MAX_PARTS, extract
from reference_audio import UPLOAD_FORMATS, prepare_reference
from synthesis import JobCancelled, MAX_REFERENCE, MAX_SCRIPT, PRESET_VOICES, SpeechModel, validate_reference


MAX_DOCUMENT = 10 * 1024**2
MAX_BODY = 4 * ((MAX_DOCUMENT + 2) // 3) + 100_000
MAX_VOICE_UPLOAD = 500 * 1024**2
JOB_TTL_SECONDS = 3600
MAX_TRACKED_JOBS = 64

logger = logging.getLogger(__name__)


def _resolve_token():
    token = (os.environ.get("MICROLEARNING_SPEECH_TOKEN") or os.environ.get("SPEECH_TOKEN") or "").strip()
    if token and (not token.isascii() or len(token) < 32):
        raise RuntimeError("MICROLEARNING_SPEECH_TOKEN/SPEECH_TOKEN must be empty or an ASCII secret of at least 32 characters")
    return token


TOKEN = _resolve_token()
if not TOKEN:
    logger.warning("Speech service running in internal mode without bearer token authentication.")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
speech = SpeechModel()

JOBS = {}
JOBS_LOCK = Lock()
JOB_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="speech-job")


def authenticate(request: Request):
    if not TOKEN:
        return
    expected = ("Bearer " + TOKEN).encode("ascii")
    received = request.headers.get("Authorization", "").encode("latin-1")
    if not secrets.compare_digest(expected, received):
        raise HTTPException(401, "speechauth")


async def read_payload(request: Request):
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BODY:
            raise HTTPException(413, "speechrequestlimit")
        body.extend(chunk)
    try:
        payload = json.loads(body)
    except (ValueError, RecursionError):
        raise HTTPException(422, "speechrequest") from None
    if not isinstance(payload, dict):
        raise HTTPException(422, "speechrequest")
    return payload


def decode_input(encoded, limit, error):
    if not isinstance(encoded, str) or not 0 < len(encoded) <= 4 * ((limit + 2) // 3):
        raise HTTPException(422, error)
    try:
        decoded = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, error) from None
    if not 0 < len(decoded) <= limit:
        raise HTTPException(422, error)
    return decoded


def _validate_synthesis_payload(payload, allow_segments=False):
    voice = payload.get("voice", "")
    if not isinstance(voice, str) or voice not in PRESET_VOICES:
        raise HTTPException(422, "voicenotfound")
    reference = None
    if "reference" in payload and payload["reference"] is not None:
        reference = decode_input(payload["reference"], MAX_REFERENCE, "voiceformat")

    segments = None
    if allow_segments and "segments" in payload and payload["segments"] is not None:
        raw_segments = payload["segments"]
        if not isinstance(raw_segments, list) or not 0 < len(raw_segments) <= MAX_PARTS:
            raise HTTPException(422, "scriptlimit")
        cleaned = []
        total_len = 0
        for item in raw_segments:
            if not isinstance(item, str):
                raise HTTPException(422, "scriptlimit")
            part = item.strip()
            total_len += len(part)
            cleaned.append(part)
        if total_len == 0 or total_len > MAX_SCRIPT:
            raise HTTPException(422, "scriptlimit")
        segments = cleaned
        text = "\n\n".join(part for part in cleaned if part)
    else:
        text = payload.get("text")
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_SCRIPT:
            raise HTTPException(422, "scriptlimit")

    if allow_segments:
        return text, segments, voice, reference
    return text, voice, reference


def _cleanup_expired_jobs_locked():
    now = time.time()
    removable = [
        job_id
        for job_id, entry in JOBS.items()
        if entry["status"] in ("done", "failed") and (now - entry["updated"]) > JOB_TTL_SECONDS
    ]
    if len(JOBS) - len(removable) >= MAX_TRACKED_JOBS:
        finished = sorted(
            (entry["updated"], job_id)
            for job_id, entry in JOBS.items()
            if entry["status"] in ("done", "failed") and job_id not in removable
        )
        excess = (len(JOBS) - len(removable)) - MAX_TRACKED_JOBS + 1
        removable.extend(job_id for _, job_id in finished[: max(0, excess)])
    for job_id in removable:
        entry = JOBS.pop(job_id, None)
        if entry and entry.get("folder"):
            shutil.rmtree(entry["folder"], ignore_errors=True)


def _run_background_job(job_id, text, segments, voice, reference, cancel_event):
    with JOBS_LOCK:
        entry = JOBS.get(job_id)
        if entry is None or cancel_event.is_set():
            folder = entry.get("folder") if entry else None
            if entry is not None:
                JOBS.pop(job_id, None)
            if folder:
                shutil.rmtree(folder, ignore_errors=True)
            return
        entry["status"] = "running"
        entry["updated"] = time.time()
        folder = entry["folder"]
        destination = Path(folder) / "narration.wav"
        segment_dir = Path(folder) / "segments"
    error_code = ""
    final_status = "done"
    timings = []

    def update_progress(done, total):
        with JOBS_LOCK:
            item = JOBS.get(job_id)
            if item is not None:
                item["progress"] = {"done": done, "total": total}
                item["updated"] = time.time()

    try:
        if segments is not None:
            timings = speech.synthesize_segments(
                segments, voice, reference, destination, segment_dir,
                cancel_event=cancel_event, on_progress=update_progress,
            )
        else:
            speech.synthesize(text, voice, reference, destination, cancel_event=cancel_event)
    except JobCancelled:
        logger.info("Speech job %s cancelled by caller", job_id)
        with JOBS_LOCK:
            JOBS.pop(job_id, None)
        shutil.rmtree(folder, ignore_errors=True)
        return
    except TimeoutError:
        final_status = "failed"
        error_code = "speechbusy"
    except ValueError as error:
        final_status = "failed"
        if str(error) in ("voiceformat", "narrationwavlimit"):
            error_code = str(error)
        else:
            logger.exception("Speech job %s failed with value error", job_id)
            error_code = "speechgenerationfailed"
    except Exception:
        final_status = "failed"
        logger.exception("Speech job %s failed", job_id)
        error_code = "speechgenerationfailed"

    with JOBS_LOCK:
        entry = JOBS.get(job_id)
        if entry is None or cancel_event.is_set():
            JOBS.pop(job_id, None)
            shutil.rmtree(folder, ignore_errors=True)
            return
        entry["status"] = final_status
        entry["error"] = error_code
        entry["updated"] = time.time()
        if final_status == "done":
            entry["audio"] = str(destination)
            entry["timings"] = timings
            if segments is not None:
                entry["segment_dir"] = str(segment_dir)
                entry["progress"] = {"done": len(segments), "total": len(segments)}
        else:
            shutil.rmtree(folder, ignore_errors=True)
            entry["folder"] = None


@app.get("/v1/health", dependencies=[Depends(authenticate)])
def health():
    return {"status": "ok", "model": speech.mode, "model_loaded": speech.model is not None}


@app.get("/v1/voices", dependencies=[Depends(authenticate)])
def list_voices():
    return {"voices": [voice for voice in PRESET_VOICES if voice]}


@app.post("/v1/documents/extract", dependencies=[Depends(authenticate)])
def extract_document(payload=Depends(read_payload)):
    raw = decode_input(payload.get("content"), MAX_DOCUMENT, "documentlimit")
    render_images = bool(payload.get("render_images", False))
    try:
        return {"slides": extract(payload.get("kind"), raw, render_images=render_images)}
    except ValueError as error:
        known = ("documentformat", "documentempty", "documentlimit")
        raise HTTPException(422, str(error) if str(error) in known else "documentformat") from None
    except Exception:
        raise HTTPException(422, "documentformat") from None


@app.post("/v1/voices/validate", dependencies=[Depends(authenticate)])
def validate_voice(payload=Depends(read_payload)):
    raw = decode_input(payload.get("reference"), MAX_REFERENCE, "voiceformat")
    try:
        validate_reference(raw)
    except ValueError:
        raise HTTPException(422, "voiceformat") from None
    return {"valid": True}


@app.put("/v1/voices/prepare/{kind}", dependencies=[Depends(authenticate)])
async def prepare_voice(request: Request, kind: str, start: int | None = Query(default=None, ge=0, le=99_999_999)):
    if kind not in UPLOAD_FORMATS:
        raise HTTPException(422, "voiceformat")
    try:
        declared_size = int(request.headers.get("Content-Length", "0"))
    except ValueError:
        raise HTTPException(400, "voiceformat") from None
    if declared_size > MAX_VOICE_UPLOAD:
        raise HTTPException(413, "voiceuploadlimit")
    try:
        with TemporaryDirectory(prefix="microlearning-voice-") as folder:
            recording = Path(folder) / f"recording.{kind}"
            size = 0
            with recording.open("wb") as output:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > MAX_VOICE_UPLOAD:
                        raise HTTPException(413, "voiceuploadlimit")
                    if chunk:
                        await run_in_threadpool(output.write, chunk)
            if not size:
                raise HTTPException(422, "voiceformat")
            wav = await run_in_threadpool(prepare_reference, recording, kind, start)
    except TimeoutError:
        raise HTTPException(503, "voicepreparetimeout") from None
    except ValueError as error:
        if str(error) == "voiceuploadlimit":
            raise HTTPException(413, "voiceuploadlimit") from None
        known = ("voiceformat", "voicetooshort", "voicequiet")
        raise HTTPException(422, str(error) if str(error) in known else "voiceformat") from None
    except (OSError, RuntimeError):
        logger.exception("Voice sample preparation failed")
        raise HTTPException(503, "voicepreparefailed") from None
    return Response(wav, media_type="audio/wav")


@app.post("/v1/jobs", dependencies=[Depends(authenticate)])
def create_job(payload=Depends(read_payload)):
    text, segments, voice, reference = _validate_synthesis_payload(payload, allow_segments=True)
    if reference is not None:
        try:
            validate_reference(reference)
        except ValueError:
            raise HTTPException(422, "voiceformat") from None
    job_id = uuid.uuid4().hex
    folder = mkdtemp(prefix="microlearning-job-")
    cancel_event = Event()
    with JOBS_LOCK:
        _cleanup_expired_jobs_locked()
        JOBS[job_id] = {
            "status": "queued",
            "error": "",
            "folder": folder,
            "audio": None,
            "segment_dir": None,
            "segment_count": len(segments) if segments is not None else 0,
            "timings": [],
            "progress": {"done": 0, "total": len(segments)} if segments is not None else None,
            "updated": time.time(),
            "cancel_event": cancel_event,
            "future": None,
        }
        JOBS[job_id]["future"] = JOB_EXECUTOR.submit(
            _run_background_job, job_id, text, segments, voice, reference, cancel_event
        )
    return {"job_id": job_id, "status": "queued", "segment_count": len(segments) if segments is not None else 0}


@app.get("/v1/jobs/{job_id}", dependencies=[Depends(authenticate)])
def job_status(job_id: str):
    with JOBS_LOCK:
        entry = JOBS.get(job_id)
        if entry is None:
            raise HTTPException(404, "narrationnotfound")
        response = {
            "job_id": job_id,
            "status": entry["status"],
            "error": entry["error"],
            "segment_count": entry.get("segment_count", 0),
        }
        if entry.get("progress") is not None:
            response["progress"] = entry["progress"]
        if entry["status"] == "done" and entry.get("timings"):
            response["timings"] = entry["timings"]
        return response


@app.get("/v1/jobs/{job_id}/audio", dependencies=[Depends(authenticate)])
def job_audio(job_id: str):
    with JOBS_LOCK:
        entry = JOBS.get(job_id)
        if entry is None:
            raise HTTPException(404, "narrationnotfound")
        if entry["status"] != "done" or not entry.get("audio") or not Path(entry["audio"]).is_file():
            raise HTTPException(409, "speechbusy")
        audio_path = entry["audio"]
    return FileResponse(audio_path, media_type="audio/wav")


@app.get("/v1/jobs/{job_id}/segments/{index}", dependencies=[Depends(authenticate)])
def job_segment_audio(job_id: str, index: int):
    if index < 0 or index >= MAX_PARTS:
        raise HTTPException(404, "narrationnotfound")
    with JOBS_LOCK:
        entry = JOBS.get(job_id)
        if entry is None:
            raise HTTPException(404, "narrationnotfound")
        if entry["status"] != "done":
            raise HTTPException(409, "speechbusy")
        segment_dir = entry.get("segment_dir")
        if not segment_dir:
            raise HTTPException(404, "narrationnotfound")
        seg_path = Path(segment_dir) / f"slide_{index + 1}.wav"
        if not seg_path.is_file():
            raise HTTPException(404, "narrationnotfound")
        resolved = str(seg_path)
    return FileResponse(resolved, media_type="audio/wav")


@app.delete("/v1/jobs/{job_id}", dependencies=[Depends(authenticate)])
def delete_job(job_id: str):
    folder = None
    with JOBS_LOCK:
        entry = JOBS.pop(job_id, None)
        if entry is None:
            return {"deleted": False}
        cancel_event = entry.get("cancel_event")
        if cancel_event is not None:
            cancel_event.set()
        future = entry.get("future")
        if entry["status"] == "queued":
            if future is not None and future.cancel():
                folder = entry.get("folder")
        elif entry["status"] in ("done", "failed"):
            folder = entry.get("folder")
    if folder:
        shutil.rmtree(folder, ignore_errors=True)
    return {"deleted": True}


@app.post("/v1/synthesize", dependencies=[Depends(authenticate)])
async def synthesize(payload=Depends(read_payload)):
    text, voice, reference = _validate_synthesis_payload(payload)
    with ExitStack() as cleanup:
        folder = cleanup.enter_context(TemporaryDirectory(prefix="microlearning-speech-"))
        destination = Path(folder) / "narration.wav"
        try:
            await run_in_threadpool(speech.synthesize, text, voice, reference, destination)
        except TimeoutError:
            raise HTTPException(503, "speechbusy") from None
        except ValueError as error:
            if str(error) in ("voiceformat", "narrationwavlimit"):
                raise HTTPException(422, str(error)) from None
            logger.exception("Speech generation failed")
            raise HTTPException(503, "speechgenerationfailed") from None
        except Exception:
            logger.exception("Speech generation failed")
            raise HTTPException(503, "speechgenerationfailed") from None
        return FileResponse(destination, media_type="audio/wav", background=BackgroundTask(cleanup.pop_all().close))


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8010, access_log=False)
