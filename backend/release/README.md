# PrivacyGuard · Homebrew-Release vorbereiten

Der Einzeiler für das öffentliche README nach Veröffentlichung des Produkt-Releases lautet:

```sh
brew install gerafftes/privacyguard/privacyguard && privacyguard setup codex && privacyguard start
```

Für Claude Code `setup claude` verwenden. `setup` ohne Client lädt das Modellpaket für den reinen Browserbetrieb. Für den Einzeiler sind Homebrew und der gewählte Client erforderlich. Das Paket enthält die PrivacyGuard-Programme und die zum Modell getestete `llama-server`-Laufzeit. Die Formel installiert Python 3.12 als Abhängigkeit.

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

## Archiv und Tap erzeugen

Aus dem PrivacyGuard-Checkout auf Apple Silicon bauen. Der Build verwendet den Rust-Vertragsprüfer unter `vendor/privacyguard-contract/`.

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
| `homebrew-privacyguard/Formula/privacyguard.rb` | `Formula/privacyguard.rb` im GitHub-Tap `Gerafftes/homebrew-privacyguard` |

Die erzeugte Formel enthält die Download-URL und Prüfsumme desselben Archivs. Nach der Freigabe Release-Dateien und Formel veröffentlichen. Den Einzeiler auf einem frischen Mac durchspielen und anschließend ins öffentliche README übernehmen. [GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases) · [Homebrew-Taps](https://docs.brew.sh/Taps)

## Heute lokal prüfen

Ohne `--product` erzeugt der Builder ein Paket der synthetischen Text-Demo mit festen Antworten. Im entpackten Ordner lässt sich `./privacyguard demo` mit Python ab 3.11 direkt starten. Der Browser zeigt beide synthetischen Fälle. Das Terminal zeigt die neutralen MCP-Dokument-IDs und beim interaktiven Start den lokalen Browser-Anmeldecode. Die Demo lässt sich mit Strg+C beenden.

```sh
python3 -B -m unittest discover -s backend/release -p 'test_release.py'
pilot_output=$(mktemp -d /tmp/pg-release.XXXXXX)
python3 -B backend/release/build_macos.py --tag v0.1.0 \
  --out "$pilot_output/demo-v0.1.0"
```

Für den finalen Release müssen die URLs und Prüfsummen der fertigen Modell-Dateien sowie der getestete Produkt-Einstiegspunkt und die passende Laufzeit vorliegen. Die aktuellen Mac-Artefakte sind für Apple Silicon.
