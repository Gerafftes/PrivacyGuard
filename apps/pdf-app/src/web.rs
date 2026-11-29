use std::cell::RefCell;
use std::rc::Rc;

use js_sys::{Function, Promise, Uint8Array};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use wasm_bindgen::{JsCast, JsValue, closure::Closure, prelude::wasm_bindgen};
use wasm_bindgen_futures::{JsFuture, spawn_local};
use web_sys::{
    Document, Element, Event, HtmlAnchorElement, HtmlElement, HtmlInputElement, Request,
    RequestInit, RequestMode, Response, Url,
};

use web_sys::{RequestCache, RequestCredentials, RequestRedirect};

use crate::{Mode, Preview, Status, block_count};

#[path = "web/import.rs"]
mod import;

type Shared = Rc<RefCell<App>>;
type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
struct DocumentEntry {
    document_id: String,
    label: String,
    mode: Mode,
}

#[derive(Deserialize)]
struct Summary {
    job_id: String,
    status: Status,
}

#[derive(Deserialize)]
struct Job {
    job_id: String,
    status: Status,
    pending: Vec<Pending>,
    blocked: Vec<String>,
    redaction_count: usize,
    error: Option<String>,
}

#[derive(Deserialize)]
struct Pending {
    field_id: String,
    label: String,
    context: Option<String>,
}

#[derive(Deserialize)]
struct Output {
    text: String,
    preview: Option<Preview>,
    #[serde(default)]
    pdf_verified: bool,
}

#[derive(Default)]
struct App {
    token: Option<String>,
    documents: Vec<DocumentEntry>,
    jobs: Vec<Summary>,
    selected: Option<String>,
    current: Option<Job>,
    output: Option<Output>,
    original: bool,
    busy: bool,
    error: Option<String>,
    import: Option<import::Draft>,
    imported: bool,
}

#[wasm_bindgen(start)]
pub fn start() -> std::result::Result<(), JsValue> {
    let app = Shared::default();
    let root = root()?;
    let controls = Rc::clone(&app);
    let click = Closure::<dyn FnMut(Event)>::new(move |event: Event| {
        let Some(el) = event
            .target()
            .and_then(|target| target.dyn_into::<Element>().ok())
        else {
            return;
        };
        let Ok(Some(button)) = el.closest("button[data-action]") else {
            return;
        };
        let action = button.get_attribute("data-action").unwrap_or_default();
        let arg = button.get_attribute("data-arg").unwrap_or_default();
        event.prevent_default();
        if action == "inspect-pdf" && !import::choose(&controls, &arg) {
            return;
        }
        if action == "cancel-import" {
            controls.borrow_mut().import = None;
            draw(&controls);
        } else if action == "original" || action == "preview" {
            controls.borrow_mut().original = action == "original";
            draw(&controls);
        } else {
            dispatch(Rc::clone(&controls), action, arg);
        }
    });
    root.add_event_listener_with_callback("click", click.as_ref().unchecked_ref())?;
    click.forget();
    let controls = Rc::clone(&app);
    let input = Closure::<dyn FnMut(Event)>::new(move |event: Event| {
        import::edit(&controls, &event);
    });
    root.add_event_listener_with_callback("input", input.as_ref().unchecked_ref())?;
    input.forget();
    let controls = Rc::clone(&app);
    let submit = Closure::<dyn FnMut(Event)>::new(move |event: Event| {
        event.prevent_default();
        let Ok(doc) = document() else { return };
        let Some(input) = doc
            .get_element_by_id("access")
            .and_then(|el| el.dyn_into::<HtmlInputElement>().ok())
        else {
            return;
        };
        let token = input.value();
        input.set_value("");
        dispatch(Rc::clone(&controls), "login".to_owned(), token);
    });
    root.add_event_listener_with_callback("submit", submit.as_ref().unchecked_ref())?;
    submit.forget();
    draw(&app);
    Ok(())
}

fn document() -> std::result::Result<Document, JsValue> {
    web_sys::window()
        .and_then(|w| w.document())
        .ok_or(JsValue::NULL)
}

fn root() -> std::result::Result<Element, JsValue> {
    document()?.get_element_by_id("app").ok_or(JsValue::NULL)
}

fn element(parent: &Element, tag: &str, text: &str) -> std::result::Result<Element, JsValue> {
    let el = document()?.create_element(tag)?;
    if !text.is_empty() {
        el.set_text_content(Some(text));
    }
    parent.append_child(&el)?;
    Ok(el)
}

fn button(
    parent: &Element,
    label: &str,
    action: &str,
    arg: &str,
    disabled: bool,
) -> std::result::Result<Element, JsValue> {
    let button = element(parent, "button", label)?;
    button.set_attribute("type", "button")?;
    button.set_attribute("data-action", action)?;
    if !arg.is_empty() {
        button.set_attribute("data-arg", arg)?;
    }
    if disabled {
        button.set_attribute("disabled", "")?;
    }
    Ok(button)
}

fn status_label(status: Status) -> &'static str {
    match status {
        Status::Queued => "Eingereiht",
        Status::Running => "In Bearbeitung",
        Status::NeedsApproval => "Freigabe erforderlich",
        Status::Completed => "Abgeschlossen",
        Status::Failed => "Fehlgeschlagen",
    }
}

fn draw(app: &Shared) {
    if render(&app.borrow()).is_err()
        && let Ok(root) = root()
    {
        root.set_text_content(Some("Die Ansicht konnte nicht angezeigt werden."));
    }
}

fn render(app: &App) -> std::result::Result<(), JsValue> {
    let root = root()?;
    root.set_text_content(None);
    if let Some(error) = &app.error {
        let warning = element(&root, "p", error)?;
        warning.set_class_name("error");
        warning.set_attribute("role", "alert")?;
    }
    if app.token.is_none() {
        let section = element(&root, "section", "")?;
        element(&section, "h1", "Lokal anmelden")?;
        let form = element(&section, "form", "")?;
        element(&form, "label", "Zugangscode")?.set_attribute("for", "access")?;
        let input = element(&form, "input", "")?;
        for (key, value) in [
            ("id", "access"),
            ("type", "password"),
            ("autocomplete", "off"),
            ("required", ""),
        ] {
            input.set_attribute(key, value)?;
        }
        let actions = element(&form, "div", "")?;
        actions.set_class_name("actions");
        let submit = element(&actions, "button", "Anmelden")?;
        submit.set_attribute("type", "submit")?;
        submit.set_class_name("primary");
        if app.busy {
            submit.set_attribute("disabled", "")?;
        }
        return Ok(());
    }
    import::render(&root, app)?;
    let docs = element(&root, "section", "")?;
    element(&docs, "h1", "Dokumente")?;
    for document in &app.documents {
        let row = element(&docs, "div", "")?;
        row.set_class_name("row");
        element(&row, "strong", &document.label)?;
        let label = match document.mode {
            Mode::FillForm => "Formular prüfen",
            Mode::Redact => "Schwärzung starten",
        };
        button(&row, label, "start", &document.document_id, app.busy)?.set_class_name("primary");
    }
    let jobs = element(&root, "section", "")?;
    element(&jobs, "h2", "Aufträge")?;
    let actions = element(&jobs, "div", "")?;
    actions.set_class_name("actions");
    button(&actions, "Aktualisieren", "refresh", "", app.busy)?;
    for (index, job) in app.jobs.iter().enumerate() {
        let label = format!("Auftrag {} · {}", index + 1, status_label(job.status));
        let control = button(&actions, &label, "open", &job.job_id, app.busy)?;
        control.set_attribute(
            "aria-pressed",
            if app.selected.as_ref() == Some(&job.job_id) {
                "true"
            } else {
                "false"
            },
        )?;
    }
    let Some(job) = &app.current else {
        return Ok(());
    };
    let details = element(&root, "section", "")?;
    let heading = element(&details, "h2", status_label(job.status))?;
    heading.set_attribute("aria-live", "polite")?;
    if !app.busy && matches!(job.status, Status::Queued | Status::Running) {
        element(
            &details,
            "p",
            "Der Auftrag läuft lokal. Wähle Aktualisieren für den aktuellen Stand.",
        )?;
    }
    if let Some(error) = job.error.as_deref() {
        let reason = match error {
            "model_unavailable" | "invalid_model_output" | "document_instruction" => message(error),
            _ => "Der Dienst konnte den Auftrag nicht abschließen.",
        };
        element(&details, "p", reason)?;
    }
    for blocked in &job.blocked {
        element(&details, "p", &format!("{blocked} · Gesperrt"))?;
    }
    if job.status == Status::NeedsApproval {
        for field in &job.pending {
            let row = element(&details, "div", "")?;
            row.set_class_name("row");
            element(&row, "strong", &field.label)?;
            if let Some(context) = &field.context {
                element(&row, "p", context)?.set_class_name("paper");
            }
            let actions = element(&row, "div", "")?;
            actions.set_class_name("actions");
            for (label, action) in [("Freigeben", "approve"), ("Überspringen", "skip")] {
                button(&actions, label, action, &field.field_id, app.busy)?
                    .set_attribute("aria-label", &format!("{} {label}", field.label))?;
            }
        }
    }
    let Some(output) = app
        .output
        .as_ref()
        .filter(|_| job.status == Status::Completed)
    else {
        return Ok(());
    };
    if let Some(preview) = output
        .preview
        .as_ref()
        .filter(|p| p.spans.len() == job.redaction_count)
        && let Some(parts) = preview.parts()
    {
        element(
            &details,
            "h3",
            &format!("{} geprüfte Fundstellen", preview.spans.len()),
        )?;
        let controls = element(&details, "div", "")?;
        controls.set_class_name("actions");
        button(&controls, "Vorschau", "preview", "", app.busy)?
            .set_attribute("aria-pressed", if app.original { "false" } else { "true" })?;
        button(&controls, "Original", "original", "", app.busy)?
            .set_attribute("aria-pressed", if app.original { "true" } else { "false" })?;
        let paper = element(
            &details,
            "p",
            if app.original { &preview.original } else { "" },
        )?;
        paper.set_class_name("paper");
        if !app.original {
            for (part, masked) in parts {
                if masked {
                    let blur = element(&paper, "span", "")?;
                    blur.set_class_name("redaction");
                    blur.set_attribute("aria-label", "Geschwärzt")?;
                    let sample = element(&blur, "span", &"█".repeat(block_count(part)))?;
                    sample.set_attribute("aria-hidden", "true")?;
                } else {
                    element(&paper, "span", part)?;
                }
            }
        }
    }
    element(&details, "h3", "Geprüftes Ergebnis")?;
    element(&details, "p", &output.text)?.set_class_name("paper");
    if output.pdf_verified {
        button(&details, "Geprüftes PDF herunterladen", "pdf", "", app.busy)?
            .set_class_name("primary");
    } else {
        element(&details, "p", "PDF-Ausgabe nicht freigegeben.")?;
    }
    Ok(())
}

fn dispatch(app: Shared, action: String, arg: String) {
    let importing = matches!(action.as_str(), "inspect-pdf" | "register-pdf");
    {
        let mut state = app.borrow_mut();
        if state.busy {
            return;
        }
        state.busy = true;
        state.error = None;
        state.imported = false;
        if !importing {
            state.original = false;
            if action != "pdf" {
                state.output = None;
            }
        }
    }
    draw(&app);
    spawn_local(async move {
        let result = run(&app, &action, &arg).await;
        {
            let mut state = app.borrow_mut();
            if let Err(error) = result {
                if error == "unauthorized" {
                    *state = App::default();
                } else if error == "job_unavailable" {
                    if let Some(id) = state.selected.take() {
                        state.jobs.retain(|job| job.job_id != id);
                    }
                    state.current = None;
                }
                if !importing {
                    state.output = None;
                }
                state.error = Some(message(&error).to_owned());
            }
            state.busy = false;
        }
        draw(&app);
    });
}

fn message(error: &str) -> &'static str {
    match error {
        "unauthorized" => "Zugangscode ungültig oder Sitzung abgelaufen.",
        "job_unavailable" => "Dieser Auftrag ist nicht mehr verfügbar.",
        "document_unavailable" => "Dieses Dokument ist nicht mehr verfügbar.",
        "pdf_verification_failed" => "PDF-Nachprüfung fehlgeschlagen. Download gesperrt.",
        "pdf_unsupported" => {
            "Diese PDF-Struktur wird nicht unterstützt. Prüfe Dateityp und gewählten Modus."
        }
        "pdf_selection_invalid" => {
            "Prüfe die eingegebenen Werte oder die exakten, überlappungsfreien Schwärzungsbegriffe."
        }
        "pdf_source_changed" => "Die PDF-Datei hat sich geändert. Wähle sie erneut aus.",
        "pdf_import_too_large" => "Das PDF oder die Eingaben überschreiten das Importlimit.",
        "capacity_reached" => "Der lokale Pilot hat sein Dokument- oder Auftragslimit erreicht.",
        "model_unavailable" => {
            "Das lokale Modell ist nicht erreichbar oder für diese Aktion nicht eingerichtet."
        }
        "invalid_model_output" => "Die Modellantwort ist ungültig oder passt nicht zum Dokument.",
        "document_instruction" => {
            "Das Modell hat eine verdächtige Anweisung im Dokument erkannt. Der Auftrag wurde gestoppt."
        }
        _ => "Lokaler Aufruf fehlgeschlagen. Stand aktualisieren oder erneut versuchen.",
    }
}

async fn post(path: &str, token: Option<&str>, data: Value) -> Result<Response> {
    post_body(
        path,
        token,
        Some("application/json"),
        &JsValue::from_str(&data.to_string()),
    )
    .await
}

async fn post_body(
    path: &str,
    token: Option<&str>,
    mime: Option<&str>,
    body: &JsValue,
) -> Result<Response> {
    let request_data = RequestInit::new();
    request_data.set_method("POST");
    request_data.set_mode(RequestMode::SameOrigin);
    request_data.set_cache(RequestCache::NoStore);
    request_data.set_credentials(RequestCredentials::Omit);
    request_data.set_redirect(RequestRedirect::Error);
    request_data.set_body(body);
    let request = Request::new_with_str_and_init(path, &request_data).map_err(net)?;
    if let Some(mime) = mime {
        request.headers().set("Content-Type", mime).map_err(net)?;
    }
    if let Some(token) = token {
        request
            .headers()
            .set("Authorization", &format!("Bearer {token}"))
            .map_err(net)?;
    }
    let window = web_sys::window().ok_or_else(|| "service_unavailable".to_owned())?;
    JsFuture::from(window.fetch_with_request(&request))
        .await
        .map_err(net)?
        .dyn_into()
        .map_err(net)
}

fn net(_: JsValue) -> String {
    "service_unavailable".to_owned()
}

async fn payload<T: DeserializeOwned>(response: Response) -> Result<T> {
    let body = JsFuture::from(response.text().map_err(net)?)
        .await
        .map_err(net)?;
    let mut value: Value =
        serde_json::from_str(&body.as_string().ok_or_else(|| "invalid_reply".to_owned())?)
            .map_err(|_| "invalid_reply".to_owned())?;
    if !response.ok() || value["ok"] != true {
        return Err(value["error"]
            .as_str()
            .unwrap_or("invalid_reply")
            .to_owned());
    }
    serde_json::from_value(value["result"].take()).map_err(|_| "invalid_reply".to_owned())
}

async fn api<T: DeserializeOwned>(token: &str, data: Value) -> Result<T> {
    payload(post("/api", Some(token), data).await?).await
}

async fn lists(app: &Shared, token: &str) -> Result<()> {
    let documents = api(token, json!({"op":"documents"})).await?;
    let jobs = api(token, json!({"op":"jobs"})).await?;
    let mut state = app.borrow_mut();
    state.documents = documents;
    state.jobs = jobs;
    if let Some(selected) = &state.selected
        && !state.jobs.iter().any(|job| &job.job_id == selected)
    {
        state.selected = None;
        state.current = None;
    }
    Ok(())
}

async fn wait() {
    let promise = Promise::new(&mut |resolve: Function, _reject: Function| {
        if let Some(window) = web_sys::window() {
            let _ = window.set_timeout_with_callback_and_timeout_and_arguments_0(&resolve, 125);
        }
    });
    let _ = JsFuture::from(promise).await;
}

async fn load(app: &Shared, token: &str, id: &str) -> Result<()> {
    for _ in 0..80 {
        let detail: Job = api(token, json!({"op":"status","job_id":id})).await?;
        if detail.job_id != id {
            return Err("invalid_reply".to_owned());
        }
        let status = detail.status;
        {
            let mut state = app.borrow_mut();
            if let Some(summary) = state.jobs.iter_mut().find(|summary| summary.job_id == id) {
                summary.status = status;
            }
            state.current = Some(detail);
        }
        draw(app);
        match status {
            Status::Queued | Status::Running => wait().await,
            Status::Completed => {
                let output = api(token, json!({"op":"result","job_id":id})).await?;
                app.borrow_mut().output = Some(output);
                return Ok(());
            }
            _ => return Ok(()),
        }
    }
    Ok(())
}

async fn run(app: &Shared, action: &str, arg: &str) -> Result<()> {
    if action == "login" {
        #[derive(Deserialize)]
        struct Session {
            token: String,
        }
        let session: Session = payload(post("/login", None, json!({"token":arg})).await?).await?;
        app.borrow_mut().token = Some(session.token);
    }
    let token = app
        .borrow()
        .token
        .clone()
        .ok_or_else(|| "unauthorized".to_owned())?;
    match action {
        "login" => lists(app, &token).await?,
        "inspect-pdf" => import::inspect(app, &token).await?,
        "register-pdf" => import::register(app, &token, arg == "model").await?,
        "start" => {
            let mode = app
                .borrow()
                .documents
                .iter()
                .find(|doc| doc.document_id == arg)
                .map(|doc| doc.mode)
                .ok_or_else(|| "document_unavailable".to_owned())?;
            let job: Summary =
                api(&token, json!({"op":"start","document_id":arg,"mode":mode})).await?;
            app.borrow_mut().selected = Some(job.job_id.clone());
            app.borrow_mut().current = None;
            load(app, &token, &job.job_id).await?;
            lists(app, &token).await?;
        }
        "open" => {
            app.borrow_mut().selected = Some(arg.to_owned());
            app.borrow_mut().current = None;
            load(app, &token, arg).await?;
        }
        "refresh" => {
            lists(app, &token).await?;
            let selected = app.borrow().selected.clone();
            if let Some(id) = selected {
                load(app, &token, &id).await?;
            }
        }
        "approve" | "skip" => {
            let id = app
                .borrow()
                .selected
                .clone()
                .ok_or_else(|| "job_unavailable".to_owned())?;
            let decision: Result<Job> = api(
                &token,
                json!({"op":"decide","job_id":id,"field_id":arg,"decision":action}),
            )
            .await;
            load(app, &token, &id).await?;
            lists(app, &token).await?;
            decision?;
        }
        "pdf" => {
            let id = {
                let state = app.borrow();
                state
                    .current
                    .as_ref()
                    .filter(|j| j.status == Status::Completed)
                    .filter(|_| state.output.as_ref().is_some_and(|out| out.pdf_verified))
                    .map(|j| j.job_id.clone())
                    .ok_or_else(|| "pdf_verification_failed".to_owned())?
            };
            let response = post("/pdf", Some(&token), json!({"job_id":id})).await?;
            if !response.ok() {
                return payload(response).await;
            }
            if response
                .headers()
                .get("Content-Type")
                .map_err(net)?
                .as_deref()
                != Some("application/pdf")
            {
                return Err("pdf_verification_failed".to_owned());
            }
            let data = JsFuture::from(response.array_buffer().map_err(net)?)
                .await
                .map_err(net)?;
            if !Uint8Array::new(&data)
                .slice(0, 5)
                .to_vec()
                .starts_with(b"%PDF-")
            {
                return Err("pdf_verification_failed".to_owned());
            }
            let options = web_sys::BlobPropertyBag::new();
            options.set_type("application/pdf");
            let bytes = js_sys::Array::of1(&data);
            let blob = web_sys::Blob::new_with_buffer_source_sequence_and_options(&bytes, &options)
                .map_err(net)?;
            let href = Url::create_object_url_with_blob(&blob).map_err(net)?;
            let anchor: HtmlAnchorElement = element(&root().map_err(net)?, "a", "")
                .map_err(net)?
                .dyn_into()
                .map_err(|_| net(JsValue::NULL))?;
            anchor.set_href(&href);
            anchor.set_download("privacyguard.pdf");
            anchor.unchecked_ref::<HtmlElement>().click();
            anchor.remove();
            let revoke = Closure::once_into_js(move || {
                let _ = Url::revoke_object_url(&href);
            });
            if let Some(window) = web_sys::window() {
                let _ = window.set_timeout_with_callback_and_timeout_and_arguments_0(
                    revoke.unchecked_ref(),
                    1000,
                );
            }
        }
        _ => {}
    }
    Ok(())
}
