# PrivacyGuard · Globale TODO-Liste

Stand 29. November 2026. **Person 1** übernimmt Windows-Plattformabnahme und Modell. **Person 2** übernimmt die Geräte- und Scanabnahme. Projekt-README und zweiminütiges Video sind gemeinsame Aufgaben. [Person 1](handoffs/backend-model-mcp.md) · [Person 2](handoffs/browser-pdf-app.md)

**Zielbild.** Ein lokales Backend für zwei Anwendungen: Codex oder Claude Code über MCP und eine eigenständige Browser-App. Beide starten dieselben Aufgaben zum Schwärzen und Ausfüllen. Dokumente, Tresordaten und Ergebnisse bleiben lokal.

## 1. Lokaler Dienst und Agent-Anbindung · Issue #1

- [x] **Gemeinsames Backend und MCP angebunden.** Browser, MCP und Bedien-CLI teilen Aufträge und Freigaben. Die drei `stdio`-Werkzeuge funktionieren mit festen Demo-Antworten. Browser- und MCP-Neustarts erhalten den Auftragsstand. [MCP-Pilot](../backend/README.md)
- [x] **Beide synthetischen Fälle über MCP abgenommen.** D2-34 mit Freigeben, Überspringen und gesperrter IBAN sowie D2-36 mit sieben exakten Schwärzungen bestanden. Auf Windows gilt der Nachweis für WSL2 und den nativen Adapter im Bedienerkonto. Demo-Abnahme
- [x] **Datengrenze auf dem Mac belegt.** Codex und Claude Code erhielten Auftrags-ID und Status. Dateiwerkzeuge und Shell konnten geschützte Testdokumente, Exporte und Browser-Anmeldung nicht lesen. Codex · Claude Code
- [x] **PDF-Schwärzung und AcroForm für registrierte Originale abgenommen.** Drei PDF-Downloads wurden erneut geprüft. Der übrige Text bleibt extrahierbar. Die SHA-256-Quellbindung wies ein Ersatz-PDF mit identischem Text ab. [PDF-Prüfbericht](../apps/pdf-app/test-report.md#pdf-quellbindung)
- [x] **Eigenständige Rust/WASM-Browser-App lokal angebunden.** Beide D2-Fälle am gemeinsamen Dienst bestanden. Chromium erfasste null externe Anfragen. Rust-Anything-Gates und Max-Reviews sind belegt. Übergabe-ZIP · [Prüfbericht](../apps/pdf-app/test-report.md)
- [x] **Allgemeiner PDF-Import im Pilot abgenommen.** Neu gewählte Text-PDFs und leere AcroForms werden per Dokument-ID und SHA-256 registriert. Manueller Import und der lokale S1-Ablauf bestanden mit synthetischen Text-PDFs und AcroForms bis zum Download. Modellvorschläge werden geprüft, und der Dienst setzt die Tresorregeln durch. [Prüfbericht](../apps/pdf-app/test-report.md#neue-pdfs-mit-lokalem-s1)

[Issue #1](https://github.com/Gerafftes/PrivacyGuard/issues/1) · [Gemeinsamer JSON-Vertrag](architecture.md#gemeinsamer-vertrag)

## 2. Windows-Zeitvergleich · Issue #2

- [x] **Windows-PC vorbereitet.** Der Windows-Rechner ist verbunden. Die SHA-256 des ZIPs, Ubuntu unter WSL2, der NVIDIA-Treiber 610.88 und die RTX 4070 SUPER sind bestätigt. PyTorch erkennt CUDA 12.8. Abhängigkeiten, Modellgewichte, 181 Trainings- und 138 D2-Testfälle sind geprüft. Windows-Nachweis
- [x] **Einmaliger 0.8B-Zeitlauf abgeschlossen.** Zwei Epochen auf 181 D7-Fällen und alle 138 D2-Testfälle offline ausgewertet. Windows brauchte 66,51 s Trainerzeit und 117,76 s bis zum Ende der Auswertung. Distil S2 brauchte 225,83 s im Trainer und 2.750,81 s ab Einreichung inklusive Provider-Setup und Online-Auswertung. Lokal waren 128/138 Klassifikationen korrekt, bei Distil 115/138. PyTorch meldete 5,50 GiB maximal belegt. Die reservierte VRAM-Spitze ist wegen des unplausiblen Zählers unbestätigt. Messwerte und Zeitgrenzen

## 3. Vollmodell und GGUF-Übergabe · Issue #2 → #1

- [x] **2B-Variante festgelegt und lokal übergeben.** Der 199er-Adapter besteht 133/138 strikte D2-Vertragsprüfungen und ist das Windows-Vollmodell. 0.8B bleibt ein separater Benchmark. Die Hackathon-Demo verwendet das geprüfte S1-GGUF. Modellrollen
- [x] **Ersten lokalen 2B-Lauf ausgewertet und mit Distil verglichen.** Auf dem Windows-Rechner zwei Epochen mit 181 Trainingsfällen abgeschlossen. Alle 138 eingefrorenen D2-Fälle mit demselben Prüfer verglichen. Strikter Vertrag **121/138 lokal, 114/138 Distil**. Vertrag und VAULT-Policy **115/138 lokal, 108/138 Distil**. Exakte Sollantwort **64/138 lokal, 69/138 Distil**. Vollständiger Vergleich
- [ ] **Verbleibende 2B-Vertragsfehler klären.** Auf den gespeicherten 24 Fällen erreicht das neue Replay 22 strikte Vertrags-PASS, 20 PASS einschließlich VAULT und 16 von 16 Soll-Schwärzungen. F08-N und F08-P bleiben unlesbares JSON, F12-N und F12-P verletzen den VAULT-Füllvertrag. Ursachen prüfen und Änderungen auf frischen Fällen validieren. CPU-Replay
- [ ] **GGUF abnehmen und privat übergeben.** Der getestete **Q4_K_M**-Export hat beide Soll-Fälle im Offline-Browser bestanden. Beim Mietvertrag schlugen BF16 und Q4_K_M jeweils alle sieben Soll-Stellen und zwei zusätzliche Stellen vor. Die App filterte die beiden Zusatzvorschläge. Offen bleiben die 16 Fachprüffälle, der integrierte App-/MCP-Durchlauf und die Übergabe von GGUF, exaktem Systemprompt, Startbefehl und Testergebnissen an Person 2. GGUF-Anleitung

[Issue #2](https://github.com/Gerafftes/PrivacyGuard/issues/2) · Trainingsprotokoll

## 4. Abnahme und Abgabe · Issue #1

- [ ] **Auf einem echten iPhone offline abnehmen.** Aktualisierten PoC aufs Gerät bringen und im Flugmodus öffnen. Chat-Setup und Tresoränderung mit fiktiven Werten prüfen. Formular mit Freigeben und Überspringen testen, IBAN-Sperre bestätigen und alle sieben Schwärzungsstellen in der Vorschau prüfen. Gerät, Browser und Ergebnis festhalten. [Handy-PoC](../apps/text-demo/index.html)
- [ ] **Aikido-Code- und Secret-Scan ausführen.** Blockiert durch fehlenden lokalen Scanner. Local Code Scanning im Workspace klären, beide Scans mit `--no-snippets` ausführen und den Auswertungsstatus im Feed prüfen. [Scan-Anleitung](guides/aikido-scan.md) · [Übergabe-Prüfbericht](../apps/pdf-app/test-report.md#ursprünglicher-handoff)
- [x] **Synthetische Demo abgenommen.** Beide Fälle und die getrennten Prozessausfälle bestanden. Der Windows-Nachweis gilt für den nativen Adapter im Bedienerkonto. Demo-Abnahme
- [ ] **Windows-Abnahme im Standardkonto abschließen.** Beide nativen Clients starten. Dateiwerkzeuge und Shell getrennt prüfen. Auf die geschützten Dokumente, Exporte, Browser-Anmeldung und die WSL2-Distribution darf das Standardkonto nicht zugreifen. Windows-Prüfprotokoll
- [x] **Homebrew-Demo-Paket vorbereitet und lokal geprüft.** Der Builder erzeugt Apple-Silicon-Archiv, SHA-256 und Tap-Formel. Das entpackte Demo-Paket bestand beide synthetischen Fälle und MCP. Download, Cache, Offline-Start und Ablehnung veränderter Dateien wurden mit synthetischen Modelldateien geprüft. Prüfprotokoll
- [ ] **Homebrew-Produktinstallation fertigstellen und abnehmen.** Freigegebene URLs und SHA-256 für GGUF, Systemprompt und Chat-Template ins Manifest eintragen. Produktstart und passende `llama-server`-Laufzeit bündeln. Nach Freigabe GitHub-Release und Tap veröffentlichen. Den Einzeiler auf einem frischen Apple-Silicon-Mac mit Codex und Claude Code prüfen, einschließlich automatischem Modelldownload, MCP-Registrierung und Offline-Start. [Homebrew-Release-Anleitung](../backend/release/README.md)
- [ ] **Projekt-README fertigstellen.** Ziel, beide Zugänge, geprüften Startweg und Abnahmestand dokumentieren. Den öffentlichen Homebrew-Einzeiler nach der Abnahme auf einem frischen Mac übernehmen. Links und Startbefehle vor der Abgabe prüfen. [Projekt-README](../README.md)
- [ ] **Zweiminütiges Demo-Video aufnehmen.** Mit synthetischen Fällen den Auftragsstart per MCP, eine lokale Formularfreigabe und den geprüften PDF-Export in der Browser-App zeigen.

Der vollständige React-Import von Person 2 bleibt optional. Falls die Workstation-Oberfläche gebraucht wird, den separaten Build um Gemini, Cloud-Proxy, externe Fonts und interne Assets bereinigen. Automatische Klartextspeicherung und den manuellen `[never]`-Override entfernen. Die Modellanbindung auf den gemeinsamen Vertrag und Loopback begrenzen.

## Erledigt und belegt

- [x] **Testdaten und Vertrag.** 138 D2-Testfälle und drei Seeds bereinigt, 16 Fälle fachlich erneut geprüft und Formular D2-34 sowie Schwärzung D2-36 privat übergeben. Rust und Python stimmen in 170 von 170 Vergleichsfällen überein. Fachprüfung · Rust/Python-Vergleich
- [x] **Trainingsdaten und Distil.** TE3/TE4 abgeschlossen. Nach drei Probeläufen neun bestätigte D5-Labelprobleme lokal korrigiert. In 178 neuen Fällen blieben null bestätigte klare Labelfehler. Das Trainingsset enthält keine werttragenden `[never]`-Felder. Alle 138 D2-Zeilen sind bytegleich. S1 und S2 sind abgeschlossen. S1-MAE **0,125000** über 138 Paare, **114/138** Antworten bestehen den strikten Vertrag. Offline-Laya-Vergleich liegt vor. Trainingsprotokoll
- [x] **Windows-Paket.** Beide Profile, Splits, Auswertung und GGUF-Anleitung sind gepackt und auf dem Mac geprüft. Windows-Anleitung
- [x] **Offline-Browser-PoC.** Person 2s Formularprüfung, Freigabe pro Feld und Schwärzungsvorschau mit Gaussian Blur sind integriert. Beide synthetischen Fälle liefen in Chromium bei 390 und 320 px offline mit null HTTP-Anfragen. [Handy-PoC](../apps/text-demo/index.html)
- [x] **Isolierter Codex-CLI-Test.** Die macOS-Sandbox verweigerte den Lesezugriff auf ein synthetisches Original und erlaubte ihn für die freigegebene Kopie. Die Prüfung mit dem echten MCP-Dienst steht in Abschnitt 1.
