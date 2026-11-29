# Prüfbericht · PrivacyGuard PDF-App

## Neue PDFs mit lokalem S1

Das Modell ist über IPv4-Loopback an den Auftragsdienst angebunden. Der Lauf verwendete S1 Q4_K_M mit `llama-server` Build 11669. Der Dienst prüft den S1-Basisprompt per SHA‑256. Beim Schwärzen wurde ein Hinweis ergänzt, dass der leere Tresorabschnitt beabsichtigt ist. In der synthetischen Kurzprobe führte der Hinweis zu den beiden exakten Vorschlägen.

- **Echte Inferenz im Browser.** Beim neu importierten Text-PDF wurden Name und E-Mail nach Freigabe entfernt. pypdf bestätigte den übrigen Text. Beim neuen AcroForm wurde Vorname als `[auto]` übernommen. E-Mail erschien erst nach Freigabe. Im zweiten Auftrag blieb sie nach Überspringen leer. Das beschreibbare IBAN-Feld blieb per `[never]` leer. Das schreibgeschützte Telefonfeld und der ausgelassene Wert blieben ebenfalls leer.
- **Prüfung der PDF-Ausgaben.** pypdf prüfte vier Exporte und deren Feldwerte beziehungsweise Text. `qpdf --check` akzeptierte alle vier. Die drei S1-Ausgaben wurden gerendert und visuell geprüft.
- **Modellersatz.** Acht lokale Requests prüften Datenminimierung, `[ask]` vor Freigabe, Ablehnung ungültiger und abgeschnittener Antworten, Injektionssignal, Redirect-Sperre und Verhalten ohne Vorschlag. Ein angehaltener Modelljob blockierte den D2-Auftrag nicht. Nach dem ersten Polling-Fenster erschien der Aktualisieren-Hinweis. Zwei gleiche Vorkommen zeigten getrennten Kontext. Die Freigabe des zweiten erhielt das erste im PDF.
- **Regression und Start.** Elf Paket- und vier Backend-Tests, native und WASM-Clippy-Prüfungen, manueller Import und beide bestehenden D2-Fälle bestanden. Der bisherige Text-/MCP-Lauf blieb grün. Chromium erfasste null externe Anfragen. Der Launcher wurde manuell, mit Modell ohne Tresor sowie mit Modell und synthetischem Tresor geprüft. Modellstop und Aufräumen des Laufzeitordners waren erfolgreich.
- **Unabhängige Prüfung.** Backend und Browser/Launcher wurden getrennt geprüft. Die Nachprüfungen meldeten keine weiteren Befunde. Manifest-SHA‑256 `afa19163d54d0ccdca8034708c6a5814b710e9e0247d4bf7780df240a70b6419`.

Die Abnahme betrifft die beschriebenen synthetischen Fälle. Vorschläge werden weiter geprüft. Die automatische Formularzuordnung verwendet eindeutige Feldbezeichnungen mit passendem Eintrag in der gewählten `agent.md`.

## Frühere Abnahmen

## Lokaler PDF-Import

Neu gewählte Text-PDFs und leere AcroForms lassen sich im Browser prüfen und mit bestätigter Bearbeitung lokal registrieren. Die Kopie bleibt an Dokument-ID und SHA-256 gebunden. Jobs starten über Browser oder MCP. Das Paket erwartet den aktualisierten `privacyguardd` mit `register_pdf`.

- **Neues Text-PDF.** Chromium hat beide Vorkommen desselben Begriffs geschwärzt. pypdf bestätigte den erhaltenen übrigen Text. Der Render zeigt an beiden Stellen schwarze Balken.
- **Neues AcroForm.** Zwei gleich benannte Felder wurden anhand ihrer IDs getrennt befüllt. Das schreibgeschützte Feld und das übersprungene Feld blieben leer. Vier Feldwerte, vier Widgets und der Render wurden geprüft.
- **Fehler und Lebenszyklus.** Fehlende Sitzung, fremde Origin, zu große Dateien, falscher Modus, ersetzte Originalbytes und gesperrte Formularfelder wurden abgewiesen. Doppelte Uploads nutzten dieselbe intakte Registrierung. Ein erneuter Upload nach einem beschädigten Snapshot bekam eine neue Bindung. Neustart und der getestete Stopp mit `start.sh` räumten die Importkopien auf.
- **Regressionen.** Chromium bei 390 px mit null externen Anfragen. D2-34 und D2-36 bestanden erneut. Elf Paket- und zwei Backend-Tests, native und WASM-Clippy-Prüfungen sowie der bestehende Text-/MCP-Lauf bestanden. `qpdf --check` akzeptierte beide Importausgaben. pypdf öffnete zusätzlich die drei D2-Ausgaben.
- **Unabhängiges Review.** Backend und Browser wurden getrennt geprüft. Fünf festgestellte Punkte betrafen Bereinigung, Wiederholungsupload, Eingaben während der Registrierung, Seitenlimit und Erhalt des geöffneten Ergebnisses. Alle wurden behoben. Die Nachprüfungen meldeten keine weiteren Befunde. Manifest-SHA-256 `7224cc437185929df8e9d89299bf45ffa9cb393461567e843d076cf83f81848b`.

Die Abnahme verwendete synthetische Dokumente innerhalb der Adaptergrenzen. Die Auswahl für neue PDFs erfolgt manuell. Die Modellanbindung und Tresorbefüllung für neue Dokumente sind separat.

## PDF-Quellbindung

Der Dienst speichert den SHA-256 des registrierten Originals bei der Dokumentregistrierung. `pdf_result` liefert für den abgeschlossenen Auftrag die Dokument-ID, Quelle und geprüften Fundstellen oder bestätigten PDF-Feldwerte. Das Gateway prüft die geladenen Bytes, bevor es sie verarbeitet. Nach der PDF-Nachprüfung prüft es zuerst die Quelle und zuletzt die Dienstfreigabe erneut.

- Chromium bei 390 px. D2-34 mit Freigeben und Überspringen sowie D2-36 bestanden. 62 RPCs, null externe Anfragen.
- Eine technisch gültige Ersatzdatei mit identischem extrahiertem Text und abweichendem SHA-256 wurde abgewiesen. Das Textergebnis blieb abrufbar. Die Rohdaten von `pdf_result` blieben am Unix-Socket. Direkte Browser- und MCP-Anfragen auf den Aufruf wurden abgewiesen.
- Drei PDFs mit pypdf erneut geprüft und von `qpdf --check` akzeptiert. Backend-Tests 2/2, Pakettests 9/9, Clippy grün. Der bestehende Browser-/CLI-/MCP-Prüflauf mit ungebundenen Fällen bestand ebenfalls.
- Der unabhängige Review fand einen Reihenfolgefehler bei der letzten Dienstabfrage. Der Fix ist geprüft. Die Nachprüfung meldete keine weiteren Befunde. Manifest-SHA-256 der geprüften Änderungen `453ca13219f097dab3b679591483036b73c82e5f456dc3808dee888c7e3cc1a6`.

Diese Abnahme verwendet registrierte synthetische Originale. Zum Start braucht das Paket einen neu gebauten `privacyguardd` mit `pdf_result`.

## Abnahme der ursprünglichen Rust-Portierung

## Quelle und Umfang

ZIP vom 29. November 2026. SHA-256 `6664c81167dfe376ad3aa133e80bce0150c8d61b4a843162334fb2e0da676e0a`. Die Referenz wurde über eine Dateiliste extrahiert. Der Build der Referenz wurde mit einem frischen Lockfile-Installationslauf und abgeschalteten Installationsskripten reproduziert.

Die übernehmbaren Ansichten beschränken sich auf die zwei registrierten D2-Dokumente, den Status und die Feldfreigaben, Schwärzungsvorschau und PDF-Download. Rust/WASM nutzt Textknoten für Dienstinhalte. Der vorhandene native Pilot besitzt Auftragszustand, Tresorregeln und Modellprüfung. Das zusätzliche Rust-Gateway liefert die Assets und bildet verifizierte D2-Ergebnisse auf PDF-Fixtures ab. In der ZIP-Referenz umfasst der TS-/TSX-Quellstand 12.798 Zeilen inklusive der später weggelassenen Arbeitsbereiche. Der gepackte Rust-Anwendungscode umfasst 1.927 Zeilen. Alle 21 direkten npm-Einträge für Anwendung und Entwicklung entfallen im Paket. Rust und MuPDF haben eigene gelockte Abhängigkeiten.

## Browser und PDFs

| Prüfung | Nachweis |
| --- | --- |
| D2-34 | Freigeben und Überspringen jeweils vollständig gegen den nativen Pilotdienst. Fehlerhafter Entscheidungsaufruf lässt die Freigabe offen. Beide `[ask]`-Werte fehlen im DOM, solange sie ausstehen. Ergebnis mit exakten Sollwerten geprüft. IBAN gesperrt, Führerscheinnummer leer. |
| D2-36 | Sieben geprüfte Stellen in Originalreihenfolge. Vorschau mit CSS Gaussian Blur, Original per Umschalten, exakter Ergebnistext. Kaltmiete und beide Datumsangaben bleiben in sichtbarem und extrahierbarem Text erhalten. |
| PDF | Drei im Browser heruntergeladene Ergebnisse mit pypdf wieder geöffnet. Text-PDF ohne die sieben Sollstellen, übriger Text vollständig extrahierbar. Beide AcroForms mit sieben Feldwerten und sieben passenden Widgets. Ein Poppler-Render je Ausgabe wurde visuell geprüft. `qpdf --check` akzeptierte alle drei Ausgaben. |
| Download-Sperre | Erzwungenes `pdf_verified=false` blendet Download aus. Dienststopp nach verifiziertem Ergebnis verhindert die Ausgabe beim Klick. |
| Lokal | Chromium 156.0.8078.4, frischer Kontext bei 390 px, externe Requests blockiert, 0 externe Anfragen im Lauf. 55 RPC-Aufrufe mit exakten Feldern. Kein Zugangscode in der URL. Local Storage, Session Storage und Cookies leer. Anmeldung nach Reload, abgewiesene Anfragen ohne Token oder mit fremder Origin und der JSON-Fehlervertrag wurden geprüft. Status in der Auftragsliste und veraltete Aufträge nach Dienstneustart wurden ebenfalls geprüft. |
| Vergleich | Originale ZIP-App bei 390 px gestartet. Formular- und PDF-Ansicht mit den ZIP-eigenen Demos bedient. Die ZIP besitzt andere Beispiele. Die Rust-App erfüllt den gemeinsamen D2-Sollstand gegen `privacyguardd`. |

## Herkunft und Reichweite der Gates

- D2-34. Rust Anything zeichnet den exportfähigen Felderfilter aus `FormFillerWorkspace.tsx` auf. Rust nutzt dieselbe Selektionsfunktion im nativen Gateway. Die sechs Fälle decken leere Eingabe und alle vier Freigabe-Kombinationen inklusive gesperrtem Wert ab.
- D2-36. Rust Anything zeichnet die Blockausgabe aus `guardEngine.ts` auf. Die WASM-Ansicht verwendet dieselbe Reihenfolge und Blocklänge. Die fünf Fälle prüfen Original, sieben Treffer, Reihenfolge, inaktive Treffer und UTF-16-/Codepoint-Übergang.
- PDF. Rust Anything zeichnet extrahierte Restzeichen und kanonische Formularwerte des vorhandenen Python-Adapters auf. Die sechs Fälle decken vier Formularvarianten sowie vollständige und teilweise Schwärzung ab. Reine Dateibytes, Bibliotheksmetadaten und UI-Zustand unterliegen den getrennten Adapter- und Browserprüfungen.
- Shadow ist als Migrationslauf entfallen. Isolierte Aufzeichnungen, Diff und Browservergleich übernehmen hier den Vergleich, während das Paket bereits ausschließlich Rust/WASM ausführt.

## Build, Tests und Benchmarks

- Lokaler Build mit gesperrtem Cargo-Netzwerk und befülltem Abhängigkeitscache. Platzhalter im Suchpfad hätten jeden Aufruf von Python, Node, npm oder Bun protokolliert und abgebrochen. Der Paketbuild und der Betrieb erzeugten null solche Aufrufe. Die Prüfharness nutzt Playwright und pypdf separat.
- Rust-Formatierung und Clippy mit Warnungen als Fehler für den nativen und WASM-Pfad bestanden. Neun Rust-Tests bestanden.
- Rust Anything `record`, `diff`, `bench` und `gate` liefen erfolgreich. Formular 6/6, Vorschau 5/5, PDF 6/6. In den Benchmarks inklusive Bridge erreichten Formular 0,36×, Vorschau 0,27×, PDF 3,62× der jeweiligen Referenzgeschwindigkeit. Die N-API-Aufrufe messen die Charakterisierungs-Harness. In der ausgelieferten WASM-Ansicht bleiben Ereignisse und Ansichtszustand in Rust.
- Browser-Assets aus `build.sh`. Eigener Anwendungscode in Rust und Rust/WASM. JavaScript im Build besteht aus dem generierten WASM-Bindingscode und dessen Ladeaufruf. Der native PDF-Pfad bindet MuPDF ein.

## Unabhängiges Review

Zwei Reviewer mit Reasoning `max` prüften denselben eingefrorenen Stand. Das R1-Manifest hat die SHA-256 `0ebe9918e980f6432b4942bade018d89a8c954c71596b7933d82b4ef414c8878`.

- Browser. Bearer-Prüfung vor dem Lesen des JSON-Bodys, einheitliche JSON-Fehlerantworten und strikte Felder für jeden RPC. Die Liste übernimmt den Status des geladenen Auftrags. Unbekannte Aufträge verschwinden mit ihren Freigabeaktionen.
- PDF. Der Adapter akzeptiert nur standardisierte PDF-Prozedursätze. Die Textpositionsberechnung unterdrückt von MuPDF ergänzte Leerzeichen. Für beide Fälle gibt es Regressionstests.

Das R2-Manifest hat die SHA-256 `f8ed4880f9324b6d073ad9c0fe21b5af0f1bd483f70819fa0c2ef3312d7e98c8`. Beide zuständigen Reviewer haben die jeweiligen Korrekturen erneut geprüft. Für R2 meldeten sie keine weiteren Befunde.

## Ursprünglicher Handoff

- iPhone-Flugmodus **offen**. Getestet wurde Chromium auf dem Mac. Der ursprüngliche Handy-PoC braucht einen eigenen Lauf auf einem echten iPhone.
- Aikido Code-/Secret-Scan **blockiert**. Lokal stand kein `aikido-local-scanner` zur Verfügung. Ein ausgewerteter Scan im Workspace-Feed ist nicht belegt.
