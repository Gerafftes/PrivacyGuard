"""Local text-PDF and AcroForm operations for the synthetic PrivacyGuard pilot."""

from dataclasses import dataclass, replace
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

import pymupdf
from pypdf import PdfReader, PdfWriter
from pypdf.generic import StreamObject


class NeedsReview(ValueError):
    """The document or export could not be verified locally."""

    def __init__(self, message: str, field_id: str | None = None):
        super().__init__(message)
        self.field_id = field_id


@dataclass(frozen=True)
class TextSpan:
    start: int
    end: int
    text: str


@dataclass(frozen=True)
class TextDocument:
    sha256: str
    text: str
    page_ranges: tuple[tuple[int, int], ...]


@dataclass(frozen=True)
class FormField:
    label: str
    page: int
    rect: tuple[float, float, float, float]
    read_only: bool
    value: str


@dataclass(frozen=True)
class FormDocument:
    sha256: str
    fields: dict[str, FormField]


@dataclass(frozen=True)
class Glyph:
    char: str
    page: int
    line: int
    rect: pymupdf.Rect


def _open_pdf(data):
    pdf = pymupdf.open(stream=data, filetype="pdf")
    if not pdf.is_pdf or pdf.is_encrypted or pdf.is_repaired or not pdf.page_count:
        pdf.close()
        raise NeedsReview("PDF could not be opened in the supported format.")
    return pdf


def _glyphs(page):
    flags = pymupdf.TEXTFLAGS_RAWDICT & ~(pymupdf.TEXT_PRESERVE_IMAGES
                                         | pymupdf.TEXT_USE_CID_FOR_UNKNOWN_UNICODE)
    flags |= pymupdf.TEXT_INHIBIT_SPACES
    raw = page.get_text("rawdict", flags=flags, clip=pymupdf.INFINITE_RECT())
    lines = [line for block in raw["blocks"] for line in block.get("lines", [])]
    for line_index, line in enumerate(lines):
        if tuple(line["dir"]) != (1, 0):
            raise NeedsReview("Text must have unambiguous horizontal geometry.")
        for span in line["spans"]:
            for item in span["chars"]:
                char = item["c"]
                rect = pymupdf.Rect(item["bbox"])
                if len(char) != 1 or char == "\ufffd" or not page.rect.contains(rect):
                    raise NeedsReview("A PDF character could not be located reliably.")
                yield Glyph(char, page.number, line_index, rect)


def _check_text_structure(data):
    reader = PdfReader(BytesIO(data), strict=True)
    catalog = reader.root_object
    pages = catalog["/Pages"]
    if (
        reader.trailer.keys() - {"/Root", "/Info", "/ID", "/Size"}
        or catalog.keys() - {"/Type", "/Pages", "/PageMode"}
        or catalog.get("/Type") != "/Catalog" or catalog.get("/PageMode", "/UseNone") != "/UseNone"
        or pages.keys() - {"/Type", "/Kids", "/Count"}
        or any(ref.get_object().get("/Type") != "/Page" for ref in pages["/Kids"])
    ):
        raise NeedsReview("Text PDF contains unsupported auxiliary objects.")
    numeric_ops = {b"cm": 6, b"BT": 0, b"ET": 0, b"TL": 1, b"Tm": 6, b"T*": 0}
    for page in reader.pages:
        resources = page["/Resources"] if "/Resources" in page else {}
        stream = page["/Contents"] if "/Contents" in page else None
        if (
            page.keys() - {"/Type", "/Parent", "/MediaBox", "/Rotate", "/Trans", "/Resources", "/Contents"}
            or page.raw_get("/Parent") != catalog.raw_get("/Pages")
            or page.get("/Trans") or resources.keys() - {"/Font", "/ProcSet"}
            or "/Font" not in resources or not isinstance(stream, StreamObject)
            or stream.keys() - {"/Filter", "/Length"}
            or any(name not in ("/PDF", "/Text", "/ImageB", "/ImageC", "/ImageI")
                   for name in resources.get("/ProcSet", []))
        ):
            raise NeedsReview("Text PDF contains unsupported page objects.")
        fonts = resources["/Font"]
        for name, ref in fonts.items():
            font = ref.get_object()
            if (
                not name.startswith("/F") or not name[2:].isdigit()
                or font.keys() - {"/BaseFont", "/Encoding", "/Name", "/Subtype", "/Type"}
                or font.get("/Type") != "/Font" or font.get("/Subtype") != "/Type1"
                or font.get("/Encoding") != "/WinAnsiEncoding"
                or font.get("/Name") != name or font.get("/BaseFont") != "/Helvetica"
            ):
                raise NeedsReview("Text PDF contains unsupported font resources.")
        for operands, operator in page.get_contents().operations:
            if operator == b"Tj":
                supported = len(operands) == 1 and isinstance(operands[0], (str, bytes))
            elif operator == b"Tf":
                supported = (len(operands) == 2 and isinstance(operands[0], str)
                             and operands[0] in fonts and isinstance(operands[1], (int, float)))
            else:
                supported = (numeric_ops.get(operator) == len(operands)
                             and all(isinstance(value, (int, float)) for value in operands))
            if not supported:
                raise NeedsReview("Text PDF contains unsupported content operators.")


def _text_layout(pdf, source_data):
    _check_text_structure(source_data)
    if pdf.embfile_count() or pdf.get_ocgs():
        raise NeedsReview("Text PDF contains unsupported auxiliary content.")
    positions = []
    page_ranges = []
    for page in pdf:
        if (
            page.rotation or page.first_annot or page.first_widget or page.get_links()
            or page.get_image_info() or page.get_drawings()
        ):
            raise NeedsReview("Text PDF contains unsupported page content.")
        if positions:
            positions.append(None)
        start = len(positions)
        previous_line = None
        for glyph in _glyphs(page):
            if previous_line is not None and glyph.line != previous_line:
                positions.append(None)
            positions.append(glyph)
            previous_line = glyph.line
        if len(positions) == start:
            raise NeedsReview("Text PDF has a page without extractable text.")
        page_ranges.append((start, len(positions)))
    text = "".join(glyph.char if glyph else " " for glyph in positions)
    return TextDocument(sha256(source_data).hexdigest(), text, tuple(page_ranges)), positions


def inspect_text(source: Path) -> TextDocument:
    data = source.read_bytes()
    with _open_pdf(data) as pdf:
        return _text_layout(pdf, data)[0]


def _redaction_regions(text, positions, spans):
    regions = []
    removed = set()
    previous_end = 0
    if not spans:
        raise NeedsReview("No approved text occurrences were supplied.")
    for span in spans:
        start, end = span.start, span.end
        if (
            type(start) is not int or type(end) is not int
            or not previous_end <= start < end <= len(text)
            or span.text != text[start:end] or not span.text.strip()
        ):
            raise NeedsReview("An approved text occurrence has invalid coordinates or order.")
        previous_end = end
        selected = [(i, positions[i]) for i in range(start, end) if positions[i] is not None]
        if len({glyph.page for _, glyph in selected}) != 1:
            raise NeedsReview("An approved text occurrence crosses page boundaries.")
        lines = {}
        for index, glyph in selected:
            removed.add(index)
            if glyph.line in lines:
                lines[glyph.line] |= glyph.rect
            else:
                lines[glyph.line] = pymupdf.Rect(glyph.rect)
        page = selected[0][1].page
        for bounds in lines.values():
            # Ignore rounding errors at edges where adjacent glyph boxes touch.
            rect = bounds + (0.05, 0.05, -0.05, -0.05)
            if rect.is_empty or not any(rect.intersects(glyph.rect) for _, glyph in selected):
                raise NeedsReview("An approved text occurrence has no usable geometry.")
            regions.append((page, rect))
    for index, glyph in enumerate(positions):
        if glyph is None or glyph.char.isspace():
            continue
        covered = any(glyph.page == page and rect.intersects(glyph.rect) for page, rect in regions)
        if covered != (index in removed):
            raise NeedsReview("Redaction geometry overlaps other text or misses an approved character.")
    return regions, removed


def _nonblank_glyphs(glyphs):
    return [glyph for glyph in glyphs if glyph is not None and not glyph.char.isspace()]


def _write_verified(source, original, destination, output, verify):
    with NamedTemporaryFile(dir=destination.parent, suffix=".pdf") as staged:
        staged.write(output)
        staged.flush()
        verify(Path(staged.name).read_bytes())
        if source.read_bytes() != original:
            raise NeedsReview("The original changed during export.")
        os.link(staged.name, destination)


def redact(source: Path, destination: Path, source_sha256: str, spans: list[TextSpan]) -> None:
    original = source.read_bytes()
    with _open_pdf(original) as pdf:
        layout, positions = _text_layout(pdf, original)
        if layout.sha256 != source_sha256:
            raise NeedsReview("The original no longer matches the text reviewed by the service.")
        regions, removed = _redaction_regions(layout.text, positions, spans)
        for page_number, rect in regions:
            pdf[page_number].add_redact_annot(rect, fill=(0, 0, 0), cross_out=False)
        marked_pages = {page for page, _ in regions}
        for page in pdf:
            if page.number in marked_pages and not page.apply_redactions(images=0, graphics=0):
                raise NeedsReview("The PDF redaction could not be applied.")
            if page.number not in marked_pages:
                page.clean_contents(sanitize=True)
        pdf.xref_set_key(-1, "Info", "null")
        pdf.xref_set_key(-1, "ID", "null")
        result = pdf.tobytes(garbage=4, deflate=True, no_new_id=True)

    remaining = _nonblank_glyphs(glyph for i, glyph in enumerate(positions) if i not in removed)

    def verify(data):
        with _open_pdf(data) as pdf:
            if pdf.xref_get_key(-1, "Info")[0] != "null" or pdf.get_xml_metadata():
                raise NeedsReview("The redacted PDF still contains document metadata.")
            actual = _nonblank_glyphs(glyph for page in pdf for glyph in _glyphs(page))
            if (
                pdf.page_count != len(layout.page_ranges) or len(actual) != len(remaining)
                or any(
                    before.page != after.page or before.char != after.char
                    or max(abs(a - b) for a, b in zip(before.rect, after.rect)) > 0.02
                    for before, after in zip(remaining, actual)
                )
            ):
                raise NeedsReview("Text removal or preservation could not be verified.")
            for page_number, rect in regions:
                pixels = pdf[page_number].get_pixmap(clip=rect, colorspace=pymupdf.csGRAY, dpi=144)
                if pixels.pixel(pixels.width // 2, pixels.height // 2) != (0,):
                    raise NeedsReview("The rendered redaction could not be verified.")

    _write_verified(source, original, destination, result, verify)


def _form_fields(reader):
    form = reader.root_object.get("/AcroForm")
    if form is None or "/XFA" in form.get_object():
        raise NeedsReview("Expected an AcroForm with individual text widgets.")
    fields = {}
    for ref in form.get_object().get("/Fields", []):
        field = ref.get_object()
        name = field.get("/T")
        children = field.get("/Kids", [])
        if not isinstance(name, str) or not name or name in fields or len(children) > 1:
            raise NeedsReview("AcroForm field identification is ambiguous.", name if isinstance(name, str) else None)
        if (
            field.get("/FT") != "/Tx" or field.get("/Ff", 0) & ~1
            or field.keys() & {"/Parent", "/RV", "/AA", "/A"} or field.get("/DV")
        ):
            raise NeedsReview("Expected a plain text field with a single widget and blank default.", name)
        fields[name] = (ref, children[0] if children else ref)

    canonical = reader.get_fields() or {}
    mapped = {}
    for page_number, page in enumerate(reader.pages):
        for ref in page.get("/Annots", []):
            widget = ref.get_object()
            if widget.get("/Subtype") != "/Widget":
                continue
            parent = widget.raw_get("/Parent") if "/Parent" in widget else ref
            name = parent.get_object().get("/T")
            if (
                not isinstance(name, str) or name not in fields or name in mapped
                or fields[name] != (parent, ref) or name not in canonical
                or widget.get("/T", name) != name
            ):
                raise NeedsReview("AcroForm field and page widget could not be uniquely matched.",
                                  name if isinstance(name, str) else None)
            field = canonical[name]
            value = field.get("/V", "")
            appearance = widget["/AP"].get("/N") if "/AP" in widget else None
            appearance = appearance.get_object() if appearance is not None else None
            if (
                not isinstance(value, str) or widget.get("/V", value) != value
                or not isinstance(appearance, StreamObject) or not appearance.get_data()
                or widget.get("/DV") or widget.keys() & {"/RV", "/AA", "/A"}
                or widget.get("/F", 0) & (1 | 2 | 32)
            ):
                raise NeedsReview("AcroForm value or appearance is inconsistent.", name)
            mapped[name] = FormField(
                field.get("/TU", name), page_number,
                tuple(float(point) for point in widget["/Rect"]),
                bool(field.get("/Ff", 0) & 1), value,
            )
    if not mapped or mapped.keys() != fields.keys() or mapped.keys() != canonical.keys():
        raise NeedsReview("AcroForm fields and page widgets do not match.")
    return mapped


def inspect_form(source: Path) -> FormDocument:
    data = source.read_bytes()
    return FormDocument(sha256(data).hexdigest(), _form_fields(PdfReader(BytesIO(data), strict=True)))


def fill_form(source: Path, destination: Path, source_sha256: str, final_values: dict[str, str]) -> None:
    original = source.read_bytes()
    if sha256(original).hexdigest() != source_sha256:
        raise NeedsReview("The original no longer matches the form reviewed by the service.")
    reader = PdfReader(BytesIO(original), strict=True)
    fields = _form_fields(reader)
    if any(field.value for field in fields.values()):
        raise NeedsReview("Expected a blank original form.")
    for name, value in final_values.items():
        if (
            name not in fields or fields[name].read_only or not isinstance(value, str)
            or not value.strip() or not value.isprintable()
        ):
            raise NeedsReview("An approved value cannot be written to this field.", name)
    writer = PdfWriter(clone_from=reader)
    if final_values:
        writer.update_page_form_field_values(None, final_values, auto_regenerate=False)
    output = BytesIO()
    writer.write(output)

    def verify(data):
        exported = _form_fields(PdfReader(BytesIO(data), strict=True))
        if exported.keys() != fields.keys():
            raise NeedsReview("Exported AcroForm fields changed.")
        with _open_pdf(original) as before, _open_pdf(data) as pdf:
            pdf.bake(annots=False, widgets=True)
            for name, field in exported.items():
                source_field = fields[name]
                value = final_values.get(name, "")
                if field != replace(source_field, value=value):
                    raise NeedsReview("Exported AcroForm field does not match the approved value.", name)
                page = pdf[field.page]
                rect = pymupdf.Rect(field.rect) * page.transformation_matrix
                if page.get_textbox(rect).strip() != value:
                    raise NeedsReview("Visible AcroForm appearance does not match the approved value.", name)
                if value:
                    ink = pymupdf.Rect()
                    for word in page.get_text("words", clip=rect):
                        ink |= pymupdf.Rect(word[:4])
                    old_pixels = before[field.page].get_pixmap(clip=ink, dpi=144).samples
                    new_pixels = page.get_pixmap(clip=ink, dpi=144).samples
                    if old_pixels == new_pixels:
                        raise NeedsReview("The approved value is invisible in the rendered form.", name)

    _write_verified(source, original, destination, output.getvalue(), verify)
