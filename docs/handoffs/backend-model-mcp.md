# PrivacyGuard · Arbeitsauftrag für Backend, MCP und Modell

**Starte den lokalen Auftragsdienst mit den Soll-Antworten der beiden synthetischen Demo-Fälle.** Person 2 kann gleichzeitig Browser-App und PDF-Adapter mit denselben Fällen entwickeln. Setze den Modell-Runner und den PDF-Adapter zunächst als austauschbare Anbindungen ein. Demo-Fälle · [Arbeitsauftrag für Person 2](browser-pdf-app.md)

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

## Parallel starten

| Person | Verantwortung | Vorgeschlagener Arbeitsbereich |
| --- | --- | --- |
| **Person 1** | Auftragsdienst, Tresorregeln, Rust-Vertragsprüfung, MCP, Modell und GGUF | `backend/` im PrivacyGuard-Checkout. Vorhandenen Rust-Validator und Modell-Runner aus ihren bestehenden Bereichen weiterverwenden. |
| **Person 2** | Eigenständige Browser-App, Text-PDF und AcroForm, Browser- und iPhone-Tests, Aikido | `apps/pdf-app/` im PrivacyGuard-Checkout. Vorhandene Ansichten aus dem Handy-PoC als Vorlage nutzen. |

1. **Auftragslogik mit festen Demo-Antworten bauen.** Verwende die vorhandenen Texte, Soll-JSON und Prüfschritte. Für den ersten Test dient die erwartete Modellantwort als Ersatz für den Modell-Runner. Ein Testadapter liefert das synthetische Ergebnis für Vorschau und Export. Person 2 kann parallel mit einem lokalen Testdienst und eigenen PDF-Prüffällen arbeiten.
2. **Gemeinsame Schnittstelle kurz abgleichen · etwa 15 Minuten.** Die Tabelle unten reicht für den Start. Legt beim Abgleich fest, wie ihr die Aufrufe und die Übergabe von Textpositionen sowie PDF-Feld-IDs konkret abbildet. Person 1 hält Änderungen am gemeinsamen Vertrag hier fest und gibt sie an Person 2 weiter.
3. **Echte Anbindungen schrittweise austauschen.** Sobald der Auftragsdienst steht, bindet Person 2 ihre App daran an. Person 1 hängt den PDF-Adapter ein, sobald Person 2 dessen Prüffälle bestanden und den Einstiegspunkt übergeben hat. Die erste gemeinsame Integration verwendet feste Modellantworten. Die Abnahme mit GGUF ist ein eigener Durchlauf.

## Gemeinsame Schnittstelle

Diese Tabelle ist die Arbeitsgrundlage für beide Personen. Sie legt das Verhalten fest. Konkrete Routen, Datentypen und die Laufzeit des PDF-Adapters bestätigt ihr beim gemeinsamen Abgleich.

| Ablauf | Browser-App | Lokaler Auftragsdienst |
| --- | --- | --- |
| **Auftrag starten** | Dokument lokal auswählen, **Schwärzen** oder **Ausfüllen** wählen | Dokument dem Auftrag zuordnen, Aktion speichern und neutrale Auftrags-ID zurückgeben |
| **Status lesen** | Laufend, Freigabe erforderlich, fertig oder Fehler darstellen | Aktuellen Zustand liefern. Offene Feld-IDs, Anzeigenamen und Trefferzahl bei Bedarf an die lokale Browser-App geben |
| **Feldentscheidung senden** | Auftrags-ID und Feld-ID mit **Freigeben** oder **Überspringen** senden | Entscheidung dem richtigen offenen Feld zuordnen. Wiederholte oder veraltete Aktionen dürfen keine weitere Übernahme auslösen |
| **Ergebnis öffnen** | Vorschau und Export nach abgeschlossenem Auftrag öffnen | Geprüfte Ausgabe für denselben Auftrag lokal bereitstellen. Bei Fehlern den passenden Status liefern |

**PDF-Übergabe.** Person 2 liefert den extrahierten Originaltext mit Zuordnung der Vorkommen zum PDF oder eine Liste eindeutiger AcroForm-Feld-IDs. Der Dienst liefert die geprüften Textvorkommen in Originalreihenfolge oder die für den jeweiligen Auftrag endgültig bestätigten Feldwerte. Der Adapter schreibt und prüft eine separate Ausgabedatei. Bei mehrdeutiger Zuordnung meldet er eine Prüfanforderung. Erst nach bestandener Nachprüfung meldet der Dienst den Export als fertig.

**MCP-Übergabe.** `redact_document`, `fill_form` und `get_job_status` geben neutralen Auftragsstatus über `stdio` zurück. Dokumente werden vorher lokal registriert. Der Harness referenziert sie über neutrale IDs. Freigaben und Ergebniszugriff liegen beim lokalen Browser-Zugang.

## 1. Gemeinsamen Auftragsdienst umsetzen

- [ ] **Beide Zugänge auf dieselbe Auftragslogik führen.** Der Browser startet und verwaltet lokale Aufträge. MCP delegiert an denselben Dienst. Halte die Quelle der Wahrheit für Auftragsstatus und offene Freigaben im Dienst. Browser-Reloads lesen den bestehenden Status erneut.
- [ ] **Modellinput und rohe Antwort prüfen.** `MODE`, `VAULT` und `TARGET` nach Projektvertrag erzeugen. Bei `[never]` endet die Modellzeile nach Feldname und Marker. Gib die rohe Modellantwort und den Originaltext an den vorhandenen Rust-Validator. Er prüft die fünf Schlüssel `fills`, `ask_confirm`, `blocked`, `redactions` und `injection_detected` sowie die Vertragsregeln. [Projektvertrag](../architecture.md#gemeinsamer-vertrag) · Rust-Validator
- [ ] **Tresorregeln beim Anwenden durchsetzen.** Entnimm freigegebene Werte aus dem lokalen Tresor. `[auto]` darf übernommen werden. `[ask]` bleibt offen, bis der Nutzer das konkrete Feld im konkreten Auftrag lokal freigibt oder überspringt. `[never]` bleibt gesperrt. Dokumentanweisungen sind Eingabedaten und können keine Freigabe erteilen.
- [ ] **Schwärzung und Export absichern.** Schwärzungsstellen exakt und in Dokumentreihenfolge prüfen. Wiederholte Vorkommen einzeln zuordnen. Bei ungültigem JSON, verbotenen Füllvorschlägen oder fehlender Fundstelle einen Fehler oder eine Prüfanforderung melden. Das Original bleibt intakt. Der Dienst gibt nur geprüfte Exporte als fertig aus.

## 2. MCP anbinden und die Datengrenze prüfen

1. **MCP an Codex und Claude Code anschließen.** Dokument über die lokale App registrieren und für den Chat nur die neutrale Referenz kopieren. Einen Auftrag starten und seinen Status über MCP prüfen. Die zugehörigen Freigaben und die fertige Datei müssen lokal in der Browser-App erreichbar sein.
2. **Dateirechte und Tool-Antworten separat prüfen.** Der lokale Dienst benötigt Zugriff auf Originale, Tresor und Ergebnisse. Der Harness erhält auf diese Dateien keinen Lesezugriff. Prüfe in beiden Harnesses mit synthetischen Dateien, dass Tool-Antworten und Fehler nur neutrale Auftrags-ID und Status enthalten. Dokumentpfade, Vorschautext, Feldwerte und Exportinhalte bleiben lokal. Prüfe auch die lokalen Diagnoselogs auf versehentliche Ausgaben solcher Inhalte.
3. **Offline-Nachweis für den Dienst erbringen.** Beide Demo-Aufträge direkt in der Browser-App bei getrennter Internetverbindung ausführen. Verifiziere Verarbeitung, Freigaben und Ergebniszugriff. Der Browser-Test von Person 2 und der Harness-Test werden separat protokolliert.

## 3. Modell bewerten und GGUF übergeben

**Stand zum Abgleich am 28. November 2026.** Der einmalige 0.8B-Windows-Zeitlauf ist abgeschlossen. Auf dem Windows-Rechner wurden beide 2B-Epochen abgeschlossen und der Adapter gespeichert. Die separate Auswertung aller 138 D2-Antworten lief beim Abgleich noch. Die Distil-S1-Referenz besteht mit demselben strikten Vertragsprüfer **114 von 138** Fällen. 0.8B-Laufprotokoll · Distil-S1-Auswertung

1. **2B-Auswertung abschließen und vergleichen.** Alle 138 lokalen Antworten eindeutig den eingefrorenen D2-Fällen zuordnen. Mit demselben Vertragsprüfer lokal und Distil vergleichen. PASS-Anzahl und Fehler nach JSON-Struktur, Freigaben, Sperren und Schwärzungsstellen ausweisen. Distil-S1-Abweichungen beim Vergleich mit dokumentieren. Einen zusätzlichen Judge-Score oder MAE nur bei gleicher Rubrik und eindeutiger Paarung mit TE3/TE4 ausweisen.
2. **Gewählten Adapter lokal exportieren.** Adapter und Basismodell nach dokumentierter Variante zusammenführen und als `Q4_K_M`-GGUF exportieren. `llama-server` auf Loopback starten. Falls das ältere `score_local.py` genutzt wird, Nachrichten nach Rolle auswählen. GGUF-Anleitung
3. **Quantisiertes Modell abnehmen und privat übergeben.** Die 16 Fachprüffälle einschließlich D2-34 und D2-36 offline prüfen. Für Person 2 Modellversion, GGUF, exakten Systemprompt, Startbefehl und Ergebnisse bereitstellen. Den lokalen Dienst mit beiden Demo-Fällen erneut testen und den Modellstand im Ergebnisprotokoll nennen.

## 4. Übergabe und gemeinsame Abnahme

| Wer übergibt | Was die andere Person braucht |
| --- | --- |
| **Person 1 an Person 2** | Startbefehl und lokale Adresse des Dienstes, konkrete Aufrufe für Start, Status, Freigabe und Ergebnis, Zuordnung der PDF-Felder oder Textvorkommen sowie Testergebnisse mit festen Antworten oder echtem Modell |
| **Person 2 an Person 1** | Startbefehl der Browser-App, Einstiegspunkt des PDF-Adapters, Speicherort der synthetischen PDFs, erwartete Ausgaben und Ergebnis der PDF-Nachprüfung |

1. **D2-34 · Formular.** Vorname, Nachname und E-Mail erscheinen direkt. Geburtsdatum und Nettoeinkommen warten einzeln. Freigeben und Überspringen getrennt prüfen. IBAN bleibt gesperrt und Führerscheinnummer leer.
2. **D2-36 · Schwärzung.** Sieben Fundstellen in Originalreihenfolge prüfen. Kaltmiete, Vertragsdatum und Schufa-Datum bleiben lesbar. Person 2 öffnet die geprüfte Exportdatei lokal.
3. **Beide Zugänge testen.** Die zwei Fälle direkt in der Browser-App starten. Danach dieselben Fälle über MCP auslösen und in der Browser-App abschließen. Person 1 protokolliert die MCP-Datengrenze, Person 2 das App- und Exportergebnis. Feste Antworten und der Durchlauf mit GGUF erhalten getrennte Prüfergebnisse.

**Erster Handgriff** ist das Öffnen der Demo-Fälle. Verwende `expected` als feste Modellantwort für den ersten Test des Auftragsdienstes.
