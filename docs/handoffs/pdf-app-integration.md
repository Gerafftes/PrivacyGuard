# PrivacyGuard · Integration und Abnahme der PDF-App

**Starte mit dem lokalen Browser-Ablauf für D2‑34 und D2‑36.** Nutze deine vorhandenen Ansichten für Formularprüfung, Freigabe und Schwärzungsvorschau. Hänge sie an eine einzige Browser-Anbindung für den PrivacyGuard-Auftragsdienst. Für den Einstieg reichen die beiden synthetischen Fälle und feste Soll-Antworten. Die PDF-Prüfungen kannst du parallel am Adapter durchführen. Demo-Fälle und Soll-JSON · [Ursprünglicher Arbeitsauftrag](browser-pdf-app.md)

## Stand der Übergabe

In der Abgabe sind Browser-Ansichten, Feldfreigaben, Gaussian Blur, ein synthetisches Text-PDF, ein AcroForm und Funktionen zur PDF-Nachprüfung vorhanden. Die Sichtung war statisch. Für den gemeinsamen Auftragsdienst, die beiden Soll-Fälle im integrierten Browser-Ablauf, das iPhone und Aikido fehlen Abnahmenachweise aus dieser Abgabe. Geprüftes ZIP auf dem Mac

Du bearbeitest **`apps/pdf-app/`**. Der PDF-Adapter liegt in `apps/pdf-app/src/pdf.rs`. Person 1 verantwortet **`backend/`**, MCP, Modell und Tresorregeln. Melde Person 1, sobald der Browser-Build bereitsteht, damit er ihn unter derselben lokalen Origin wie die Browser-API anbinden kann. Bis dahin können die Ansichten gegen einen lokalen Testdienst laufen. [Arbeitsauftrag Person 1](backend-model-mcp.md) · [Start und Schnittstellen des Piloten](../../backend/README.md)

## 1. Browser-App an den lokalen Dienst anbinden

1. **Den vereinbarten Auftragsablauf verwenden.** Die Browser-App meldet sich lokal über `POST /login` mit `{"token":"…"}` an. Der Adapter verwendet das zurückgegebene Sitzungstoken als `Authorization: Bearer …` für `POST /api` von derselben Origin. Halte Anmeldedaten und Token aus Browser-Speicher, URLs und Logs heraus. Nach erneutem Anmelden liest die App Aufträge und Freigaben wieder vom Dienst.
2. **Den Pilot mit den zwei registrierten Fällen aufbauen.** Der Dienst stellt Dokument-IDs und den jeweiligen Modus bereit. Beim Start sendet die App die Dokument-ID und den Modus. Der aktuelle Pilot liefert geprüfte **Textausgaben**. Die PDF-Prüffälle bleiben eine eigene Abnahme.
3. **Fehler und Freigaben aus dem Serverzustand ableiten.** Die App zeigt `queued`, `running`, `needs_approval`, `completed` und `failed` an. Ein fehlgeschlagener Freigabeaufruf bleibt als offene Entscheidung sichtbar. Ergebnisse und Export stehen erst nach `completed` und erfolgreichem Ergebnisabruf zur Verfügung.

| Browser-Aufgabe | Aufruf am lokalen Pilot |
| --- | --- |
| Demo-Dokumente und laufende Aufträge anzeigen | `POST /api` mit `op: documents` bzw. `op: jobs` |
| Schwärzen oder Ausfüllen starten | `op: start` mit `document_id` und `mode` (`redact` oder `fill_form`) |
| Zustand abfragen | `op: status` mit `job_id` |
| Feld freigeben oder überspringen | `op: decide` mit `job_id`, `field_id` und `decision` (`approve` oder `skip`) |
| Geprüftes Ergebnis laden | `op: result` mit `job_id`. Textdownload über `GET /download/<job_id>` mit derselben Anmeldung. |

Der Adapter ersetzt die bisherigen Aufrufe an `/api/engine/*` und an konfigurierbare llama-Server. Verwende den Rückgabewert erst bei `ok: true`. Bei `ok: false` zeigt die App einen passenden Fehler anhand des Fehlercodes. [Browser-Gateway](../../backend/browser.py) · [Auftrags- und Feldtypen](../../backend/src/bin/privacyguardd.rs)

## 2. Offline-Pfad und Freigaben korrigieren

- [ ] **Browser-Build lokal ausliefern.** Gemini, Cloud-Proxy, frei konfigurierbare Modellziele und Google-Fonts-Aufrufe aus dem Start- und Verarbeitungsweg des Builds entfernen. Schriften, PDF-Worker und weitere Ressourcen lokal ausliefern. Im lokalen Browserlauf bei blockiertem Internet müssen beide Demo-Fälle funktionieren. Das Netzwerkprotokoll soll ausschließlich lokale Anfragen zeigen. Der Ausgangsbefund betrifft `src/App.tsx`, `server.ts`, `index.html` und `src/lib/llamaClient.ts` aus der Abgabe.
- [ ] **`[ask]`-Werte bis zur bestätigten Freigabe verborgen halten.** Die Ansicht zeigt vor der Freigabe nur die Feldbezeichnung und die Aktionen. Wert weder als durchgestrichenen Text noch als verstecktes DOM-Element ausgeben. Nach **Überspringen** bleibt das Feld im Ergebnis leer. Teste das im normalen Formular und im AcroForm. Der Ausgangsbefund liegt in `src/components/FormFillerWorkspace.tsx` und `src/components/PdfWorkspace.tsx`.
- [ ] **`[never]` in allen Exporten durchsetzen.** Den manuellen Override entfernen. Vorschau, Kopieren und Download verwenden ausschließlich die durch den Dienst bestätigten Werte. Eine IBAN bleibt auch bei Freigabe anderer Felder gesperrt. Prüfe die Ausgabe nach Freigeben und nach Überspringen. Der Ausgangsbefund liegt in `toggleUnlockNever` und `buildApprovedExportRows` in `src/components/FormFillerWorkspace.tsx`.

## 3. PDF-Ausgaben separat abnehmen

1. **Jeden Download an die bestandene Nachprüfung binden.** Bei `FAIL`, Exception oder einer geänderten Freigabe bzw. Schwärzung einen alten oder ungeprüften Export aus der Ansicht entfernen. Teste beide Exportpfade mit absichtlich fehlschlagender Nachprüfung. Die Download-Aktion darf erst mit einem erfolgreichen Ergebnis für denselben Prüflauf wieder erscheinen. In der Abgabe werden die PDF-Bytes in `src/components/PdfWorkspace.tsx` auch bei `verification.passed === false` zum Download angeboten.
2. **Text-PDF mit erhaltener Textebene ausgeben.** Gaussian Blur bleibt in der Vorschau. Beim Export die ausgewählten Textvorkommen aus dem PDF entfernen und den übrigen Text sichtbar, extrahierbar und auswählbar lassen. Der aktive Raster-Export der Abgabe verliert die Textebene. Öffne die Ausgabedatei erneut und prüfe Bild und extrahierten Text. Ein wiederholter Suchbegriff zählt pro zugeordnetem Vorkommen. Bei mehrdeutiger Seitenzuordnung einen Prüfhinweis anzeigen.
3. **AcroForm anhand der Feld-IDs prüfen.** Nach dem Schreiben die Ausgabedatei erneut öffnen. Zu jeder freigegebenen Feld-ID den erwarteten sichtbaren und gespeicherten Wert prüfen. Übersprungene und gesperrte Felder müssen im Testformular leer sein. Für die erste Abnahme die interaktiven Formularfelder erhalten, damit die Zuordnung geprüft werden kann. Original und Ausgabedatei separat halten.

## 4. Nachweise für die Rückgabe

| Prüfung | Abnahmekriterium |
| --- | --- |
| **D2‑34 am Pilotdienst** | Vorname, Nachname und E-Mail werden übernommen. Geburtsdatum und Nettoeinkommen warten einzeln. Einen Lauf mit Freigeben und einen mit Überspringen protokollieren. IBAN bleibt gesperrt, Führerscheinnummer leer. |
| **D2‑36 am Pilotdienst** | Genau sieben Soll-Stellen in Originalreihenfolge geschwärzt. Kaltmiete, Vertragsdatum und Datum der Schufa-Auskunft bleiben lesbar. Gaussian Blur in der Vorschau prüfen. |
| **PDF-Nachprüfung separat** | Synthetisches Text-PDF und AcroForm erneut geöffnet. Erwartete Werte, gesperrte Felder, entfernte Fundstellen und erhaltene Textebene überprüft. Fehlerfälle beider Exporte blockieren Download. |
| **iPhone offline** | Vorhandenen Handy-PoC auf einem echten iPhone im Flugmodus öffnen. Setup, Tresoränderung mit fiktiven Werten, Freigeben, Überspringen und Schwärzung dokumentieren. Gerät und Browser nennen. Den PoC-Test vom Test der integrierten Browser-App unterscheiden. |
| **Aikido** | Status für Code- und Secret-Scan mit `--no-snippets` im Feed prüfen. Umfang, Ergebnis und offene Korrekturen dokumentieren. Wenn Workspace-Zugang oder Auswertung fehlen, den Blocker nennen. [Aikido-Anleitung](../guides/aikido-scan.md) |

## 5. Korrigierte Abgabe packen

1. **Quellstand und Startanleitung übergeben.** Browser-Build, Lockfile, Einstiegspunkt des PDF-Adapters und die synthetischen Prüffälle benennen. In der Anleitung zeigen, wie die App am vorhandenen Browser-Gateway oder gegen einen lokalen Testdienst gestartet und getestet wird.
2. **Nachweise beilegen.** Für jede Prüfung in Abschnitt 4 `PASS`, `FAIL` oder `offen` mit Gerät oder Laufzeit und kurzer Begründung notieren. Feste Testantworten und den echten Pilotdienst unterscheiden. Die spätere Integration der PDF-Ausgaben protokollieren Person 1 und Person 2 gemeinsam.
3. **Schlankes ZIP für die Rückgabe vorbereiten.** Quellcode, Lockfile, synthetische Fixtures, Startanleitung und bereinigtes Prüfprotokoll einpacken. `.env.local`, Zugangsdaten, private Dokumente und Tresore, `node_modules` sowie interne AI-Studio-Handoff-Dateien aus dem Archiv und aus öffentlich ausgelieferten Assets entfernen.

**Erster Handgriff** ist der Start des lokalen Pilotdienstes mit den beiden Demo-Fällen. Hänge die Formularansicht zuerst an `start`, `status` und `decide` und spiele Freigeben und Überspringen durch. [Lokale Startanleitung](../../backend/README.md#mac-starten)
