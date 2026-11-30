# PrivacyGuard · Homebrew-Release vorbereiten

Die öffentliche Homebrew-Formel liegt in [`Formula/privacyguard.rb`](../../Formula/privacyguard.rb). Installation und Tap-Wechsel stehen in der [Homebrew-Anleitung](../../docs/homebrew/README.md). Die Formel installiert Python 3.12 als Abhängigkeit. Das Paket enthält die PrivacyGuard-Programme und die zum Modell getestete `llama-server`-Laufzeit.

## Modell und Produkt bereitstellen

Ein Release-Verzeichnis vorbereiten. `model-manifest.json` nach [der Vorlage](model-manifest.example.json) anlegen. URLs müssen die veröffentlichten, versionierten Dateien liefern. SHA-256 für das exakte GGUF, den Systemprompt und das Chat-Template eintragen.

```text
product-release/
  model-manifest.json
  start-product
  runtime/
    llama-server
  app/                        optional, zum Beispiel Browser-Build und Startdateien
```

`start-product` und `runtime/llama-server` müssen ausführbar sein. Die Laufzeitdateien in `runtime/` müssen nach dem Entpacken an ihrem relativen Pfad arbeitsfähig sein. Dazu gehören bei Bedarf die passenden dynamischen Bibliotheken und Lizenzdateien des Builds. Das Staging-Verzeichnis enthält die freigegebenen Dateien für dieses öffentliche Paket.

`privacyguard start` prüft die gespeicherten Modell-Dateien vor dem Start und übergibt dem Produkt-Einstiegspunkt diese Werte:

| Variable | Wert |
| --- | --- |
| `PRIVACYGUARD_MODEL` | Absoluter Pfad zur geprüften GGUF-Datei |
| `PRIVACYGUARD_SYSTEM_PROMPT` | Absoluter Pfad zum Systemprompt |
| `PRIVACYGUARD_CHAT_TEMPLATE` | Absoluter Pfad zum Chat-Template |
| `PRIVACYGUARD_LLAMA_SERVER` | Absoluter Pfad zur mitgelieferten Laufzeit |
| `PRIVACYGUARD_MCP_PORT` | `18767`, der lokale Port für den nativen Adapter |

Der Produkt-Einstiegspunkt startet die fertige Modellanbindung und die Bedienzugänge. Der MCP-Adapter startet als separater Prozess und verbindet sich mit `127.0.0.1:18767`. `setup` speichert die Dateien unter `~/.local/share/privacyguard/models/`. Bei identischer Modellversion und identischen Prüfsummen werden vorhandene Downloads wiederverwendet. `PRIVACYGUARD_DATA_DIR` kann diesen Speicherort setzen.

## macOS-Archiv erzeugen

Aus dem PrivacyGuard-Checkout auf Apple Silicon bauen. Der Build verwendet den Rust-Vertragsprüfer unter `vendor/privacyguard-contract/`.

Der separate Archiv-Builder benötigt `backend/release/demo-fixtures.json` im Checkout. Die Fixture stammt aus dem gepinnten [Quellarchiv `privacyguard-0.1.0-corresponding-source.tar.gz` des Releases `v0.1.0`](https://github.com/Gerafftes/PrivacyGuard/releases/download/v0.1.0/privacyguard-0.1.0-corresponding-source.tar.gz) mit SHA-256 `151e15aa1a9f30d2ee7c981ca4b0481b27786da90575d238aaf67faf78db4a0e`. Im Archiv liegt sie unter `privacyguard-0.1.0-source/backend/release/demo-fixtures.json`.

```sh
mkdir -p backend/local/cargo
CARGO_HOME="$PWD/backend/local/cargo" cargo build --release --locked \
  --manifest-path backend/Cargo.toml --bins
python3 -B backend/release/build_macos.py \
  --tag v0.1.0 --product /pfad/zum/product-release \
  --out backend/local/releases/v0.1.0
```

Den Tag durch die tatsächliche Release-Version ersetzen. Der Builder erzeugt drei zusammengehörige Artefakte:

| Artefakt | Ziel |
| --- | --- |
| `privacyguard-<version>-macos-arm64.tar.gz` | Asset im passenden GitHub Release von `Gerafftes/PrivacyGuard` |
| `SHA256SUMS` | Prüfsumme für das Release-Archiv |
| `Formula/privacyguard.rb` im Ausgabeverzeichnis | Installationsrezept für dieses separat gebaute Archiv |

Die erzeugte Formel enthält Download-URL und Prüfsumme des separaten Archivs. Das öffentliche Bottle wird über die Formel im Repository aus dem gepinnten Quellarchiv gebaut. Für die Veröffentlichung den [Homebrew-Workflow](../../.github/workflows/homebrew-smoke.yml) in `Gerafftes/PrivacyGuard` ausführen. `build` baut und testet das Paket, `pour` installiert das veröffentlichte Paket auf einem frischen Apple-Silicon-Runner. [GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)

## Heute lokal prüfen

Ohne `--product` erzeugt der Builder ein Paket der synthetischen Text-Demo mit festen Antworten. Im entpackten Ordner lässt sich `./privacyguard demo` mit Python ab 3.11 direkt starten. Der Browser zeigt beide synthetischen Fälle. Das Terminal zeigt die neutralen MCP-Dokument-IDs und beim interaktiven Start den lokalen Browser-Anmeldecode. Die Demo lässt sich mit Strg+C beenden.

```sh
python3 -B -m unittest discover -s backend/release -p 'test_release.py'
pilot_output=$(mktemp -d /tmp/pg-release.XXXXXX)
python3 -B backend/release/build_macos.py --tag v0.1.0 \
  --out "$pilot_output/demo-v0.1.0"
```

Für den finalen Release müssen die URLs und Prüfsummen der fertigen Modell-Dateien sowie der getestete Produkt-Einstiegspunkt und die passende Laufzeit vorliegen. Die aktuellen Mac-Artefakte sind für Apple Silicon.
