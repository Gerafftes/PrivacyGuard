use std::collections::BTreeMap;
use web_sys::{File, FormData, HtmlTextAreaElement};

use super::*;

pub(super) struct Draft {
    file: File,
    mode: Mode,
    inspected: Option<Inspection>,
    terms: String,
    fields: BTreeMap<String, String>,
}

#[derive(Deserialize)]
struct Inspection {
    sha256: String,
    text: Option<String>,
    fields: Option<Vec<Field>>,
    #[serde(default)]
    local_model: bool,
}

#[derive(Deserialize)]
struct Field {
    id: String,
    label: String,
    page: usize,
    read_only: bool,
}

pub(super) fn choose(app: &Shared, mode: &str) -> bool {
    if app.borrow().busy {
        return false;
    }
    let file = document()
        .ok()
        .and_then(|doc| doc.get_element_by_id("pdf-file"))
        .and_then(|el| el.dyn_into::<HtmlInputElement>().ok())
        .and_then(|input| input.files())
        .and_then(|files| files.get(0));
    let Some(file) = file else {
        app.borrow_mut().error = Some("Wähle zuerst eine PDF-Datei.".to_owned());
        draw(app);
        return false;
    };
    app.borrow_mut().import = Some(Draft {
        file,
        mode: if mode == "redact" {
            Mode::Redact
        } else {
            Mode::FillForm
        },
        inspected: None,
        terms: String::new(),
        fields: BTreeMap::new(),
    });
    true
}

pub(super) fn edit(app: &Shared, event: &Event) {
    let Some(target) = event
        .target()
        .and_then(|target| target.dyn_into::<Element>().ok())
    else {
        return;
    };
    let mut state = app.borrow_mut();
    if state.busy {
        return;
    }
    let Some(draft) = &mut state.import else {
        return;
    };
    if target.id() == "pdf-terms" {
        if let Ok(textarea) = target.dyn_into::<HtmlTextAreaElement>() {
            draft.terms = textarea.value();
        }
    } else if let Some(id) = target.get_attribute("data-pdf-field")
        && let Ok(input) = target.dyn_into::<HtmlInputElement>()
    {
        draft.fields.insert(id, input.value());
    }
}

pub(super) fn render(root: &Element, app: &App) -> std::result::Result<(), JsValue> {
    let section = element(root, "section", "")?;
    element(&section, "h2", "PDF importieren")?;
    if app.imported {
        element(
            &section,
            "p",
            "PDF registriert. Starte den Auftrag unter Dokumente.",
        )?
        .set_attribute("role", "status")?;
    }
    if let Some(draft) = &app.import
        && let Some(inspection) = &draft.inspected
    {
        if let Some(text) = &inspection.text {
            element(&section, "h3", "Originaltext")?;
            let original = element(&section, "p", text)?;
            original.set_class_name("paper import-text");
            original.set_attribute("tabindex", "0")?;
            original.set_attribute("aria-label", "Originaltext")?;
            element(&section, "label", "Begriffe schwärzen")?.set_attribute("for", "pdf-terms")?;
            element(
                &section,
                "p",
                "Ein exakter Begriff pro Zeile. Alle Vorkommen werden geschwärzt.",
            )?
            .set_attribute("id", "pdf-terms-help")?;
            let textarea: HtmlTextAreaElement = element(&section, "textarea", "")?.dyn_into()?;
            textarea.set_id("pdf-terms");
            textarea.set_attribute("aria-describedby", "pdf-terms-help")?;
            textarea.set_rows(4);
            textarea.set_value(&draft.terms);
            textarea.set_read_only(app.busy);
        }
        if let Some(fields) = &inspection.fields {
            element(
                &section,
                "p",
                "Nur die eingegebenen Werte werden übernommen.",
            )?;
            for (index, field) in fields.iter().enumerate() {
                let row = element(&section, "div", "")?;
                row.set_class_name("row");
                let id = format!("pdf-field-{index}");
                let label = format!("{} · Seite {} · {}", field.label, field.page + 1, field.id);
                if field.read_only {
                    element(&row, "p", &format!("{label} · Schreibgeschützt"))?;
                    continue;
                }
                element(&row, "label", &label)?.set_attribute("for", &id)?;
                let input: HtmlInputElement = element(&row, "input", "")?.dyn_into()?;
                input.set_id(&id);
                input.set_attribute("data-pdf-field", &field.id)?;
                input.set_attribute("autocomplete", "off")?;
                input.set_max_length(512);
                input.set_read_only(app.busy);
                if let Some(value) = draft.fields.get(&field.id) {
                    input.set_value(value);
                }
            }
        }
        let actions = element(&section, "div", "")?;
        actions.set_class_name("actions");
        if inspection.local_model {
            button(
                &actions,
                "Für lokalen Modelllauf registrieren",
                "register-pdf",
                "model",
                app.busy,
            )?
            .set_class_name("primary");
        }
        let manual = button(
            &actions,
            "Bearbeitung bestätigen und registrieren",
            "register-pdf",
            "",
            app.busy,
        )?;
        if !inspection.local_model {
            manual.set_class_name("primary");
        }
        button(&actions, "Import abbrechen", "cancel-import", "", app.busy)?;
    } else {
        element(&section, "label", "PDF-Datei")?.set_attribute("for", "pdf-file")?;
        let input = element(&section, "input", "")?;
        input.set_attribute("id", "pdf-file")?;
        input.set_attribute("type", "file")?;
        input.set_attribute("accept", ".pdf,application/pdf")?;
        if app.busy {
            input.set_attribute("disabled", "")?;
        }
        let actions = element(&section, "div", "")?;
        actions.set_class_name("actions");
        button(
            &actions,
            "Text-PDF öffnen",
            "inspect-pdf",
            "redact",
            app.busy,
        )?;
        button(
            &actions,
            "AcroForm öffnen",
            "inspect-pdf",
            "fill_form",
            app.busy,
        )?;
    }
    Ok(())
}

pub(super) async fn inspect(app: &Shared, token: &str) -> Result<()> {
    let (mode, file) = {
        let state = app.borrow();
        let draft = state
            .import
            .as_ref()
            .ok_or_else(|| "pdf_unsupported".to_owned())?;
        (draft.mode, draft.file.clone())
    };
    if file.size() > (4 * 1024 * 1024) as f64 {
        return Err("pdf_import_too_large".to_owned());
    }
    let route = match mode {
        Mode::Redact => "/inspect/redact",
        Mode::FillForm => "/inspect/fill_form",
    };
    let inspection =
        payload(post_body(route, Some(token), Some("application/pdf"), file.as_ref()).await?)
            .await?;
    if let Some(draft) = &mut app.borrow_mut().import {
        draft.inspected = Some(inspection);
    }
    Ok(())
}

pub(super) async fn register(app: &Shared, token: &str, use_model: bool) -> Result<()> {
    let (body, file) = {
        let state = app.borrow();
        let draft = state
            .import
            .as_ref()
            .ok_or_else(|| "pdf_unsupported".to_owned())?;
        let inspection = draft
            .inspected
            .as_ref()
            .ok_or_else(|| "pdf_unsupported".to_owned())?;
        let edits = match (draft.mode, use_model) {
            (Mode::Redact, true) => json!({"mode":"model_redact"}),
            (Mode::FillForm, true) => json!({"mode":"model_fill_form"}),
            (Mode::Redact, false) => {
                let terms: Vec<_> = draft
                    .terms
                    .lines()
                    .filter(|term| !term.trim().is_empty())
                    .collect();
                json!({"mode":draft.mode,"terms":terms})
            }
            (Mode::FillForm, false) => {
                let values: BTreeMap<_, _> = draft
                    .fields
                    .iter()
                    .filter(|(_, value)| !value.trim().is_empty())
                    .collect();
                json!({"mode":draft.mode,"values":values})
            }
        };
        (
            json!({"sha256":inspection.sha256,"edits":edits}),
            draft.file.clone(),
        )
    };
    let form = FormData::new().map_err(net)?;
    form.append_with_blob_and_filename("pdf", &file, "document.pdf")
        .map_err(net)?;
    form.append_with_str("review", &body.to_string())
        .map_err(net)?;
    #[derive(Deserialize)]
    struct Registration {
        document_id: String,
    }
    let result: Registration =
        payload(post_body("/import", Some(token), None, form.as_ref()).await?).await?;
    lists(app, token).await?;
    let mut state = app.borrow_mut();
    if !state
        .documents
        .iter()
        .any(|document| document.document_id == result.document_id)
    {
        return Err("document_unavailable".to_owned());
    }
    state.import = None;
    state.imported = true;
    Ok(())
}
