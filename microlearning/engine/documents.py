"""Extract editable narration source and optional slide images from UTF-8 text, PDF, PPTX and DOCX documents."""

import base64
import io
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET
from zipfile import BadZipFile, ZipFile

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pypdf import PdfReader


MAX_PARTS = 120
MAX_TEXT = 60_000
DOCX_SECTION_TARGET = 1_200
TXT_SECTION_TARGET = 1_200
DOCX_MAX_XML = 20 * 1024**2
SLIDE_MAX_WIDTH = 1280
SLIDE_PNG_FALLBACK_BYTES = 450_000
LIBREOFFICE_TIMEOUT = 120
WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W = f"{{{WORD_NS}}}"
HEADING_STYLE_RE = re.compile(r"^(heading\s*[1-6]|title|subtitle)$", re.IGNORECASE)

logger = logging.getLogger(__name__)


def clean(text):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", text.replace("\r\n", "\n").replace("\r", "\n")).strip()


def shape_text(shapes):
    for shape in shapes:
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            yield from shape_text(shape.shapes)
        elif shape.has_table:
            for row in shape.table.rows:
                yield " | ".join(cell.text for cell in row.cells if not cell.is_spanned)
        elif shape.has_text_frame:
            yield shape.text


def pptx_parts(raw):
    # Check archive expansion before opening the presentation.
    with ZipFile(io.BytesIO(raw)) as archive:
        parts = archive.infolist()
        if len(parts) > 4_000 or sum(part.file_size for part in parts) > 80 * 1024**2:
            raise ValueError("documentlimit")
        if any(part.flag_bits & 1 for part in parts) or "ppt/presentation.xml" not in archive.namelist():
            raise ValueError("documentformat")
    ppt = Presentation(io.BytesIO(raw))
    if len(ppt.slides) > MAX_PARTS:
        raise ValueError("documentlimit")
    for slide in ppt.slides:
        title = slide.shapes.title.text if slide.shapes.title is not None else ""
        notes_frame = slide.notes_slide.notes_text_frame if slide.has_notes_slide else None
        yield title, "\n".join(shape_text(slide.shapes)), notes_frame.text if notes_frame is not None else ""


def pdf_parts(raw):
    pdf = PdfReader(io.BytesIO(raw))
    if pdf.is_encrypted:
        raise ValueError("documentformat")
    if len(pdf.pages) > MAX_PARTS:
        raise ValueError("documentlimit")
    for page in pdf.pages:
        yield "", page.extract_text() or "", ""


def _split_long_text_section(section):
    """Split a long plain-text section on paragraph/line boundaries so TXT decks form clean slides."""
    text = clean(section)
    if not text:
        return
    if len(text) <= TXT_SECTION_TARGET:
        lines = [line.strip() for line in text.split("\n") if line.strip()]
        if len(lines) >= 2 and len(lines[0]) <= 100 and not lines[0].endswith((".", "!", "?", ";")):
            yield lines[0], "\n".join(lines[1:]), ""
        else:
            yield "", text, ""
        return

    paragraphs = [p.strip() for p in re.split(r"\n{2,}", text) if p.strip()]
    if len(paragraphs) == 1:
        paragraphs = [line.strip() for line in text.split("\n") if line.strip()]

    def _emit(chunk_text):
        lines = [line.strip() for line in chunk_text.split("\n") if line.strip()]
        if len(lines) >= 2 and len(lines[0]) <= 100 and not lines[0].endswith((".", "!", "?", ";")):
            return lines[0], "\n".join(lines[1:]), ""
        return "", chunk_text, ""

    buf = []
    buf_len = 0
    for para in paragraphs:
        if buf and buf_len + len(para) + 2 > TXT_SECTION_TARGET:
            yield _emit("\n\n".join(buf))
            buf = []
            buf_len = 0
        if len(para) <= TXT_SECTION_TARGET:
            buf.append(para)
            buf_len += len(para) + 2
            continue
        # Only split a single oversized paragraph on sentence boundaries (preserving any leading heading line).
        para_lines = [line.strip() for line in para.split("\n") if line.strip()]
        prefix = ""
        body = para
        if len(para_lines) >= 2 and len(para_lines[0]) <= 100 and not para_lines[0].endswith((".", "!", "?", ";")):
            prefix = para_lines[0] + "\n"
            body = "\n".join(para_lines[1:])
        pieces = [s.strip() for s in re.split(r"(?<=[.!?…])\s+", body) if s.strip()] or [body]
        for idx, piece in enumerate(pieces):
            part = (prefix + piece) if idx == 0 and prefix else piece
            if buf and buf_len + len(part) + 2 > TXT_SECTION_TARGET:
                yield _emit("\n\n".join(buf))
                buf = [part]
                buf_len = len(part)
            else:
                buf.append(part)
                buf_len += len(part) + 2
    if buf:
        yield _emit("\n\n".join(buf))


def text_parts(raw):
    text = raw.decode("utf-8-sig")
    if "\x00" in text:
        raise ValueError("documentformat")
    for part in re.split(r"(?m)^\s*---[ \t]*$", text):
        yield from _split_long_text_section(part)


def _docx_paragraph_text(paragraph):
    fragments = []
    for node in paragraph.iter():
        if node.tag == f"{W}t" and node.text:
            fragments.append(node.text)
        elif node.tag == f"{W}tab":
            fragments.append("\t")
        elif node.tag in (f"{W}br", f"{W}cr"):
            fragments.append("\n")
    return clean("".join(fragments))


def _docx_is_heading(paragraph):
    ppr = paragraph.find(f"{W}pPr")
    if ppr is None:
        return False
    pstyle = ppr.find(f"{W}pStyle")
    if pstyle is not None:
        val = (pstyle.attrib.get(f"{W}val") or "").strip()
        if HEADING_STYLE_RE.match(val):
            return True
    return ppr.find(f"{W}outlineLvl") is not None


def _docx_table_lines(table):
    lines = []
    for row in table.findall(f"{W}tr"):
        cells = []
        for cell in row.findall(f"{W}tc"):
            cell_parts = [_docx_paragraph_text(p) for p in cell.findall(f"{W}p")]
            cell_text = " ".join(part for part in cell_parts if part)
            if cell_text:
                cells.append(cell_text)
        if cells:
            lines.append(" | ".join(cells))
    return lines


def docx_parts(raw):
    # Check zip limits and XML safety before parsing Word document content.
    try:
        with ZipFile(io.BytesIO(raw)) as archive:
            parts = archive.infolist()
            if len(parts) > 4_000 or sum(part.file_size for part in parts) > 80 * 1024**2:
                raise ValueError("documentlimit")
            if any(part.flag_bits & 1 for part in parts) or "word/document.xml" not in archive.namelist():
                raise ValueError("documentformat")
            info = archive.getinfo("word/document.xml")
            if info.file_size > DOCX_MAX_XML:
                raise ValueError("documentlimit")
            xml_bytes = archive.read(info)
    except BadZipFile:
        raise ValueError("documentformat") from None

    if len(xml_bytes) > DOCX_MAX_XML:
        raise ValueError("documentlimit")
    upper_head = xml_bytes[:4096].upper()
    if b"<!DOCTYPE" in upper_head or b"<!ENTITY" in xml_bytes.upper():
        raise ValueError("documentformat")

    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        raise ValueError("documentformat") from None

    body = root.find(f"{W}body")
    if body is None:
        raise ValueError("documentformat")

    current_title = ""
    current_blocks = []
    current_len = 0

    def flush():
        nonlocal current_title, current_blocks, current_len
        if not current_blocks and not current_title:
            return None
        text = "\n".join(current_blocks) if current_blocks else current_title
        item = (current_title, text, "")
        current_title = ""
        current_blocks = []
        current_len = 0
        return item

    for child in body:
        if child.tag == f"{W}p":
            text = _docx_paragraph_text(child)
            if not text:
                continue
            if _docx_is_heading(child):
                emitted = flush()
                if emitted is not None:
                    yield emitted
                current_title = text
            else:
                current_blocks.append(text)
                current_len += len(text) + 1
                if current_len >= DOCX_SECTION_TARGET:
                    emitted = flush()
                    if emitted is not None:
                        yield emitted
        elif child.tag == f"{W}tbl":
            lines = _docx_table_lines(child)
            if not lines:
                continue
            table_text = "\n".join(lines)
            current_blocks.append(table_text)
            current_len += len(table_text) + 1
            if current_len >= DOCX_SECTION_TARGET:
                emitted = flush()
                if emitted is not None:
                    yield emitted

    emitted = flush()
    if emitted is not None:
        yield emitted


def _encode_slide_image(pil_image):
    """Encode a rendered slide bitmap as crisp PNG, falling back to JPEG for photo-heavy slides."""
    image = pil_image.convert("RGB")
    if image.width > SLIDE_MAX_WIDTH:
        ratio = SLIDE_MAX_WIDTH / float(image.width)
        image = image.resize((SLIDE_MAX_WIDTH, max(1, int(round(image.height * ratio)))))
    buf = io.BytesIO()
    image.save(buf, format="PNG", optimize=True)
    raw_png = buf.getvalue()
    if len(raw_png) <= SLIDE_PNG_FALLBACK_BYTES:
        return base64.b64encode(raw_png).decode("ascii"), "image/png"
    jpg_buf = io.BytesIO()
    image.save(jpg_buf, format="JPEG", quality=88, optimize=True)
    return base64.b64encode(jpg_buf.getvalue()).decode("ascii"), "image/jpeg"


def render_pdf_images(raw, max_pages):
    """Render each PDF page to a base64 image tuple (b64, mime)."""
    try:
        import pypdfium2 as pdfium
    except ImportError:
        logger.warning("pypdfium2 not installed; skipping PDF slide image rendering")
        return []
    images = []
    doc = pdfium.PdfDocument(raw)
    try:
        count = min(len(doc), max_pages)
        for index in range(count):
            page = doc[index]
            try:
                width, _height = page.get_size()
                scale = min(2.0, max(1.0, SLIDE_MAX_WIDTH / max(float(width), 1.0)))
                bitmap = page.render(scale=scale)
                try:
                    pil_img = bitmap.to_pil()
                    images.append(_encode_slide_image(pil_img))
                finally:
                    bitmap.close()
            finally:
                page.close()
    finally:
        doc.close()
    return images


def render_pptx_images(raw, max_pages):
    """Convert PPTX to PDF via headless LibreOffice Impress and render each slide to an image."""
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        logger.warning("LibreOffice not installed; skipping PPTX slide image rendering")
        return []
    with TemporaryDirectory(prefix="microlearning-pptx-") as folder:
        tmp = Path(folder)
        source = tmp / "deck.pptx"
        source.write_bytes(raw)
        profile = tmp / "lo_profile"
        env = dict(os.environ)
        env["HOME"] = str(tmp)
        try:
            proc = subprocess.run(
                [
                    soffice,
                    "--headless",
                    "--nologo",
                    "--nodefault",
                    "--norestore",
                    f"-env:UserInstallation={profile.as_uri()}",
                    "--convert-to",
                    "pdf",
                    "--outdir",
                    str(tmp),
                    str(source),
                ],
                env=env,
                capture_output=True,
                timeout=LIBREOFFICE_TIMEOUT,
                check=False,
            )
        except subprocess.TimeoutExpired:
            logger.warning("LibreOffice timed out rendering PPTX slides")
            return []
        pdf_path = tmp / "deck.pdf"
        if proc.returncode != 0 or not pdf_path.is_file():
            logger.warning("LibreOffice PPTX conversion failed (rc=%s): %s", proc.returncode, proc.stderr[:300])
            return []
        return render_pdf_images(pdf_path.read_bytes(), max_pages)


def extract(kind, raw, render_images=False):
    extractors = {"txt": text_parts, "pdf": pdf_parts, "pptx": pptx_parts, "docx": docx_parts}
    if kind not in extractors or (kind == "pdf" and not raw.startswith(b"%PDF-")):
        raise ValueError("documentformat")
    slides = []
    length = 0
    for title, text, notes in extractors[kind](raw):
        slide = {"title": clean(title)[:200], "text": clean(text), "notes": clean(notes)}
        length += len(slide["text"]) + len(slide["notes"])
        slides.append(slide)
        if len(slides) > MAX_PARTS or length > MAX_TEXT:
            raise ValueError("documentlimit")
    if not any(slide["text"] or slide["notes"] for slide in slides):
        raise ValueError("documentempty")
    if render_images:
        rendered = []
        try:
            if kind == "pdf":
                rendered = render_pdf_images(raw, len(slides))
            elif kind == "pptx":
                rendered = render_pptx_images(raw, len(slides))
        except Exception:
            logger.exception("Slide image rendering failed for %s; continuing without images", kind)
            rendered = []
        for idx, slide in enumerate(slides):
            if idx < len(rendered):
                slide["image"], slide["image_mime"] = rendered[idx]
            else:
                slide["image"] = ""
                slide["image_mime"] = ""
    return slides
