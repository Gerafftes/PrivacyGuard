# PrivacyGuard · Übergabe für App & Aikido

**Ziel** ist eine vorführbare Handy-Demo und ein erster lokaler Aikido-Code-Scan. Der HTML-Prototyp läuft offline. Training und Modellintegration sind spätere Schritte.

## 1. Demo am Handy prüfen · etwa 15 Minuten

Sobald dir der lokale Checkout vorliegt, öffne `apps/text-demo/index.html` im Browser. Die Projektdatei `docs/architecture.md` beschreibt die Tresorregeln und das gemeinsame JSON-Format.

- [ ] **Setup.** Die Fragen erscheinen im Chat. Werte lassen sich danach unter **Tresor** in `agent.md` bearbeiten.
- [ ] **Formular.** Mit **Formular testen** den Namen übernehmen und Einkommen zunächst zurückhalten. Freigabe und Überspringen prüfen. Die IBAN bleibt gesperrt.
- [ ] **Schwärzung.** Mit **Schwärzung testen** die Vorschau mit dem Original vergleichen. Die erwarteten Textstellen sind abgedeckt. Der übrige Inhalt bleibt lesbar.

## 2. Aikido lokal starten · etwa 20 Minuten mit Workspace-Zugang

1. In Aikido den Workspace öffnen und **Local Code Scanning** prüfen. Dort den ARM64-Installer für Apple Silicon herunterladen und einen Local-Scanner-Token erzeugen. Nach der Installation `aikido-local-scanner --help` prüfen. [Aikido-Workspace](https://app.aikido.dev/) · [Aikido-Anleitung für macOS](https://help.aikido.dev/code-scanning/local-code-scanning/mac-setup-for-local-code-scanning)
2. **Den Scanstand als eigene Quellkopie vorbereiten.** Aus dem PrivacyGuard-Checkout ausführen. Der Snapshot enthält die aktuelle Arbeitskopie inklusive unversioniertem, nicht ignoriertem Quellcode. Die Quellkopie enthält auch die PDF-App unter `apps/pdf-app/`. Archivoriginale, Modelle, lokale Laufzeitdaten und Testausgaben gehören außerhalb des Scanordners.

   ```sh
   scan_dir=$(mktemp -d /tmp/privacyguard-aikido.XXXXXX)
   python3 - "$scan_dir" <<'PY'
   import os
   import shutil
   import subprocess
   import sys
   from pathlib import Path

   root = Path.cwd().resolve()
   target = Path(sys.argv[1])
   if not (root / "backend" / "Cargo.toml").is_file():
       raise SystemExit("Bitte im PrivacyGuard-Checkout starten.")
   raw = subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"])
   paths = {Path(os.fsdecode(item)) for item in raw.split(b"\0") if item}
   excluded = {".git", "private", "local", "target", "dist", "web-dist", "fixtures", "node_modules", "models", "datasets"}
   suffixes = {".zip", ".gz", ".gguf", ".safetensors", ".pem", ".key", ".p12", ".pfx"}

   def copy(source, entry):
       if source.is_symlink() or not source.is_file() or source.resolve() != source:
           raise SystemExit(f"Scan-Datei ist keine reguläre Quelldatei: {entry}")
       destination = target / entry
       destination.parent.mkdir(parents=True, exist_ok=True)
       shutil.copyfile(source, destination)

   for entry in sorted(paths):
       if excluded.intersection(entry.parts) or entry.name.startswith(".env") or entry.suffix in suffixes:
           raise SystemExit(f"Scan-Umfang prüfen: {entry}")
       copy(root / entry, entry)

   (target / ".privacyguard-snapshot-ready").touch()
   print(f"{len(paths)} Dateien in {target}")
   PY
   ```

3. **Code und Secrets scannen.** Den Local-Scanner-Token im Terminal verdeckt eingeben. `--no-snippets` hält Quellcodeausschnitte lokal. Aikido erhält die Scanergebnisse. Der Branchname `local-preflight` kennzeichnet die Arbeitskopie. [Offizielle CLI-Optionen](https://help.aikido.dev/code-scanning/local-code-scanning/cli-options-for-local-scanner)

   ```sh
   (
     test -f "$scan_dir/.privacyguard-snapshot-ready" || exit 1
     printf 'Aikido-Scanner-Token eingeben: '
     read -rs AIKIDO_API_KEY
     printf '\n'
     test -n "$AIKIDO_API_KEY" || exit 1
     export AIKIDO_API_KEY
     aikido-local-scanner scan "$scan_dir" --repositoryname PrivacyGuard \
       --branchname local-preflight --scan-types code secrets --no-snippets
   )
   ```

4. **Für beide Scanner den Feed prüfen.** Pro Scan Umfang, Datum, Auswertungsstatus und bereinigte Korrekturpunkte festhalten. Fehlende Auswertung und null Findings separat dokumentieren. Vor der Homebrew-Veröffentlichung den Scan mit einer frischen Quellkopie des freigegebenen Release-Stands wiederholen.

## 3. Übergabe

- [ ] Demo-Abnahme kurz festhalten und offene Punkte nennen.
- [ ] Aikido-Scanstatus und bereinigte Zusammenfassung festhalten. Echte Dokumente, persönliche Tresordaten, Trainingsdaten, Schlüssel und Roh-Findings bleiben außerhalb der öffentlichen Übergabe.
- [ ] Von **Modell & Tests** zwei synthetische Beispiele mit erwartetem JSON übernehmen. Für die spätere Integration werden GGUF und Systemprompt getrennt übergeben.

Der Checkout bleibt vorerst lokal. Sobald der Code für GitHub freigegeben ist, sollen die Projektdatei, die Demo und diese Übergabe dort zusammen verfügbar sein.
