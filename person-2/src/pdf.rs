use std::collections::{BTreeMap, BTreeSet};
use std::error::Error;
use std::fs;
use std::io::Write;
use std::path::Path;

use lopdf::{Dictionary, Document, Object, ObjectId, decode_text_string};
use mupdf::pdf::{
    PdfAnnotationType, PdfDocument, PdfRedactImageMethod, PdfRedactOptions, PdfWriteOptions,
};
use mupdf::{Colorspace, Matrix, Page, Rect, TextPageFlags};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::Span;

type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;

#[derive(Debug)]
pub struct NeedsReview {
    pub reason: &'static str,
    pub field_id: Option<String>,
}

impl std::fmt::Display for NeedsReview {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.reason)
    }
}

impl Error for NeedsReview {}

fn review(reason: &'static str) -> Box<dyn Error + Send + Sync> {
    Box::new(NeedsReview {
        reason,
        field_id: None,
    })
}

fn field_error(reason: &'static str, field_id: &str) -> Box<dyn Error + Send + Sync> {
    Box::new(NeedsReview {
        reason,
        field_id: Some(field_id.to_owned()),
    })
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[derive(Debug, Serialize)]
pub struct TextDocument {
    pub sha256: String,
    pub text: String,
    pub page_ranges: Vec<(usize, usize)>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct FormField {
    pub label: String,
    pub page: usize,
    pub rect: [f32; 4],
    pub read_only: bool,
    pub value: String,
}

#[derive(Debug, Serialize)]
pub struct FormDocument {
    pub sha256: String,
    pub fields: BTreeMap<String, FormField>,
}

#[derive(Clone, Copy)]
struct Glyph {
    page: usize,
    line: usize,
    ch: char,
    rect: Rect,
}

fn coordinates(rect: Rect) -> [f32; 4] {
    [rect.x0, rect.y0, rect.x1, rect.y1]
}

fn contains(outer: Rect, inner: Rect) -> bool {
    inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1
}

fn intersects(a: Rect, b: Rect) -> bool {
    a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0
}

fn open(data: &[u8]) -> Result<PdfDocument> {
    let doc = PdfDocument::from_bytes(data)?;
    if doc.needs_password()? || !(1..=32).contains(&doc.page_count()?) {
        return Err(review("Unsupported PDF page count or encryption."));
    }
    Ok(doc)
}

fn read_structure(data: &[u8]) -> Result<Document> {
    if data.len() > 4 * 1024 * 1024 {
        return Err(review("Unsupported PDF size."));
    }
    let doc = Document::load_mem(data)?;
    if doc.is_encrypted() {
        return Err(review("Encrypted PDF."));
    }
    Ok(doc)
}

fn only(dict: &Dictionary, allowed: &[&[u8]]) -> bool {
    dict.iter()
        .all(|(key, _)| allowed.contains(&key.as_slice()))
}

fn dictionary<'a>(doc: &'a Document, object: &'a Object) -> Result<&'a Dictionary> {
    Ok(doc.dereference(object)?.1.as_dict()?)
}

fn require_text_structure(data: &[u8]) -> Result<()> {
    let doc = read_structure(data)?;
    let root = doc.catalog()?;
    let parent = root.get(b"Pages")?.as_reference()?;
    let pages = doc.get_dictionary(parent)?;
    if !only(&doc.trailer, &[b"Root", b"Info", b"ID", b"Size"])
        || !only(root, &[b"Type", b"Pages", b"PageMode"])
        || root.get(b"Type")?.as_name()? != b"Catalog"
        || root
            .get(b"PageMode")
            .map_or(Ok(b"UseNone".as_slice()), Object::as_name)?
            != b"UseNone"
        || !only(pages, &[b"Type", b"Kids", b"Count"])
    {
        return Err(review("Unsupported auxiliary PDF objects."));
    }
    for kid in pages.get(b"Kids")?.as_array()? {
        let id = kid.as_reference()?;
        let page = doc.get_dictionary(id)?;
        let resources = dictionary(&doc, page.get(b"Resources")?)?;
        let fonts = dictionary(&doc, resources.get(b"Font")?)?;
        let stream = doc.dereference(page.get(b"Contents")?)?.1.as_stream()?;
        if page.get(b"Type")?.as_name()? != b"Page"
            || page.get(b"Parent")?.as_reference()? != parent
            || !only(
                page,
                &[
                    b"Type",
                    b"Parent",
                    b"MediaBox",
                    b"Rotate",
                    b"Trans",
                    b"Resources",
                    b"Contents",
                ],
            )
            || page
                .get(b"Trans")
                .is_ok_and(|v| v.as_dict().is_err() || !v.as_dict().is_ok_and(Dictionary::is_empty))
            || !only(resources, &[b"Font", b"ProcSet"])
            || !only(&stream.dict, &[b"Filter", b"Length"])
        {
            return Err(review("Unsupported PDF page objects."));
        }
        if let Ok(proc_set) = resources.get(b"ProcSet") {
            let supported = [b"PDF".as_slice(), b"Text", b"ImageB", b"ImageC", b"ImageI"];
            let items = doc.dereference(proc_set)?.1.as_array()?;
            if !items
                .iter()
                .all(|item| item.as_name().is_ok_and(|name| supported.contains(&name)))
            {
                return Err(review("Unsupported PDF procedure set."));
            }
        }
        for (name, reference) in fonts.iter() {
            let font = dictionary(&doc, reference)?;
            if name.first() != Some(&b'F')
                || name.len() < 2
                || !name[1..].iter().all(u8::is_ascii_digit)
                || !only(
                    font,
                    &[b"BaseFont", b"Encoding", b"Name", b"Subtype", b"Type"],
                )
                || font.get(b"Name")?.as_name()? != name
                || font.get(b"Type")?.as_name()? != b"Font"
                || font.get(b"Subtype")?.as_name()? != b"Type1"
                || font.get(b"Encoding")?.as_name()? != b"WinAnsiEncoding"
                || font.get(b"BaseFont")?.as_name()? != b"Helvetica"
            {
                return Err(review("Unsupported PDF font."));
            }
        }
        for op in doc.get_and_decode_page_content(id)?.operations {
            let args = op.operands.as_slice();
            let numbers = |count| {
                args.len() == count && args.iter().all(|a| a.as_float().is_ok_and(f32::is_finite))
            };
            let supported = match op.operator.as_str() {
                "cm" | "Tm" => {
                    numbers(6)
                        && args[0].as_float()? > 0.0
                        && args[1].as_float()? == 0.0
                        && args[2].as_float()? == 0.0
                        && args[3].as_float()? > 0.0
                }
                "BT" | "ET" | "T*" => args.is_empty(),
                "TL" => numbers(1),
                "Tj" => matches!(args, [Object::String(_, _)]),
                "Tf" => {
                    matches!(args, [Object::Name(name), size] if fonts.has(name) && size.as_float().is_ok_and(f32::is_finite))
                }
                _ => false,
            };
            if !supported {
                return Err(review("Unsupported PDF content operator."));
            }
        }
    }
    Ok(())
}

fn glyphs(page: &Page, index: usize, clip: Option<Rect>) -> Result<Vec<Glyph>> {
    let bounds = page.bounds()?;
    if bounds.width() > 1500.0 || bounds.height() > 1500.0 {
        return Err(review("PDF page size exceeds the adapter limits."));
    }
    let mut flags = TextPageFlags::PRESERVE_LIGATURES | TextPageFlags::PRESERVE_WHITESPACE;
    if clip.is_none() {
        flags |= TextPageFlags::INHIBIT_SPACES;
    }
    let text = page.to_text_page(flags)?;
    let mut output = Vec::new();
    let mut line = 0;
    for block in text.blocks() {
        for row in block.lines() {
            for item in row.chars() {
                let ch = item
                    .char()
                    .filter(|&c| c != '\u{fffd}')
                    .ok_or_else(|| review("Unmapped glyph."))?;
                let rect: Rect = item.quad().into();
                if clip.is_some_and(|clip| !contains(clip, rect)) {
                    continue;
                }
                if !contains(bounds, rect) || rect.is_empty() {
                    return Err(review("Invalid glyph geometry."));
                }
                output.push(Glyph {
                    page: index,
                    line,
                    ch,
                    rect,
                });
            }
            line += 1;
        }
    }
    Ok(output)
}

fn text_layout(pdf: &PdfDocument, data: &[u8]) -> Result<(TextDocument, Vec<Option<Glyph>>)> {
    require_text_structure(data)?;
    let mut positions = Vec::new();
    let mut ranges = Vec::new();
    for index in 0..pdf.page_count()? {
        let page = pdf.load_pdf_page(index)?;
        if page.rotation()? != 0 {
            return Err(review("Rotated PDF page."));
        }
        if !positions.is_empty() {
            positions.push(None);
        }
        let start = positions.len();
        let mut previous = None;
        for glyph in glyphs(&page, index as usize, None)? {
            if previous.is_some_and(|line| line != glyph.line) {
                positions.push(None);
            }
            previous = Some(glyph.line);
            positions.push(Some(glyph));
        }
        if positions.len() == start {
            return Err(review("PDF page has no text."));
        }
        ranges.push((start, positions.len()));
    }
    Ok((
        TextDocument {
            sha256: digest(data),
            text: positions
                .iter()
                .map(|glyph| glyph.map_or(' ', |g| g.ch))
                .collect(),
            page_ranges: ranges,
        },
        positions,
    ))
}

pub fn inspect_text_bytes(data: &[u8]) -> Result<TextDocument> {
    Ok(text_layout(&open(data)?, data)?.0)
}

pub fn inspect_text(source: &Path) -> Result<TextDocument> {
    inspect_text_bytes(&fs::read(source)?)
}

fn write_pdf(pdf: &PdfDocument) -> Result<Vec<u8>> {
    let mut options = PdfWriteOptions::default();
    options.set_garbage_level(4).set_compress(true);
    let mut out = Vec::new();
    pdf.write_to_with_options(&mut out, options)?;
    Ok(out)
}

fn region_pixels(page: &Page, rect: Rect) -> Result<Vec<u8>> {
    let scale = Matrix::new_scale(2.0, 2.0);
    let rect = rect.transform(&scale).round();
    let pixels = page.to_pixmap(&scale, &Colorspace::device_gray(), false, true)?;
    let (x, y) = pixels.origin();
    let (left, top, right, bottom) = (rect.x0 - x, rect.y0 - y, rect.x1 - x, rect.y1 - y);
    if left < 0
        || top < 0
        || right <= left
        || bottom <= top
        || right as u32 > pixels.width()
        || bottom as u32 > pixels.height()
    {
        return Err(review("Invalid render region."));
    }
    let stride = pixels.stride() as usize;
    Ok((top..bottom)
        .flat_map(|row| {
            let offset = row as usize * stride;
            pixels.samples()[offset + left as usize..offset + right as usize]
                .iter()
                .copied()
        })
        .collect())
}

pub fn redact_bytes(data: &[u8], sha256: &str, spans: &[Span]) -> Result<Vec<u8>> {
    let pdf = open(data)?;
    let (layout, positions) = text_layout(&pdf, data)?;
    if layout.sha256 != sha256 || spans.is_empty() {
        return Err(review("Unbound original or no approved spans."));
    }
    let characters: Vec<_> = layout.text.chars().collect();
    let mut regions = BTreeMap::<usize, Vec<Rect>>::new();
    let mut removed = BTreeSet::new();
    let mut end = 0;
    for span in spans {
        if span.start < end
            || span.end <= span.start
            || span.end > positions.len()
            || span.text.trim().is_empty()
            || !characters[span.start..span.end]
                .iter()
                .copied()
                .eq(span.text.chars())
        {
            return Err(review("Invalid redaction span or order."));
        }
        end = span.end;
        let first = positions[span.start..end]
            .iter()
            .flatten()
            .next()
            .ok_or_else(|| review("No glyphs."))?;
        let mut lines = BTreeMap::<usize, Rect>::new();
        for (i, glyph) in positions.iter().enumerate().take(end).skip(span.start) {
            if let Some(glyph) = glyph {
                if glyph.page != first.page {
                    return Err(review("Redaction crosses pages."));
                }
                removed.insert(i);
                lines
                    .entry(glyph.line)
                    .and_modify(|bounds| *bounds = bounds.r#union(&glyph.rect))
                    .or_insert(glyph.rect);
            }
        }
        for bounds in lines.into_values() {
            let rect = Rect::new(
                bounds.x0 + 0.05,
                bounds.y0 + 0.05,
                bounds.x1 - 0.05,
                bounds.y1 - 0.05,
            );
            if rect.is_empty() {
                return Err(review("Invalid redaction region."));
            }
            regions.entry(first.page).or_default().push(rect);
        }
    }
    let mut remaining = Vec::new();
    for (index, glyph) in positions
        .iter()
        .enumerate()
        .filter_map(|(i, g)| g.map(|glyph| (i, glyph)))
    {
        if glyph.ch.is_whitespace() {
            continue;
        }
        let covered = regions
            .get(&glyph.page)
            .is_some_and(|rects| rects.iter().any(|r| intersects(*r, glyph.rect)));
        if covered != removed.contains(&index) {
            return Err(review(
                "Redaction overlaps unapproved text or misses glyphs.",
            ));
        }
        if !covered {
            remaining.push(glyph);
        }
    }
    let options = PdfRedactOptions {
        black_boxes: true,
        image_method: PdfRedactImageMethod::None,
        ..PdfRedactOptions::mupdf_default()
    };
    for (&index, rects) in &regions {
        let mut page = pdf.load_pdf_page(index as i32)?;
        for rect in rects {
            page.create_annotation(PdfAnnotationType::Redact)?
                .set_rect(*rect)?;
        }
        if !page.apply_redactions_with_options(options)? {
            return Err(review("Redaction could not be applied."));
        }
    }
    let mut trailer = pdf.trailer()?;
    trailer.dict_delete("Info")?;
    trailer.dict_delete("ID")?;
    let bytes = write_pdf(&pdf)?;
    let output = open(&bytes)?;
    if output.page_count()? as usize != layout.page_ranges.len()
        || output.trailer()?.get_dict("Info")?.is_some()
    {
        return Err(review("Unexpected output metadata or page count."));
    }
    let mut actual = Vec::new();
    for index in 0..output.page_count()? {
        let page = output.load_page(index)?;
        actual.extend(
            glyphs(&page, index as usize, None)?
                .into_iter()
                .filter(|g| !g.ch.is_whitespace()),
        );
        if let Some(rects) = regions.get(&(index as usize)) {
            for rect in rects {
                let middle = Rect::new(
                    (rect.x0 + rect.x1) / 2.0,
                    (rect.y0 + rect.y1) / 2.0,
                    (rect.x0 + rect.x1) / 2.0 + 0.5,
                    (rect.y0 + rect.y1) / 2.0 + 0.5,
                );
                if region_pixels(&page, middle)?
                    .iter()
                    .any(|&pixel| pixel != 0)
                {
                    return Err(review("Rendered redaction is not black."));
                }
            }
        }
    }
    if actual.len() != remaining.len()
        || !actual.iter().zip(&remaining).all(|(a, b)| {
            a.page == b.page
                && a.ch == b.ch
                && coordinates(a.rect)
                    .into_iter()
                    .zip(coordinates(b.rect))
                    .all(|(x, y)| (x - y).abs() <= 0.02)
        })
    {
        return Err(review(
            "Output text removal or preservation could not be verified.",
        ));
    }
    Ok(bytes)
}

fn optional_text(dict: &Dictionary, key: &[u8]) -> Result<String> {
    dict.get(key)
        .ok()
        .map(decode_text_string)
        .transpose()
        .map(|v| v.unwrap_or_default())
        .map_err(Into::into)
}

fn flag(dict: &Dictionary, key: &[u8]) -> Result<i64> {
    Ok(dict
        .get(key)
        .ok()
        .map(Object::as_i64)
        .transpose()?
        .unwrap_or(0))
}

fn form_fields(doc: &Document) -> Result<BTreeMap<String, FormField>> {
    let root = doc.catalog()?;
    let form = dictionary(doc, root.get(b"AcroForm")?)?;
    if form.has(b"XFA") || root.has(b"OpenAction") || root.has(b"AA") || root.has(b"Names") {
        return Err(review("Unsupported interactive PDF objects."));
    }
    let mut reference_map = BTreeMap::<ObjectId, (&Dictionary, String, ObjectId)>::new();
    let mut names = BTreeSet::new();
    for object in form.get(b"Fields")?.as_array()? {
        let id = object.as_reference()?;
        let field = doc.get_dictionary(id)?;
        let name = optional_text(field, b"T")?;
        if name.is_empty() || !names.insert(name.clone()) {
            return Err(field_error("Ambiguous AcroForm field ID.", &name));
        }
        if field.get(b"FT")?.as_name()? != b"Tx"
            || flag(field, b"Ff")? & !1 != 0
            || [b"Parent".as_slice(), b"RV", b"AA", b"A"]
                .iter()
                .any(|k| field.has(k))
            || !optional_text(field, b"DV")?.is_empty()
        {
            return Err(field_error("Unsupported AcroForm field.", &name));
        }
        let widget = match field
            .get(b"Kids")
            .ok()
            .map(Object::as_array)
            .transpose()?
            .map(Vec::as_slice)
        {
            None | Some([]) => id,
            Some([child]) => child.as_reference()?,
            _ => return Err(field_error("Ambiguous AcroForm widget.", &name)),
        };
        if reference_map
            .insert(widget, (field, name.clone(), id))
            .is_some()
        {
            return Err(field_error("Duplicate AcroForm widget.", &name));
        }
    }
    let pages = doc.get_pages();
    if !(1..=32).contains(&pages.len()) {
        return Err(review("Unsupported PDF page count."));
    }
    let mut fields = BTreeMap::new();
    for (page, page_id) in pages.values().enumerate() {
        let contents = doc.get_dictionary(*page_id)?;
        if contents.has(b"AA") {
            return Err(review("Unsupported PDF page action."));
        }
        let annotations = contents
            .get(b"Annots")
            .ok()
            .map(|v| doc.dereference(v)?.1.as_array())
            .transpose()?;
        for reference in annotations.into_iter().flatten() {
            let id = reference.as_reference()?;
            let widget = doc.get_dictionary(id)?;
            let Some((field, name, parent)) = reference_map.remove(&id) else {
                let name = optional_text(widget, b"T")?;
                return Err(field_error("Unmapped or duplicate AcroForm widget.", &name));
            };
            let value = optional_text(field, b"V")?;
            let appearance = dictionary(doc, widget.get(b"AP")?)?.get(b"N")?;
            if widget.get(b"Subtype")?.as_name()? != b"Widget"
                || (parent != id && widget.get(b"Parent")?.as_reference()? != parent)
                || (widget.has(b"T") && optional_text(widget, b"T")? != name)
                || (widget.has(b"V") && optional_text(widget, b"V")? != value)
                || !optional_text(widget, b"DV")?.is_empty()
                || [b"RV".as_slice(), b"AA", b"A"]
                    .iter()
                    .any(|k| widget.has(k))
                || flag(widget, b"F")? & (1 | 2 | 32) != 0
                || doc
                    .dereference(appearance)?
                    .1
                    .as_stream()?
                    .content
                    .is_empty()
            {
                return Err(field_error(
                    "Inconsistent AcroForm value or appearance.",
                    &name,
                ));
            }
            let points: [f32; 4] = widget
                .get(b"Rect")?
                .as_array()?
                .iter()
                .map(Object::as_float)
                .collect::<std::result::Result<Vec<_>, _>>()?
                .try_into()
                .map_err(|_| field_error("Invalid widget coordinates.", &name))?;
            if !points.iter().all(|p| p.is_finite())
                || points[0] >= points[2]
                || points[1] >= points[3]
            {
                return Err(field_error("Invalid widget coordinates.", &name));
            }
            let label = field
                .get(b"TU")
                .ok()
                .map(decode_text_string)
                .transpose()?
                .unwrap_or_else(|| name.clone());
            fields.insert(
                name,
                FormField {
                    label,
                    page,
                    rect: points,
                    read_only: flag(field, b"Ff")? & 1 != 0,
                    value,
                },
            );
        }
    }
    if let Some((_, name, _)) = reference_map.values().next() {
        return Err(field_error(
            "AcroForm field has no matching page widget.",
            name,
        ));
    }
    if fields.is_empty() {
        return Err(review("No AcroForm fields."));
    }
    Ok(fields)
}

pub fn inspect_form_bytes(data: &[u8]) -> Result<FormDocument> {
    Ok(FormDocument {
        sha256: digest(data),
        fields: form_fields(&read_structure(data)?)?,
    })
}

pub fn inspect_form(source: &Path) -> Result<FormDocument> {
    inspect_form_bytes(&fs::read(source)?)
}

pub fn fill_form_bytes(
    data: &[u8],
    sha256: &str,
    values: &BTreeMap<String, String>,
) -> Result<Vec<u8>> {
    let original = inspect_form_bytes(data)?;
    if original.sha256 != sha256
        || original
            .fields
            .values()
            .any(|field| !field.value.is_empty())
    {
        return Err(review("Unbound original or non-empty AcroForm."));
    }
    for (id, value) in values {
        if original.fields.get(id).is_none_or(|f| f.read_only)
            || value.trim().is_empty()
            || value.chars().any(char::is_control)
        {
            return Err(field_error("Unapproved or invalid AcroForm value.", id));
        }
    }
    let mut pdf = open(data)?;
    let mut regions = BTreeMap::new();
    for index in 0..pdf.page_count()? {
        let page = pdf.load_pdf_page(index)?;
        for mut widget in page.widgets() {
            let id = widget.name()?.ok_or_else(|| review("No widget ID."))?;
            if let Some(value) = values.get(&id) {
                if !widget.set_value(&mut pdf, value, true)? {
                    return Err(field_error("MuPDF declined the field value.", &id));
                }
                widget.update()?;
            }
            if regions
                .insert(id.clone(), (index, widget.annotation().bounds()?))
                .is_some()
            {
                return Err(field_error("Duplicate widget on page.", &id));
            }
        }
    }
    let bytes = write_pdf(&pdf)?;
    let exported = inspect_form_bytes(&bytes)?;
    if exported.fields.len() != original.fields.len() || regions.len() != original.fields.len() {
        return Err(review("AcroForm field set changed."));
    }
    let before = open(data)?;
    let mut rendered = open(&bytes)?;
    rendered.bake(false, true)?;
    for (id, mut field) in original.fields {
        field.value = values.get(&id).cloned().unwrap_or_default();
        if exported.fields.get(&id) != Some(&field) {
            return Err(field_error(
                "Exported AcroForm value or field changed.",
                &id,
            ));
        }
        let &(index, bounds) = regions
            .get(&id)
            .ok_or_else(|| field_error("Widget is missing.", &id))?;
        let page = rendered.load_page(index)?;
        let visible: Vec<_> = glyphs(&page, index as usize, Some(bounds))?;
        if visible.iter().map(|g| g.ch).collect::<String>().trim() != field.value {
            return Err(field_error(
                "Visible text does not match the AcroForm value.",
                &id,
            ));
        }
        if let Some(ink) = visible
            .iter()
            .filter(|g| !g.ch.is_whitespace())
            .map(|g| g.rect)
            .reduce(|a, b| a.r#union(&b))
        {
            let prior = region_pixels(&before.load_page(index)?, ink)?;
            let after = region_pixels(&page, ink)?;
            if !after
                .iter()
                .zip(prior)
                .any(|(new, old)| u16::from(*new) + 15 < u16::from(old))
            {
                return Err(field_error(
                    "AcroForm value is invisible in the rendered output.",
                    &id,
                ));
            }
        }
    }
    Ok(bytes)
}

fn write_new(source: &Path, original: &[u8], target: &Path, bytes: &[u8]) -> Result<()> {
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut stage = tempfile::NamedTempFile::new_in(parent)?;
    stage.write_all(bytes)?;
    stage.as_file().sync_all()?;
    if fs::read(source)? != original {
        return Err(review("Original changed during export."));
    }
    stage.persist_noclobber(target)?;
    Ok(())
}

pub fn redact(source: &Path, target: &Path, sha256: &str, spans: &[Span]) -> Result<()> {
    let original = fs::read(source)?;
    write_new(
        source,
        &original,
        target,
        &redact_bytes(&original, sha256, spans)?,
    )
}

pub fn fill_form(
    source: &Path,
    target: &Path,
    sha256: &str,
    values: &BTreeMap<String, String>,
) -> Result<()> {
    let original = fs::read(source)?;
    write_new(
        source,
        &original,
        target,
        &fill_form_bytes(&original, sha256, values)?,
    )
}
