# Offline-Demo mit PrivacyGuard S1

Die Demo verwendet den bestehenden Distil-Lauf `9f50b49f-a47f-4eaf-9d6b-230f1e37d5b8`. Der Export prüfte die 192 S1-LoRA-Tensoren vor dem Zusammenführen mit `Qwen/Qwen3.5-2B` in Revision `15852e8c16360a2fea060d615a32b45270f8a8fc`. llama.cpp Build 11669 (`620d2225c`) konvertierte den zusammengeführten Stand zu BF16 und quantisierte dieses GGUF zu Q4_K_M. [Distil-Modellartefakte](https://www.distillabs.ai/docs/deployment/local-deployment/) · [Qwen-Basisrevision](https://huggingface.co/Qwen/Qwen3.5-2B/tree/15852e8c16360a2fea060d615a32b45270f8a8fc) · [llama.cpp b11669](https://github.com/ggml-org/llama.cpp/tree/b11669)

| Datei unter `private/s1-offline-demo/` | Größe | SHA-256 |
| --- | ---: | --- |
| `privacyguard-s1-Q4_K_M.gguf` | 1,27 GB | `98d2c385061fef452a53a3996afc49d9c09809bfa416c079e85218e56092da7a` |
| `privacyguard-s1-bf16.gguf` | 3,78 GB | `6a725d6304ae15eff5f2ad91f42861bb32848e2b4c07d8ab7b1ad724f96b72e5` |
| `system-prompt.txt` | 1.873 Byte | `eb8df2e3a2f4c6af2f9b07726ddff4ac47842f889308c81b45d90c151395ce0b` |

`system-prompt.txt` ist bytegleich mit dem S1-Trainingsprompt und dem Systemprompt des Distil-Inferenzclients. Beide Läufe verwendeten das Template aus dem S1-Adapter, Thinking aus, Temperatur 0, maximal 512 Ausgabetoken und eine JSON-Ausgabe. Der App-Server überprüft den Prompt-Hash und fragt bei llama.cpp den tatsächlich geladenen Dateipfad ab.

## Start auf dem Mac

`python3` und `llama-server` müssen verfügbar sein. Der bestehende Vertragsprüfer liegt im benachbarten `hackathon/privacyguard-v1`. Starte Q4_K_M im Projektordner mit dem getesteten Loopback-Profil und öffne `http://127.0.0.1:18765/`.

```sh
sandbox-exec -p '(version 1) (allow default) (deny network*) (allow network-inbound (local ip "localhost:*")) (allow network-outbound (remote ip "localhost:*")) (allow network-bind (local ip "localhost:*"))' python3 apps/text-demo/serve.py
```

Für BF16 denselben Befehl um `--model private/s1-offline-demo/privacyguard-s1-bf16.gguf` ergänzen. `apps/text-demo/check_offline.cjs` verwendet das installierte Playwright und Chromium. Für einen alternativen Chromium-Pfad gibt es `PRIVACYGUARD_CHROMIUM`, für die Prüfung des BF16-Modellpfads `PRIVACYGUARD_GGUF` mit absolutem Dateipfad.

## Abnahme am 28. November 2026

| Fall | Rohvorschläge von BF16 und Q4_K_M | Sichtbares Ergebnis der App |
| --- | --- | --- |
| D2-34 · Mietinteressenten-Formular | Beide antworten bytegleich und treffen das Soll-JSON exakt. | Drei Werte automatisch übernommen. Geburtsdatum und Einkommen erst nach Freigabe sichtbar. Beim Überspringen bleiben beide Felder leer. IBAN bleibt in beiden Abläufen gesperrt. Die Führerscheinnummer bleibt leer. |
| D2-36 · Mietvertrag | Beide liefern bytegleich dieselben neun Vorschläge. Sie enthalten alle sieben Soll-Spannen sowie einen Organisationsnamen und das Datum einer Dokumentprüfung. | Die App entfernt die beiden Nicht-PII-Vorschläge und prüft das Ergebnis gegen den JSON-Vertrag. Sie verdeckt genau die sieben Soll-Stellen in Originalreihenfolge. Der übrige Text ist zeichengetreu unverändert. |

Der Browser-Test bestätigte mit beiden GGUFs die exakten JSON-Antworten nach App-Prüfung und die sichtbaren Zustände. Er prüfte außerdem, dass ein eingetragener `[never]`-Sperrwert in der Modellanfrage fehlt und dass eine fremde HTTP-Origin abgewiesen wird. Eine simulierte fehlerhafte Antwort bestätigte, dass ein lesbares positives Injektionsflag als Warnung sichtbar bleibt. Beide Modellserver meldeten den jeweiligen absoluten GGUF-Pfad. Die macOS-Sandbox verweigerte einen Nicht-Loopback-TCP-Verbindungsversuch mit `EPERM`. Playwright protokollierte null externe Seitenanfragen.

Die Nachweise liegen unter `private/s1-offline-demo/` in `offline-network.log`, `offline-browser-Q4_K_M.log`, `offline-browser-bf16.log` und den beiden `proposal-privacyguard-s1-*.json`. Die `proposal`-Dateien enthalten Rohantwort und validierte App-Antwort für jeden Soll-Fall. Die Gleichheit wurde für diese beiden Fälle gemessen.
