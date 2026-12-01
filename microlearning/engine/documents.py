"""Extract editable narration source from UTF-8 text, PDF pages, PPTX slides and DOCX documents."""

import io
import re
import xml.etree.ElementTree as ET
from zipfile import BadZipFile, ZipFile

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pypdf import PdfReader


MAX_PARTS = 120
MAX_TEXT = 60_000
DOCX_SECTION_TARGET = 1_200
DOCX_MAX_XML = 20 * 1024**2
WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W = f"{{{WORD_NS}}}"
HEADING_STYLE_RE = re.compile(r"^(heading\s*[1-6]|title|subtitle)$", re.IGNORECASE)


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


def text_parts(raw):
    text = raw.decode("utf-8-sig")
    if "\x00" in text:
        raise ValueError("documentformat")
    for part in re.split(r"(?m)^\s*---[ \t]*$", text):
        yield "", part, ""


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


def extract(kind, raw):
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
    return slides
