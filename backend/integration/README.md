# S1-GGUF auf dem Mac

Diese Abnahme läuft separat vom Rust-Pilot mit festen Antworten. Sie verwendet PrivacyGuard S1 Q4_K_M aus dem Distil-Lauf `9f50b49f-a47f-4eaf-9d6b-230f1e37d5b8`, zusammengeführt mit `Qwen/Qwen3.5-2B` in Revision `15852e8c16360a2fea060d615a32b45270f8a8fc`. [Export und Referenzlauf](../../docs/guides/offline-s1-demo.md)

Vorausgesetzt sind macOS, Python ab 3.11, Node.js, Playwright mit Chromium und llama.cpp b11669 (`620d2225c`). Das vorhandene S1-Paket liegt in `private/s1-offline-demo/`. Falls Playwright außerhalb des Projekts installiert ist, `NODE_PATH` auf dessen `node_modules` setzen. `PRIVACYGUARD_CHROMIUM` kann einen installierten Chromium-Pfad vorgeben.

Aus dem Verzeichnis `PrivacyGuard` starten. Die Ports 18765 und 18766 müssen frei sein.

```sh
sandbox-exec -p '(version 1) (allow default) (deny network*) (allow network-inbound (local ip "localhost:*")) (allow network-outbound (remote ip "localhost:*")) (allow network-bind (local ip "localhost:*"))' \
  python3 -B backend/integration/check_gguf.py
```

Der Check kopiert GGUF, Systemprompt und Template mit `cp -c` in ein privates Verzeichnis unter `backend/integration/local/`. Er prüft ihre SHA‑256-Werte vor dem Start von llama-server und kontrolliert den geladenen Modellpfad. `SMOKE.json` enthält Prüfsummen, Startbefehl, Rohantworten und über den bestehenden PoC validierte Antworten derselben Inferenz. `browser.log` und `llama-server.log` liegen daneben.

## Mac-Abnahme am 29. November 2026

| Fall | Rohantwort | Validiertes Browserergebnis |
| --- | --- | --- |
| D2‑34, Mietinteressenten-Formular | Exakt wie das Soll-JSON. | Drei Autofills, einzelne Freigabe und Überspringen von Geburtsdatum und Einkommen, gesperrte IBAN und leere Führerscheinnummer geprüft. |
| D2‑36, Mietvertrag | Neun Vorschläge. Zusätzlich zu den sieben Soll-Stellen markiert das Modell den Namen der Hausverwaltung und das Datum der Dokumentprüfung. | Der bestehende Filter entfernt die beiden zusätzlichen Vorschläge. Die sieben Soll-Stellen werden in Originalreihenfolge geschwärzt. Der übrige Text bleibt zeichengetreu erhalten. |

Chromium bestätigte beide Browserabläufe und meldete null externe Seitenanfragen. Lokaler Prüfbericht · Browserprotokoll
