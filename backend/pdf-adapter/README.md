# Lokaler PDF-Adapter für D2-34 und D2-36

Der Adapter verarbeitet die zwei synthetischen PDFs separat vom Auftragsdienst. Der erste MCP-Durchlauf verwendet den Testadapter des Dienstes. PyMuPDF entfernt Text aus den Seiteninhalten. pypdf liest und schreibt das interaktive AcroForm. ReportLab erzeugt die Prüffälle aus `../../private/issue-1-demo-cases.json`. PyMuPDF steht unter AGPL oder kommerzieller Lizenz. [PyMuPDF-Lizenz](https://pymupdf.readthedocs.io/en/latest/about.html#license-and-copyright)

## Lokaler Python-Einstiegspunkt

`pdf_adapter.py` erwartet `pathlib.Path` für Quellen und Ziele. Die SHA-256 bindet den Export an das zuvor gelesene Original. Der Dienst übergibt die geprüften Schwärzungsstellen oder die endgültig bestätigten Formularwerte.

| Aufruf | Vertrag |
| --- | --- |
| `inspect_text(source)` | SHA-256, extrahierter Originaltext und Textranges der PDF-Seiten in Reihenfolge. Der Adapter setzt zwischen Zeilen und Seiten je ein Leerzeichen. |
| `redact(source, destination, digest, spans)` | Geordnete `TextSpan(start, end, text)` mit nullbasierten Unicode-Codepoint-Offsets und exklusivem Ende im zuvor gelesenen Text. Die Offsets unterscheiden wiederholte Vorkommen. |
| `inspect_form(source)` | SHA-256 und Feldmap mit stabilen `/T`-IDs, Anzeigenamen, nullbasierten Seiten, Widgetkoordinaten, Schreibschutz und aktuellem Wert. |
| `fill_form(source, destination, digest, final_values)` | Map aus Feld-ID und endgültig bestätigtem Wert. Ausgelassene Felder des leeren Originals bleiben leer. Unbekannte IDs und Schreibversuche auf schreibgeschützte Felder lösen eine Prüfanforderung aus. |

`NeedsReview` signalisiert eine unklare Zuordnung oder fehlgeschlagene Nachprüfung. Bei zuordenbaren Formularfehlern enthält die Ausnahme die betroffene `field_id`. Dateisystem- und Parserfehler kann der Aufrufer als lokale Exportfehler behandeln. Beide Schreiboperationen öffnen die Ausgabe vor der Freigabe erneut und legen danach eine neue Zieldatei an. Das übergeordnete Zielverzeichnis muss existieren. Bereits vorhandene Zieldateien führen zu `FileExistsError`.

Der Adapter unterstützt den Aufbau der erzeugten Text-PDFs mit einfachen horizontalen Helvetica-Seiten und lehnt Zusatzstrukturen wie XMP, unbekannte Seitenressourcen und markierte Inhalte ab. Im Schwärzungsexport entfallen die Dokumentmetadaten. Für die Formularverarbeitung braucht die Vorlage leere, direkt zuordenbare Textfelder ohne vorbelegte Standardwerte. Die Demo-Vorlage markiert IBAN und Führerscheinnummer als schreibgeschützt.

## Reproduzieren

Im Ordner des Adapters mit Python 3.12, `uv` und `pdftoppm` im `PATH` ausführen.

```sh
uv venv --python 3.12
UV_CACHE_DIR="$PWD/local/uv-cache" uv pip install -r requirements.txt
.venv/bin/python check_demo.py
```

Der gebündelte Codex-Python-Runtime kann pypdf, ReportLab und Pillow bereitstellen. Der lokale Test am Mac ergänzte PyMuPDF unter `local/site-packages`. Für den gebündelten Poppler mit Homebrew-Fontconfig lassen sich `FONTCONFIG_FILE=/opt/homebrew/etc/fonts/fonts.conf` und `XDG_CACHE_HOME="$PWD/local"` für den Prüflauf setzen.

Jeder Lauf druckt den neuen Ordner `local/pdf-check-*` mit ursprünglichen und exportierten PDFs und den gerenderten PNGs. D2-36 prüft alle sieben Fundstellen in Reihenfolge, das erhaltene Schriftbild, Suche und Textauswahl, gezielte Duplikate und die Ablehnung überlappender Geometrie. Ein Zusatzfall prüft entfernte Subject-Metadaten und abgewiesene Zusatzstrukturen. D2-34 prüft Freigeben, Überspringen und beide gemischten Varianten. Die Nachprüfung vergleicht die kanonischen AcroForm-Werte, die Widgets und die gerenderte Darstellung. Unsichtbare Werte und nicht leere Standardwerte werden abgewiesen. Beide Prüfläufe sichern die Originale bytegenau ab und prüfen, dass Fehler keinen Export anlegen. Die lokalen Ausgaben sind durch `.gitignore` abgedeckt.
