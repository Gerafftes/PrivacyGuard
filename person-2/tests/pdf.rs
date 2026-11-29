#![cfg(feature = "pdf")]

use std::collections::BTreeMap;

use mupdf::{TextPageFlags, pdf::PdfDocument};
use privacyguard_person2::{Span, pdf};
use serde_json::Value;

const FORM: &[u8] = include_bytes!("../fixtures/D2-34-original.pdf");
const TEXT: &[u8] = include_bytes!("../fixtures/D2-36-original.pdf");
const D2: &str = include_str!("../fixtures/d2.json");

fn d2() -> Value {
    serde_json::from_str(D2).unwrap()
}

fn exact_spans(text: &str) -> Vec<Span> {
    d2()["cases"][1]["expected"]["redactions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| {
            let needle = item["text"].as_str().unwrap();
            let occurrences: Vec<_> = text.match_indices(needle).collect();
            assert_eq!(occurrences.len(), 1);
            let offset = occurrences[0].0;
            let start = text[..offset].chars().count();
            Span {
                start,
                end: start + needle.chars().count(),
                text: needle.to_owned(),
            }
        })
        .collect()
}

fn extract(bytes: &[u8]) -> String {
    let doc = PdfDocument::from_bytes(bytes).unwrap();
    (0..doc.page_count().unwrap())
        .map(|index| {
            doc.load_page(index)
                .unwrap()
                .to_text_page(TextPageFlags::empty())
                .unwrap()
                .to_text()
                .unwrap()
        })
        .collect()
}

#[test]
fn seven_exact_redactions_preserve_selectable_text() {
    let layout = pdf::inspect_text_bytes(TEXT).unwrap();
    let spans = exact_spans(&layout.text);
    assert_eq!(spans.len(), 7);
    let bytes = pdf::redact_bytes(TEXT, &layout.sha256, &spans).unwrap();
    let text = extract(&bytes);
    assert!(spans.iter().all(|span| !text.contains(&span.text)));
    for kept in ["01.04.2025", "Kaltmiete 1.250 EUR", "20.03.2025"] {
        assert!(text.contains(kept));
    }
    assert!(pdf::redact_bytes(TEXT, "stale", &spans).is_err());
    assert!(
        pdf::redact_bytes(TEXT, &layout.sha256, &[spans[1].clone(), spans[0].clone()]).is_err()
    );
}

#[test]
fn approved_skipped_and_mixed_adjust_only_their_exact_fields() {
    let original = pdf::inspect_form_bytes(FORM).unwrap();
    let expected = &d2()["cases"][0]["expected"];
    let defaults = expected["fills"].as_object().unwrap();
    let ask = expected["ask_confirm"].as_object().unwrap();
    for mask in 0..4 {
        let values: BTreeMap<_, _> = original
            .fields
            .iter()
            .filter_map(|(id, field)| {
                let value = defaults.get(&field.label).or_else(|| {
                    let index = ask.keys().position(|label| label == &field.label)?;
                    (mask & (1 << index) != 0).then(|| &ask[&field.label])
                })?;
                Some((id.clone(), value.as_str().unwrap().to_owned()))
            })
            .collect();
        let output = pdf::fill_form_bytes(FORM, &original.sha256, &values).unwrap();
        let reopen = pdf::inspect_form_bytes(&output).unwrap();
        for (id, field) in &reopen.fields {
            assert_eq!(field.value, values.get(id).map_or("", String::as_str));
        }
        assert!(reopen.fields["iban"].read_only);
        assert!(reopen.fields["fuehrerscheinnummer"].read_only);
    }
    for id in ["iban", "fuehrerscheinnummer", "unbekannt"] {
        assert!(
            pdf::fill_form_bytes(
                FORM,
                &original.sha256,
                &BTreeMap::from([(id.to_owned(), "Test".to_owned())])
            )
            .is_err()
        );
    }
}

#[test]
fn adapter_never_overwrites_original_or_existing_target() {
    let owner = tempfile::tempdir().unwrap();
    let source = owner.path().join("source.pdf");
    let output = owner.path().join("output.pdf");
    std::fs::write(&source, FORM).unwrap();
    let layout = pdf::inspect_form(&source).unwrap();
    let values = BTreeMap::from([("vorname".to_owned(), "Martin".to_owned())]);
    pdf::fill_form(&source, &output, &layout.sha256, &values).unwrap();
    let verified = std::fs::read(&output).unwrap();
    assert!(pdf::fill_form(&source, &output, &layout.sha256, &values).is_err());
    assert!(pdf::fill_form(&source, &source, &layout.sha256, &values).is_err());
    assert_eq!(std::fs::read(source).unwrap(), FORM);
    assert_eq!(std::fs::read(output).unwrap(), verified);
}

#[test]
fn offsets_select_the_second_of_two_identical_occurrences() {
    let input = include_bytes!("../fixtures/regression/repeated.pdf");
    let layout = pdf::inspect_text_bytes(input).unwrap();
    let value = "Hanna Muster";
    let start = layout.text[..layout.text.rfind(value).unwrap()]
        .chars()
        .count();
    let spans = [Span {
        start,
        end: start + value.chars().count(),
        text: value.to_owned(),
    }];
    let output = pdf::redact_bytes(input, &layout.sha256, &spans).unwrap();
    let text = extract(&output);
    assert!(text.contains("A: Hanna Muster"));
    assert!(text.contains("B:"));
    assert_eq!(text.matches(value).count(), 1);
}

#[test]
fn bad_redaction_geometry_and_auxiliary_objects_fail_closed() {
    let target = "Hanna Muster";
    let span = |text: &str| {
        let start = text[..text.find(target).unwrap()].chars().count();
        Span {
            start,
            end: start + target.chars().count(),
            text: target.to_owned(),
        }
    };
    let overlaps = include_bytes!("../fixtures/regression/overlapping.pdf");
    let layout = pdf::inspect_text_bytes(overlaps).unwrap();
    assert!(pdf::redact_bytes(overlaps, &layout.sha256, &[span(&layout.text)]).is_err());
    let metadata = include_bytes!("../fixtures/regression/metadata.pdf");
    let layout = pdf::inspect_text_bytes(metadata).unwrap();
    let output = pdf::redact_bytes(metadata, &layout.sha256, &[span(&layout.text)]).unwrap();
    assert!(
        !output
            .windows(target.len())
            .any(|bytes| bytes == target.as_bytes())
    );
    assert!(
        !lopdf::Document::load_mem(&output)
            .unwrap()
            .trailer
            .has(b"Info")
    );
    for input in [
        include_bytes!("../fixtures/regression/xmp.pdf").as_slice(),
        include_bytes!("../fixtures/regression/page-piece-info.pdf").as_slice(),
        include_bytes!("../fixtures/regression/font-resource.pdf").as_slice(),
    ] {
        assert!(pdf::inspect_text_bytes(input).is_err());
    }
}

#[test]
fn form_rejects_ambiguous_defaults_clipped_and_invisible_fields() {
    for input in [
        include_bytes!("../fixtures/regression/form-default.pdf").as_slice(),
        include_bytes!("../fixtures/regression/form-duplicate.pdf").as_slice(),
        include_bytes!("../fixtures/regression/form-orphan.pdf").as_slice(),
    ] {
        assert!(pdf::inspect_form_bytes(input).is_err());
    }
    for (input, value) in [
        (
            include_bytes!("../fixtures/regression/form-invisible.pdf").as_slice(),
            "Martin".to_owned(),
        ),
        (FORM, "W".repeat(120)),
    ] {
        let values = BTreeMap::from([("vorname".to_owned(), value)]);
        let err = pdf::fill_form_bytes(input, &pdf::digest(input), &values).unwrap_err();
        assert_eq!(
            err.downcast_ref::<pdf::NeedsReview>()
                .and_then(|error| error.field_id.as_deref()),
            Some("vorname"),
            "{err:?}"
        );
    }
}

#[test]
fn text_structure_rejects_unknown_procedure_set_entries() {
    use lopdf::Object;

    let mut doc = lopdf::Document::load_mem(TEXT).unwrap();
    let id = *doc.get_pages().values().next().unwrap();
    let resources = doc
        .get_dictionary(id)
        .unwrap()
        .get(b"Resources")
        .unwrap()
        .clone();
    let mut resources = doc
        .dereference(&resources)
        .unwrap()
        .1
        .as_dict()
        .unwrap()
        .clone();
    resources.set(
        "ProcSet",
        Object::Array(vec![Object::Name(b"Unsupported".to_vec())]),
    );
    doc.get_object_mut(id)
        .unwrap()
        .as_dict_mut()
        .unwrap()
        .set("Resources", resources);
    let mut input = Vec::new();
    doc.save_to(&mut input).unwrap();
    assert!(
        pdf::inspect_text_bytes(&input)
            .unwrap_err()
            .to_string()
            .contains("procedure set")
    );
}

#[test]
fn implicit_spacing_does_not_shift_text_offsets() {
    let mut doc = lopdf::Document::load_mem(TEXT).unwrap();
    let page = *doc.get_pages().values().next().unwrap();
    let source = doc.get_page_contents(page)[0];
    doc.get_object_mut(source)
        .unwrap()
        .as_stream_mut()
        .unwrap()
        .set_plain_content(
            b"BT /F1 12 Tf 1 0 0 1 46 240 Tm (A) Tj 1 0 0 1 60 240 Tm (B) Tj ET".to_vec(),
        );
    let mut input = Vec::new();
    doc.save_to(&mut input).unwrap();
    let layout = pdf::inspect_text_bytes(&input).unwrap();
    assert_eq!(layout.text, "AB");
    let span = Span {
        start: 1,
        end: 2,
        text: "B".to_owned(),
    };
    let output = pdf::redact_bytes(&input, &layout.sha256, &[span]).unwrap();
    assert_eq!(extract(&output).trim(), "A");
}

#[test]
fn rejects_oversized_acroform_during_inspection() {
    use lopdf::{Object, dictionary};

    let mut doc = lopdf::Document::load_mem(FORM).unwrap();
    let pages_id = doc
        .catalog()
        .unwrap()
        .get(b"Pages")
        .unwrap()
        .as_reference()
        .unwrap();
    let mut kids = doc
        .get_dictionary(pages_id)
        .unwrap()
        .get(b"Kids")
        .unwrap()
        .as_array()
        .unwrap()
        .clone();
    for _ in 0..32 {
        let id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 475.into()],
        });
        kids.push(Object::Reference(id));
    }
    let pages = doc.get_object_mut(pages_id).unwrap().as_dict_mut().unwrap();
    pages.set("Count", 33);
    pages.set("Kids", kids);
    let mut output = Vec::new();
    doc.save_to(&mut output).unwrap();
    let error = pdf::inspect_form_bytes(&output).unwrap_err();
    assert!(error.to_string().contains("page count"));
}
