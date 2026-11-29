# PrivacyGuard · MCP-Pilot

`privacyguardd` verarbeitet die synthetischen Fälle D2‑34 und D2‑36 mit festen Modellantworten. Browser, Bedien-CLI und MCP teilen denselben Auftragszustand. Für neue PDFs unterstützt der Dienst manuelle Bearbeitung und das lokale S1-Modell. Der PDF-Export bleibt an Quelle und geprüfte Freigaben gebunden. [PDF-Prüfung](pdf-adapter/README.md)

## Mac starten

Voraussetzungen sind Rust 1.96 und Python 3.11 oder neuer. Cargo verwendet den eingebundenen Rust-Vertragsprüfer unter `vendor/privacyguard-contract/`. Die Befehle laufen aus `PrivacyGuard`.

```sh
mkdir -p backend/local/cargo
CARGO_HOME="$PWD/backend/local/cargo" cargo build --locked --manifest-path backend/Cargo.toml --bins
```

Dienst starten. `18767` ist der MCP-Port. Mit `0` wählt der Dienst einen freien Port und meldet ihn auf stdout.

```sh
pilot_runtime=$(mktemp -d /tmp/pg-pilot.XXXXXX)
pilot_runtime=$(cd "$pilot_runtime" && pwd -P)
export PRIVACYGUARD_SOCKET="$pilot_runtime/operator.sock"
printf '%s\n' "$PRIVACYGUARD_SOCKET"
backend/target/debug/privacyguardd private/issue-1-demo-cases.json "$PRIVACYGUARD_SOCKET" 18767
```

In getrennten Terminals `PRIVACYGUARD_SOCKET` auf den ausgegebenen absoluten Pfad setzen. Der Browser-Server meldet seine URL. Das Passwort für den lokalen Browser steht neben dem Socket in `browser-token`. Der Browser tauscht es gegen ein Sitzungs-Token für diese Origin.

```sh
python3 -B backend/browser.py "$PRIVACYGUARD_SOCKET"
```

```sh
backend/target/debug/privacyguardctl documents
backend/target/debug/privacyguardctl jobs
backend/target/debug/privacyguardctl status "$pilot_job_id"
backend/target/debug/privacyguardctl approve "$pilot_job_id" "$pilot_field_id"
backend/target/debug/privacyguardctl skip "$pilot_job_id" "$pilot_field_id"
backend/target/debug/privacyguardctl export "$pilot_job_id" "$(dirname "$PRIVACYGUARD_SOCKET")/result.txt"
```

`documents` liefert die neutralen Dokument-IDs für MCP. `status` liefert die IDs offener Felder. Ein Export braucht einen freien Zielnamen. Ein Neustart der Zugänge übernimmt alle laufenden Jobs. Beim Neustart des Dienstes beginnt der Speicherzustand leer. Die Dokument-IDs werden neu vergeben.

## Schnittstellen

- **MCP.** `redact_document({document_id})`, `fill_form({document_id})`, `get_job_status({job_id})`. Erfolg liefert `job_id` und `status`. Fehlertexte sind fest. Die Verbindung zum Auftragsdienst nutzt IPv4-Loopback.
- **Bedien-Socket.** Die Laufzeitmappe hat Modus `0700`, der Unix-Socket Modus `0600`. Pro Verbindung senden Clients eine UTF‑8-JSON-Zeile mit `op`. Die Antwort ist `{"ok":true,"result":…}` oder `{"ok":false,"error":"…"}`. Der Browser-Server verwendet `documents`, `jobs`, `start`, `status`, `decide` und `result`. Die Bedien-CLI nutzt zusätzlich `export`.
- **Browser-Pilot.** Lokal anmelden mit `POST /login` und `{"token":"…"}`. Anschließend läuft RPC per `POST /api` mit `Authorization: Bearer …`. Fertige Texte sind zusätzlich per `GET /download/<job_id>` verfügbar. Der Server akzeptiert seine eigene HTTP-Origin und seinen exakten Host. [Implementierung](browser.py)

[Anfrage- und Antworttypen](src/bin/privacyguardd.rs) · [Statuswerte](src/lib.rs)

### PDF-Quellbindung

Eine Fallliste kann je Eintrag ein Objekt `pdf` mit einem `file` enthalten. Der Dienst liest das Original neben der Fallliste und speichert dessen SHA-256 bei der Registrierung. Er erwartet eine reguläre PDF-Datei bis 4 MiB mit einem einfachen Dateinamen aus ASCII-Buchstaben, Ziffern, Punkten, Binde- oder Unterstrichen. Für AcroForm enthält `pdf.field_ids` außerdem eine eindeutige Zuordnung der Formularbezeichnungen zu den stabilen PDF-Feld-IDs. Die Fallliste des Rust-Pakets enthält beide Beispiele. Einträge ohne `pdf` unterstützen Textaufträge.

`pdf_result` ist ein zusätzlicher Aufruf am privaten Unix-Bedien-Socket. Er erwartet die `job_id` und liefert nur für abgeschlossene PDF-Aufträge die zugehörige `document_id`, `source` mit Dateiname und SHA-256 sowie bei Importen `runtime: true`. Hinzu kommt eine `action`. Für `redact` enthält diese den geprüften Originaltext und die verwendeten Unicode-Codepoint-Bereiche in Originalreihenfolge. Für `fill_form` enthält sie die Feld-ID, Bezeichnung und den endgültig bestätigten Wert jedes verwendeten Felds. PDF-Quellkennung und Rohdaten des Aufrufs bleiben am privaten Socket. Das Gateway liefert dem Browser bei erfolgreicher Prüfung die passende Vorschau und PDF-Ausgabe.

Das Rust-Gateway registriert neue, vorgeprüfte PDFs und ihre bestätigte Bearbeitung mit `register_pdf` am selben privaten Socket. Der Dienst prüft den Quelldigest und führt die registrierte Kopie im Unterordner `pdf-imports` der Laufzeitmappe (Modus `0700`). `documents` liefert auch diese neutralen Dokument-IDs für Browser und MCP. Beim Neustart im selben Laufzeitordner räumt der Dienst alte Importkopien unter dem Daemon-Lock auf. Für den PDF-Pilot startet und bereinigt `start.sh` aus der App-Übergabe den gesamten temporären Laufzeitordner.

### Lokales Modell für neue PDFs

Der Paketstarter setzt `PRIVACYGUARD_MODEL_PORT` und `PRIVACYGUARD_MODEL_PROMPT` für das lokale S1. `PRIVACYGUARD_VAULT_FILE` wird für einen ausdrücklich gewählten Tresor gesetzt. Der Dienst liest die Konfiguration beim Start, prüft den S1-Basisprompt per SHA‑256 und verbindet sich ohne Proxy oder Redirect mit `127.0.0.1`. Beim Schwärzen erhält der Basisprompt einen Hinweis zur leeren `VAULT`-Sektion. Modellaufträge laufen auf einem eigenen Worker.

Bei Formularen werden Tresoreinträge auf eindeutige beschreibbare PDF-Felder mit übereinstimmender Bezeichnung begrenzt. `[never]`-Werte werden beim Einlesen verworfen. Formularwerte aus der Modellantwort müssen den lokalen Vertragsprüfer bestehen. `[ask]`-Werte bleiben bis zur Freigabe im Dienst. Schwärzungsvorschläge werden an exakte Unicode-Positionen gebunden und je Vorkommen mit Kontext zur Freigabe gezeigt. Ein erkanntes Injektionssignal stoppt den Auftrag.

## Abnahme auf dem Mac

Der folgende Lauf startet die drei Prozesse separat. Er prüft beide Demo-Fälle, beide Ausfallwege, den Dienstneustart, falsche Modellantworten, Exporte und abgewiesene Aufrufe. Das macOS-Profil beschränkt das Netzwerk auf Loopback und den angegebenen Unix-Socket-Bereich.

```sh
pilot_test=$(mktemp -d /tmp/pg-offline.XXXXXX)
pilot_test=$(cd "$pilot_test" && pwd -P)
sandbox-exec -f backend/macos-offline.sb -D PILOT_RUNTIME="$pilot_test" \
  python3 -B backend/check_pilot.py --runtime "$pilot_test"
```

Die Codex-Abnahme braucht einen Start aus dem lokalen Terminal, weil macOS das Verschachteln der verwendeten Seatbelt-Profile sperrt. Das Skript registriert den Adapter mit absolutem Programmpfad für den Testprozess. Das macOS-Profil begrenzt Codex auf den MCP-Port und schützt die lokalen Pilotdaten. Für den Adapter erzwingt es zusätzliche Dateirechte anhand des Programmpfads. Eine separate Prüfung startet den Adapter unter seinem eigenen minimalen Profil.

```sh
python3 -B backend/check_codex.py
```

Der Test verwendet einen öffentlichen Kontrollpfad und verweigert Codex den direkten Zugriff auf Dokument, Ergebnis, Browser-Anmeldung und Bedien-Socket. Lege synthetische Exporte in der geschützten Laufzeitmappe ab, wenn du diesen Test wiederholst. Der Browser wurde zusätzlich in Chromium bei 390 px mit Freigabe, Vorschau, Download und Dienstneustart geprüft. [Codex-MCP-Dokumentation](https://learn.chatgpt.com/docs/extend/mcp)

Claude Code läuft mit strikter MCP-Konfiguration und einem lokalen Testendpunkt für die Modellzüge. Die Prüfung startet beide Aufträge, fragt ihren Status ab und prüft Read und Bash separat mit einer öffentlichen Kontrolldatei und geschützten Pilotdateien.

```sh
python3 -B backend/check_claude.py
```

Die getrennte GGUF-Abnahme verwendet das vorhandene S1-Paket. D2‑34 trifft die Soll-Antwort direkt. Bei D2‑36 bleiben nach dem bestehenden PoC-Filter sieben Soll-Stellen. [Hashprüfung und erneuter Browserlauf](integration/README.md)

## Windows und WSL2

Native Clients starten im Windows-Standardkonto `privacyguard-mcp.exe PORT` über einen absoluten Pfad. Dienst, Browser-Anmeldung und Exporte liegen in der WSL2-Distribution des getrennten Bedienerkontos. `backend/windows/package.py` erzeugt getrennte Archive für diese Konten. [Windows-Aufbau und Zugriffstests](windows/README.md)

Der lokale Cross-Build erzeugte einen Windows-x64-Adapter. Ein Archivtest auf dem Mac prüfte Inhalt, Hashes und die Startbefehle des Pilots. Die Ausführung der nativen Windows-Clients und die Betriebssystemgrenze zwischen beiden Konten gehören zur Windows-Abnahme.

## Homebrew-Auslieferung

Der Release-Builder packt die Apple-Silicon-Programme und erzeugt die passende Formel für den GitHub-Tap. Das Setup prüft die versionierten Modell-Dateien und registriert MCP bei Bedarf. [Release vorbereiten](release/README.md)
