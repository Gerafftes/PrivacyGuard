"""Generate and accept both synthetic PDF cases without the service or model."""

import argparse
from hashlib import sha256
import json
from math import ceil, floor
from pathlib import Path
import re
import subprocess
from tempfile import mkdtemp

import pymupdf
from PIL import Image, ImageChops, ImageDraw
from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject, TextStringObject
from reportlab.lib.colors import white
from reportlab.pdfgen.canvas import Canvas

from pdf_adapter import NeedsReview, TextSpan, fill_form, inspect_form, inspect_text, redact


FIELD_IDS = {
    "Vorname": "vorname",
    "Nachname": "nachname",
    "E-Mail": "email",
    "Geburtsdatum": "geburtsdatum",
    "Nettoeinkommen": "nettoeinkommen",
    "IBAN": "iban",
    "Führerscheinnummer": "fuehrerscheinnummer",
}
RENDER_DPI = 125


def make_text(path, lines, subject=""):
    canvas = Canvas(str(path), pagesize=(595, 330), invariant=True)
    canvas.setTitle("PrivacyGuard D2-36")
    canvas.setSubject(subject)
    canvas.setFont("Helvetica", 11)
    for index, line in enumerate(lines):
        canvas.drawString(46, 282 - index * 30, line)
    canvas.save()


def make_form(path, target, locked, invisible_field=None):
    title, description, *labels = target.splitlines()
    labels = [line.removesuffix(": ____") for line in labels]
    assert set(labels) == FIELD_IDS.keys()
    canvas = Canvas(str(path), pagesize=(595, 475), invariant=True)
    canvas.setTitle(title)
    canvas.setFont("Helvetica-Bold", 20)
    canvas.drawString(46, 425, title)
    canvas.setFont("Helvetica", 12)
    canvas.drawString(46, 391, description)
    for index, label in enumerate(labels):
        y = 341 - index * 43
        canvas.drawString(46, y + 6, label)
        read_only = label in locked
        appearance = {"textColor": white, "fillColor": white} if label == invisible_field else {}
        canvas.acroForm.textfield(
            name=FIELD_IDS[label], tooltip=label, x=192, y=y, width=355, height=25,
            fontName="Helvetica", fontSize=12, value="", forceBorder=True,
            fieldFlags="readOnly" if read_only else "",
            **appearance,
        )
    canvas.showPage()
    canvas.save()


def refuse(output, operation, error=NeedsReview, field_id=None):
    saved = output.read_bytes() if output.exists() else None
    try:
        operation()
    except error as exc:
        assert (output.read_bytes() if output.exists() else None) == saved
        if field_id is not None:
            assert exc.field_id == field_id
    else:
        raise AssertionError("An invalid export succeeded.")


def compact(text):
    return "".join(text.split())


def independent_text(path):
    return "\n".join(page.extract_text() for page in PdfReader(path, strict=True).pages)


def check_redaction(root, demo):
    target = demo["model_input"].split("\nTARGET:\n", 1)[1]
    lines = re.split(r" (?=Mieterin:|Vermieter:|Inhaber |Sonnenallee |Monatliche Kaltmiete |"
                     r"Mieterkonto-IBAN |Schufa-Auskunft )", target)
    source, output = root / "D2-36-original.pdf", root / "D2-36-redacted.pdf"
    make_text(source, lines)
    original = source.read_bytes()
    layout = inspect_text(source)
    assert layout.text == target and compact(independent_text(source)) == compact(target)
    assert layout.sha256 == sha256(original).hexdigest()
    spans = []
    with pymupdf.open(source) as pdf:
        for item in demo["expected"]["redactions"]:
            text = item["text"]
            assert layout.text.count(text) == 1
            start = layout.text.index(text)
            spans.append(TextSpan(start, start + len(text), text))
            hits = pdf[0].search_for(text)
            assert len(hits) == 1 and text in pdf[0].get_textbox(hits[0])
    assert len(spans) == 7 and spans == sorted(spans, key=lambda span: span.start)
    redact(source, output, layout.sha256, spans)

    remaining = target
    with pymupdf.open(source) as before, pymupdf.open(output) as after:
        for span in spans:
            remaining = remaining.replace(span.text, "", 1)
            (rect,) = before[0].search_for(span.text)
            assert not after[0].search_for(span.text)
            assert not after[0].get_textbox(rect).strip()
        assert len(after[0].get_drawings()) == 7
        assert compact(after[0].get_text()) == compact(remaining)
        for text in ("1.250 EUR", "01.04.2025", "20.03.2025", "Neumann & Kollegen"):
            assert after[0].search_for(text) == before[0].search_for(text) != []
    assert compact(independent_text(output)) == compact(remaining)
    assert source.read_bytes() == original

    rejected = root / "redaction-rejected.pdf"
    refuse(rejected, lambda: redact(source, rejected, layout.sha256, list(reversed(spans))))
    refuse(rejected, lambda: redact(source, rejected, "wrong-digest", spans))
    first = spans[0]
    bad = [TextSpan(first.start, first.end, "a different value"), *spans[1:]]
    refuse(rejected, lambda: redact(source, rejected, layout.sha256, bad))
    refuse(output, lambda: redact(source, output, layout.sha256, spans), FileExistsError)
    refuse(source, lambda: redact(source, source, layout.sha256, spans), FileExistsError)

    return source, output


def check_repeated_text(root):
    source, output = root / "repeated.pdf", root / "repeated-partial.pdf"
    text = "Hanna Muster"
    make_text(source, [f"A: {text}", f"B: {text}"])
    layout = inspect_text(source)
    assert layout.text.count(text) == 2
    second = layout.text.rindex(text)
    redact(source, output, layout.sha256, [TextSpan(second, second + len(text), text)])
    with pymupdf.open(source) as before, pymupdf.open(output) as after:
        first_rect, second_rect = before[0].search_for(text)
        assert after[0].search_for(text) == [first_rect]
        assert not after[0].get_textbox(second_rect).strip()

    source = root / "overlapping.pdf"
    canvas = Canvas(str(source), pagesize=(395, 145), invariant=True)
    canvas.drawString(40, 75, text)
    canvas.drawString(45, 75, "Unaffected text")
    canvas.save()
    layout = inspect_text(source)
    start = layout.text.index(text)
    output = root / "overlapping-rejected.pdf"
    refuse(output, lambda: redact(source, output, layout.sha256,
                                  [TextSpan(start, start + len(text), text)]))


def check_auxiliary_text(root):
    secret = "Hanna Muster"
    source, output = root / "metadata.pdf", root / "metadata-redacted.pdf"
    make_text(source, [f"Name: {secret}"], subject=secret)
    before = source.read_bytes()
    assert PdfReader(source).metadata.subject == secret
    layout = inspect_text(source)
    start = layout.text.index(secret)
    spans = [TextSpan(start, start + len(secret), secret)]
    redact(source, output, layout.sha256, spans)
    assert PdfReader(output).metadata is None and secret.encode() not in output.read_bytes()
    assert source.read_bytes() == before

    rejected = root / "auxiliary-rejected.pdf"
    for key in ("xmp", "page-piece-info", "font-resource"):
        altered = root / f"{key}.pdf"
        with pymupdf.open(source) as pdf:
            if key == "xmp":
                pdf.set_xml_metadata(f'<x:xmpmeta xmlns:x="adobe:ns:meta/">{secret}</x:xmpmeta>')
            elif key == "page-piece-info":
                pdf.xref_set_key(pdf[0].xref, "PieceInfo", f"<</Private ({secret})>>")
            else:
                font = pdf[0].get_fonts()[0][0]
                pdf.xref_set_key(font, "Encoding", f"<</Private ({secret})>>")
            pdf.save(altered)
        digest = sha256(altered.read_bytes()).hexdigest()
        refuse(rejected, lambda: redact(altered, rejected, digest, spans))


def check_form(root, demo):
    expected = demo["expected"]
    target = demo["model_input"].split("\nTARGET:\n", 1)[1]
    locked = FIELD_IDS.keys() - (expected["fills"].keys() | expected["ask_confirm"].keys())
    assert locked == set(expected["blocked"]) | {"Führerscheinnummer"}
    source = root / "D2-34-original.pdf"
    make_form(source, target, locked)
    original = source.read_bytes()
    layout = inspect_form(source)
    fields = layout.fields
    assert {name: field.label for name, field in fields.items()} == {
        name: label for label, name in FIELD_IDS.items()
    }
    assert all(field.value == "" for field in fields.values())
    auto = {FIELD_IDS[label]: value for label, value in expected["fills"].items()}
    ask = {FIELD_IDS[label]: value for label, value in expected["ask_confirm"].items()}
    approved = root / "D2-34-approved.pdf"
    skipped = root / "D2-34-skipped.pdf"
    for destination, final in ((approved, auto | ask), (skipped, auto),
                               (root / "D2-34-mixed.pdf", auto | {"geburtsdatum": ask["geburtsdatum"]}),
                               (root / "D2-34-mixed-reverse.pdf",
                                auto | {"nettoeinkommen": ask["nettoeinkommen"]})):
        fill_form(source, destination, layout.sha256, final)
        actual = inspect_form(destination).fields
        assert actual.keys() == fields.keys()
        assert {name: field.value for name, field in actual.items()} == {
            name: final.get(name, "") for name in fields
        }
        assert {name for name, field in actual.items() if field.read_only} == {
            "iban", "fuehrerscheinnummer"
        }
        assert source.read_bytes() == original

    rejected = root / "form-rejected.pdf"
    for forbidden in ("iban", "fuehrerscheinnummer", "nonexistent"):
        refuse(rejected, lambda: fill_form(source, rejected, layout.sha256, auto | {forbidden: "text"}),
               field_id=forbidden)
    refuse(rejected, lambda: fill_form(source, rejected, layout.sha256, auto | {"vorname": "W" * 120}),
           field_id="vorname")
    refuse(rejected, lambda: fill_form(source, rejected, "wrong-digest", auto))
    refuse(approved, lambda: fill_form(source, approved, layout.sha256, auto), FileExistsError)
    refuse(source, lambda: fill_form(source, source, layout.sha256, auto), FileExistsError)

    for name in ("duplicate", "orphan", "default"):
        altered = root / f"form-{name}.pdf"
        writer = PdfWriter(clone_from=PdfReader(source))
        fields = writer.root_object["/AcroForm"]["/Fields"]
        if name == "duplicate":
            fields.append(fields[0])
        elif name == "orphan":
            fields.pop()
        else:
            fields[0].get_object()[NameObject("/DV")] = TextStringObject("Unapproved default")
        writer.write(altered)
        digest = sha256(altered.read_bytes()).hexdigest()
        affected = "fuehrerscheinnummer" if name == "orphan" else "vorname"
        refuse(rejected, lambda: fill_form(altered, rejected, digest, auto), field_id=affected)

    invisible = root / "form-invisible.pdf"
    make_form(invisible, target, locked, invisible_field="Vorname")
    digest = inspect_form(invisible).sha256
    refuse(rejected, lambda: fill_form(invisible, rejected, digest, auto), field_id="vorname")

    return source, approved, skipped


def verify_render_changes(source, output, regions):
    with Image.open(source.with_suffix(".png")) as original, Image.open(output.with_suffix(".png")) as exported:
        assert original.size == exported.size
        diff = ImageChops.difference(original.convert("RGB"), exported.convert("RGB"))
        retain = Image.new("RGB", original.size, "white")
    draw = ImageDraw.Draw(retain)
    scale = RENDER_DPI / 72
    for rect in regions:
        bounds = (floor(rect.x0 * scale) - 1, floor(rect.y0 * scale) - 1,
                  ceil(rect.x1 * scale) + 1, ceil(rect.y1 * scale) + 1)
        assert diff.crop(bounds).getbbox()
        draw.rectangle(bounds, fill="black")
    assert not ImageChops.multiply(diff, retain).getbbox()


def main():
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cases", type=Path, default=here.parent.parent / "private/issue-1-demo-cases.json")
    parser.add_argument("--output-parent", type=Path, default=here / "local")
    args = parser.parse_args()
    args.output_parent.mkdir(exist_ok=True, parents=True)
    root = Path(mkdtemp(prefix="pdf-check-", dir=args.output_parent))
    cases = {case["source_test_row"]: case for case in json.loads(args.cases.read_text())["cases"]}
    text_files = check_redaction(root, cases[36])
    check_repeated_text(root)
    check_auxiliary_text(root)
    form_files = check_form(root, cases[34])
    for path in text_files + form_files:
        subprocess.run(["pdftoppm", "-png", "-r", str(RENDER_DPI), "-singlefile", str(path),
                        str(path.with_suffix(""))], check=True)
    with pymupdf.open(text_files[1]) as pdf:
        verify_render_changes(*text_files, [drawing["rect"] for drawing in pdf[0].get_drawings()])
    for form in form_files[1:]:
        with pymupdf.open(form) as pdf:
            fields = inspect_form(form).fields
            regions = [pymupdf.Rect(field.rect) * pdf[field.page].transformation_matrix
                       for field in fields.values() if field.value]
            verify_render_changes(form_files[0], form, regions)
    print("D2-36 PASS: 7 ordered removals, retained text, search/selection, duplicates and metadata checks")
    print("D2-34 PASS: approve, skip, mixed decisions, forbidden fields, canonical/widget values and visible ink")
    print(f"Verified PDFs and rendered review images: {root}")


if __name__ == "__main__":
    main()
