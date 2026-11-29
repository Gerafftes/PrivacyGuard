# PrivacyGuard · Arbeitsauftrag für Browser-App und PDF

**Starte mit den zwei synthetischen Demo-Fällen.** Baue damit den Ablauf für Schwärzen und Ausfüllen in der Browser-App. Entwickle den PDF-Adapter separat mit synthetischen PDF-Dateien. Beides lässt sich prüfen, während Person 1 das lokale Backend, MCP und das Modell bearbeitet. Demo-Fälle · [Vorhandener Handy-PoC](../../apps/text-demo/index.html)

## Zwei Zugänge, ein lokales Backend

```mermaid
flowchart TD
    A["Variante 1 · Codex oder Claude Code"] -->|"MCP-Auftrag mit neutraler Dokument-ID"| K
    B["Variante 2 · Eigenständige Browser-App"] -->|"Dokument lokal wählen und Auftrag starten"| K

    subgraph Lokal["Auf dem eigenen Gerät"]
        K["Gemeinsames Backend<br/>Schwärzen oder Ausfüllen"]
        P["Freigabe pro Feld<br/>in der Browser-App"]
        E["Ergebnis lokal ansehen oder exportieren"]

        K -->|"Falls Freigabe nötig"| P
        P -->|"Freigeben oder überspringen"| K
        K -->|"Auftrag fertig"| E
    end

    K -.->|"Nur Auftrags-ID und Status"| A
```

## Ziel und Zuständigkeit

PrivacyGuard hat zwei Zugänge zu demselben lokalen Backend. Codex und Claude Code starten Aufträge über MCP und erhalten eine neutrale Auftrags-ID und den Status. Die Browser-App ist ein eigenständiger Zugang. Sie startet Aufträge direkt beim lokalen Dienst, zeigt offene Freigaben und öffnet oder exportiert fertige Dateien. Dokumentpfade, Dokumentinhalte, Tresorwerte und Ergebnisse bleiben auf dem Gerät.

| Person | Verantwortung | Dateigrenze |
| --- | --- | --- |
| **Person 2** | Browser-App, Text-PDF- und AcroForm-Adapter, Browser- und iPhone-Tests, Aikido | Vorhandenen PoC lesen und wiederverwendbare Ansichten übernehmen. Browser-App und PDF-Adapter liegen unter `apps/pdf-app/`. |
| **Person 1** | Gemeinsamer Auftragsdienst, Tresorregeln, Rust-Vertragsprüfung, MCP und Modell | `backend/` im PrivacyGuard-Checkout ist als Arbeitsbereich vorgeschlagen. Person 1 bindet den PDF-Adapter über die vereinbarte Schnittstelle ein. |

Die Arbeitsaufträge für beide Personen beschreiben die Zuständigkeiten. Die ältere App-Übergabe bleibt als Anleitung für den Aikido-Scan verwendbar. [Arbeitsauftrag für Person 1](backend-model-mcp.md) · [Globaler Tracker](../tracker.html) · [Aikido-Anleitung](../guides/aikido-scan.md#2-aikido-lokal-starten--etwa-20-minuten-mit-workspace-zugang)

## Parallel starten

1. **Browser-Ablauf mit festen Antworten bauen.** Verwende die Soll-Antworten der beiden vorhandenen Fälle. Die Testanbindung liefert Auftragsstatus, offene Felder und ein lokales Ergebnis. Halte sie hinter derselben Schnittstelle, die später den echten Dienst anspricht.
2. **PDF-Adapter isoliert prüfen.** Lege ein synthetisches Text-PDF und ein AcroForm mit echten Formularfeldern als lokale Prüffälle an. Prüfe Export und Wiederöffnung direkt am Adapter, ohne Modellaufruf oder laufenden Auftragsdienst.
3. **Schnittstelle einmal gemeinsam abgleichen · etwa 15 Minuten.** Verwende die gemeinsame Tabelle in `docs/handoffs/backend-model-mcp.md` schon für den lokalen Testdienst. Sie beschreibt Start, Status, Freigabe und Ergebnis. Bestätigt beim Abgleich die konkreten Aufrufe und die Übergabe von PDF-Textvorkommen, Feld-IDs und Ausgabereferenzen. Person 1 hält vereinbarte Änderungen dort fest. [Gemeinsame Schnittstelle](backend-model-mcp.md#gemeinsame-schnittstelle)

Der Browser-Adapter spricht direkt mit dem lokalen Auftragsdienst. Dieser führt Modellaufrufe aus und setzt die Tresorregeln durch. Die fünf Modell-JSON-Felder bleiben der interne Vertrag für die Modellprüfung. MCP liefert nur neutrale Auftragsdaten. [Gemeinsamer JSON-Vertrag](../architecture.md#gemeinsamer-vertrag) · Rust-Validator

Wenn die echte Schnittstelle später anders benannt ist, passt Person 2 die Anbindung an einer Stelle an. Änderungen an beiden Arbeitsbereichen meldet die Person, die sie braucht, vor dem Editieren. Browser- und PDF-Tests können bis dahin mit festen Antworten weiterlaufen. Für die erste gemeinsame Integration reichen die zwei synthetischen Fälle. Die Modell- und GGUF-Abnahme folgt separat.

## 1. Browser-App bauen

- [ ] **Zwei eigenständige Aktionen anbieten.** Nutzer wählen lokal ein Dokument aus und starten Schwärzen oder Ausfüllen. Die Ergebnisansicht zeigt Status, Trefferzahl bei Schwärzung und offene Freigaben beim Ausfüllen. Greife dafür auf Formularprüfung und Schwärzungsvorschau aus dem PoC zurück, wo sie passen.
- [ ] **Freigaben pro Feld zeigen.** `[auto]`-Werte erscheinen direkt im Ergebnis. `[ask]` wartet auf eine lokale Entscheidung pro Feld. Beim Überspringen bleibt das Feld leer. Gesperrte `[never]`-Felder haben keine Freigabeaktion. Die Sperre und das Weglassen des Werts vor dem Modellaufruf liegen beim Backend.
- [ ] **Ergebnis lokal prüfen lassen.** Gaussian Blur in der Schwärzungsvorschau beibehalten. Das Original nur auf ausdrücklichen Klick anzeigen. Vorschau, Original und fertigen Export eindeutig beschriften. Den Export erst anbieten, wenn der Dienst eine geprüfte Ausgabe meldet.
- [ ] **Fehler verständlich behandeln.** Ist der Dienst nicht erreichbar oder lehnt er die Anfrage ab, zeigt die App den Status und lässt das Original intakt. Nach einem Reload entscheidet der Dienst über den Status vorhandener Freigaben. Ein fehlgeschlagener Klick wird in der App nicht als erteilte Freigabe angezeigt.
- [ ] **Offline mit lokalen Ressourcen laufen lassen.** App, Schriften und Abhängigkeiten lokal bereitstellen. Browser-Speicher auf unsensible UI-Einstellungen beschränken. Die optionale Klartextspeicherung des Tresors aus dem PoC bleibt auf dessen synthetische Demo begrenzt. Modell und Dateiverarbeitung laufen im lokalen Dienst.

## 2. PDF-Adapter entwickeln

Der erste Integrationsumfang ist **ein textbasiertes PDF zum Schwärzen und ein AcroForm mit echten Formularfeldern zum Ausfüllen**. Der Adapter lässt das Original intakt und schreibt eine separate lokale Ausgabedatei.

### Text-PDF schwärzen

1. Reiche den Originaltext für die Vertragsprüfung an den Dienst. Nutze beim Schreiben nur die vom Dienst geprüften Textvorkommen in Dokumentreihenfolge. Prüfe bei wiederholten Namen die tatsächlichen Vorkommen einzeln. Ist eine Zuordnung zur PDF-Seite oder zum markierten Bereich mehrdeutig, melde sie zur lokalen Prüfung.
2. Entferne die markierten Inhalte beim Export tatsächlich aus dem PDF. Gaussian Blur bleibt eine Funktion der Vorschau.
3. Öffne die Ausgabedatei erneut. Prüfe gerenderte Seiten und extrahierten Text. Die sieben markierten Stellen müssen in der Ausgabe entfernt sein. Unbeteiligter Text bleibt sichtbar und extrahierbar. Prüfe bei den synthetischen Beispielen auch die Suche und Textauswahl an den betroffenen Stellen.

### AcroForm ausfüllen

1. Lies die Formularfelder und übergib eindeutige Feld-IDs an den Dienst. Bei doppeldeutiger Zuordnung bleibt das betroffene Feld offen und erhält einen Prüfhinweis.
2. Schreibe ausschließlich die vom Dienst zur Übernahme bestätigten Werte. Übersprungene, unbekannte und gesperrte Felder bleiben im Demo-Formular leer.
3. Öffne das erzeugte PDF erneut. Vergleiche sichtbare Feldwerte und gespeicherte Formularwerte mit den Freigaben. Prüfe insbesondere, dass die IBAN-Sperre bei Freigeben und Überspringen greift.

## 3. Abnahme durchführen

| Prüfung | Erwartetes Ergebnis |
| --- | --- |
| **Mietinteressenten-Formular · D2-34** | Vorname, Nachname und E-Mail erscheinen direkt. Geburtsdatum und Nettoeinkommen warten einzeln. Einen Lauf mit Freigeben, einen mit Überspringen prüfen. IBAN bleibt gesperrt. Führerscheinnummer bleibt leer. |
| **Mietvertrag · D2-36** | Alle sieben Soll-Fundstellen werden in Originalreihenfolge geschwärzt. Kaltmiete, Vertragsdatum und Datum der Schufa-Auskunft bleiben lesbar. Die Vorschau behält Gaussian Blur und der Export besteht die PDF-Nachprüfung. |
| **Fehlerpfad** | Ungültige Modellantwort, verbotener Füllvorschlag oder falsche Schwärzungsstelle führen zu einem Fehler oder einer Prüfanforderung. Das Original bleibt intakt. Es erscheint kein als fertig markierter Export aus dem fehlerhaften Auftrag. |
| **Browser-App am lokalen Dienst** | Beide Aufgaben direkt in der App starten, Freigaben erteilen und Ergebnis öffnen. Am Gerät mit lokalem Dienst externe Internetverbindung trennen und beide Fälle wiederholen. Browser-Netzwerkprotokoll auf externe Anfragen prüfen. |
| **Echtes iPhone · etwa 15 Minuten** | Vorhandenen PoC im Flugmodus öffnen. Chat-Setup und Tresoränderung mit fiktiven Werten testen. Formularfreigabe, Überspringen, IBAN-Sperre und Schwärzung prüfen. Gerät, Browser und Ergebnis festhalten. Den iPhone-PoC-Test und die integrierte Browser-App am lokalen Dienst als zwei Prüfergebnisse erfassen. |

Die Browser-Variante bei der gemeinsamen Abnahme einmal direkt starten. Für den zweiten Durchlauf startet Person 1 dieselben Fälle über MCP. Öffne anschließend die Ergebnisse in der lokalen Browser-App. Person 1 dokumentiert separat, welche Auftragsdaten der Harness erhalten hat. Soll-JSON und Prüfschritte

## 4. Aikido und Übergabe

1. **Aikido parallel prüfen · etwa 20 Minuten bei vorhandenem Workspace-Zugang.** Local Code Scanning klären. Code- und Secret-Scan für den PrivacyGuard-Checkout mit `--no-snippets` ausführen. Aikido erhält die Scanergebnisse. Im Feed für beide Scans den Auswertungsstatus prüfen. Wenn Zugang oder Auswertung fehlt, den genauen Status festhalten. [Scanner-Befehl und Anleitung](../guides/aikido-scan.md#2-aikido-lokal-starten--etwa-20-minuten-mit-workspace-zugang)
2. **Arbeitsstände austauschen.** Gib Person 1 den Startbefehl der Browser-App, den Einstiegspunkt des PDF-Adapters, die synthetischen PDFs und die Ergebnisse der PDF-Nachprüfung. Person 1 liefert dir Startbefehl, lokale Adresse und Aufrufe des Dienstes sowie die vereinbarte PDF-Zuordnung. Halte für jeden Test Gerät oder Laufzeit und Ergebnis fest. Markiere, welche Prüfungen feste Demo-Antworten und welche den echten lokalen Dienst verwendet haben. [Übergabe und gemeinsame Abnahme](backend-model-mcp.md#4-übergabe-und-gemeinsame-abnahme)
3. **Gemeinsamen Abschluss festhalten.** Browser-App, PDF-Export, iPhone und Aikido jeweils als geprüft, offen oder blockiert erfassen. Für GitHub nur bereinigten App- und Scanstatus vorbereiten. Echte Dokumente, Tresorwerte, Scanner-Schlüssel und Roh-Findings bleiben privat. Code-Push und GitHub-App brauchen separate Freigabe.

**Erster Handgriff:** Öffne die zwei Demo-Fälle und den [Handy-PoC](../../apps/text-demo/index.html). Spiele zuerst das Formular mit Freigeben und Überspringen durch.
