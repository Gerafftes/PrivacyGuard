# PrivacyGuard · PDF-App

PrivacyGuard importiert Text-PDFs und leere AcroForms lokal. Das optionale S1-Modell schlägt Schwärzungen und passende Tresorwerte vor. Der Dienst bindet den Export an die registrierten Originalbytes und die erteilten Freigaben.

## Auf dem Mac starten

Die Start- und Testbefehle setzen das separate Paket mit synthetischen Prüffällen unter `apps/pdf-app/fixtures/` voraus.

Voraussetzungen sind Rust ab 1.96, das Ziel `wasm32-unknown-unknown`, `wasm-bindgen-cli` 0.2.114, Xcode Command Line Tools und der gebaute native Pilotdienst `privacyguardd`. Cargo braucht beim ersten Build Zugang zu den registrierten Abhängigkeiten oder einen befüllten Cache. Installation von WASM-Ziel und Bindings einmalig ausführen.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.114 --locked
./build.sh
```

Zuerst `privacyguardd` aus dem Backend-Stand mit `register_pdf` neu bauen. Im Paketordner starten und den absoluten Pfad zum gebauten Dienst verwenden. Siehe [Backend bauen](../../backend/README.md#mac-starten).

```sh
./start.sh /absoluter/pfad/zu/PrivacyGuard/backend/target/debug/privacyguardd
```

Die angezeigte IPv4-Loopback-Adresse öffnen. Den Zugangscode aus der angezeigten Datei in die Anmeldung eingeben. `Ctrl+C` beendet Gateway und Dienst und entfernt den privaten Laufzeitordner mit den Importkopien. Heruntergeladene Ausgaben liegen im gewählten Downloadordner. Build und normaler Betrieb verwenden weder Python noch Node.

### Mit lokalem S1 und Tresor starten

Verwende den S1-Ordner mit `privacyguard-s1-Q4_K_M.gguf`, `system-prompt.txt` und `distil/model-adapter/chat_template.jinja`. Der Prüflauf verwendet `llama-server` Build 11669 aus dem `PATH`. Das Startskript betreibt das Modell auf IPv4-Loopback und beendet es zusammen mit der App. Der Standardport ist 18766. `PRIVACYGUARD_MODEL_PORT` kann einen anderen freien lokalen Port setzen.

```sh
./start.sh /absoluter/pfad/zu/privacyguardd /absoluter/pfad/zu/s1-offline-demo ./fixtures/model/agent.example.md
```

Der dritte Parameter wählt die lokale `agent.md` mit `- Feld: Wert [auto]`, `- Feld: Wert [ask]` und `- Feld [never]`. Ohne ihn bietet S1 nur Schwärzungsvorschläge an. Für eigene Tresorwerte eine private Datei separat pflegen. Änderungen werden beim nächsten Start geladen. Ein Start mit nur dem Dienstpfad bietet den manuellen Import.

## PDF importieren

1. Unter **PDF importieren** eine Datei wählen. **Text-PDF öffnen** oder **AcroForm öffnen** zeigt Text beziehungsweise Formularfelder zur Prüfung.
2. Begriffe zeilenweise angeben oder die gewünschten Formularwerte eingeben. **Bearbeitung bestätigen und registrieren** bindet die geprüften Originalbytes und die Auswahl an eine Dokument-ID.
3. Unter **Dokumente** den Auftrag starten. **Geprüftes PDF herunterladen** erscheint nach bestandener Prüfung. Für einen MCP-Start kann die Bedien-CLI die registrierte Dokument-ID mit `privacyguardctl documents` ausgeben.

Für Vorschläge nach dem Öffnen **Für lokalen Modelllauf registrieren** auswählen. Unter **Dokumente** den Auftrag starten. Freigaben zeigen bei Schwärzungen einen markierten Kontext pro Fundstelle. Bei längeren Aufträgen zeigt der Browser einen Hinweis auf **Aktualisieren**.

- Schwärzungsvorschläge werden einzeln freigegeben. Jeder Modellbegriff wird an allen exakten Vorkommen angeboten. Das Schwärzungsmodell erhält den Dokumenttext und einen leeren Tresorabschnitt.
- Beim AcroForm berücksichtigt der Dienst eindeutige, beschreibbare Felder, deren Bezeichnungen zu einem Tresoreintrag passen. Groß- und Kleinschreibung spielt dabei keine Rolle. `[auto]` übernimmt direkt, `[ask]` erfordert eine Freigabe und `[never]` blockiert. Schreibgeschützte Felder bleiben leer.
- Bei der manuellen Bearbeitung erfasst jeder eingegebene Begriff alle exakten Vorkommen. Doppeldeutige oder überlappende Fundstellen sperren die Registrierung. Formularwerte gelten nur für die bearbeitete Feld-ID.

Unterstützt sind die horizontalen Text-PDFs des Adapters und leere AcroForms mit einfachen Textfeldern. Die Grenze liegt bei 4 MiB und 32 Seiten. Textimporte dürfen höchstens 8.192 UTF‑8-Bytes extrahierten Text enthalten. Formulare dürfen bis zu 32 Felder haben. Scans, XFA, verschlüsselte PDFs und komplexe Layouts werden abgewiesen. Beispiele liegen in `fixtures/import/` und `fixtures/model/`. Ungültige oder unvollständige Modellantworten sperren den Export.

## API und Zuständigkeiten

| Zugriff | Vertrag |
| --- | --- |
| `POST /login` | `{"token":"…"}` tauscht den lokalen Zugangscode gegen ein flüchtiges Sitzungstoken. |
| `POST /api` | Bearer-Token und dieselbe Origin. `documents`, `jobs`, `start`, `status`, `decide`, `result` gehen an den bestehenden Unix-Socket. |
| `POST /inspect/{mode}` | Nimmt PDF-Bytes im Modus `redact` oder `fill_form` entgegen und liefert die prüfbare Ansicht samt SHA-256 der Quelle. |
| `POST /import` | Prüft PDF und bestätigte Auswahl. Der Dienst übernimmt eine private Kopie und liefert die neutrale Dokument-ID. |
| `start` | `document_id` und `mode` mit `fill_form` oder `redact`. |
| `decide` | `job_id`, `field_id`, `decision` mit `approve` oder `skip`. |
| `result` | Das Gateway fragt intern `pdf_result` für dieselbe `job_id` ab. Es ergänzt den Diensttext um `pdf_verified` und beim bestandenen Schwärzungslauf um Original und geprüfte Fundstellen. |
| `POST /pdf` | Erwartet `job_id`. Das Gateway erzeugt die Ausgabe aus der quellgebundenen PDF-Datei. Vor der Antwort prüft es die Quelle erneut und fragt abschließend die Freigabe für denselben Auftrag beim Dienst ab. |

Die Fallliste registriert die D2-Originale. Neue Importe liegen im privaten Laufzeitordner des Dienstes. Dort sind bis zu 16 Importe pro Lauf möglich. Eine fehlende Bindung oder abweichende Quelle sperrt den Download. Einträge ohne PDF-Registrierung und ältere Dienste können weiterhin Text liefern.

`inspect_text_bytes` und `inspect_form_bytes` in `src/pdf.rs` analysieren die Originalbytes. `redact_bytes` und `fill_form_bytes` geben geprüfte PDF-Bytes zurück. Das lokale Gateway liest die gebundene Quelldatei und liefert das Ergebnis als Download aus. Schwärzung nutzt Unicode-Codepoint-Offsets und einen SHA-256 des Originals. AcroForm nutzt stabile Feld-IDs und freigegebene Feldwerte. Die unterstützte Struktur umfasst horizontale Text-PDFs mit einfachen Helvetica-Ressourcen und leere AcroForms mit Textfeldern. MuPDF verarbeitet Geometrie, tatsächliche Textentfernung, Widgets und Rendering. MuPDF steht unter AGPL oder kommerzieller Lizenz. [MuPDF-Lizenz](https://mupdf.readthedocs.io/en/1.28.5/license.html)

## Prüfen

```sh
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo clippy --locked --lib --no-default-features --target wasm32-unknown-unknown -- -D warnings
cargo test --locked
```

Die registrierten Fixtures stammen aus den gemeinsamen synthetischen D2-Fällen und den dort erzeugten PDF-Referenzdateien. Der [Prüfbericht](test-report.md) dokumentiert Browserlauf, Gates, Grenzen und unabhängiges Review.
