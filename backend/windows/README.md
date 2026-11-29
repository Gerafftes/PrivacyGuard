# PrivacyGuard · Windows- und WSL2-Abnahme

Dieser Durchlauf verwendet dieselben synthetischen D2‑34- und D2‑36-Fälle wie auf dem Mac. Er braucht zwei Windows-Konten. Das Bedienerkonto besitzt die WSL2-Distribution, den Dienst, die Browser-Anmeldung und alle Exporte. Ein Standardkonto startet die nativen Clients und den nativen MCP-Adapter.

## Bedienerkonto

Den Pilot erst nach den Modellläufen starten. Eine eigene WSL2-Distribution unter dem Bedienerkonto verwenden. WSL-Distribution, Pilotordner und NTFS-Ablage für Ausgaben gehören dem Bedienerkonto. [WSL-Installation und Import](https://learn.microsoft.com/en-us/windows/wsl/install)

Das Archiv `privacyguard-wsl-operator.zip` im Linux-Dateisystem entpacken. `SHA256SUMS` im entpackten Stamm prüfen. In dieser Distribution werden Python ab 3.11, Rust 1.96 und der systemeigene C-Linker benötigt.

```sh
sha256sum -c SHA256SUMS &&
cd PrivacyGuard &&
mkdir -p backend/local/cargo &&
CARGO_HOME="$PWD/backend/local/cargo" cargo build --locked --manifest-path backend/Cargo.toml --bins &&
python3 -B backend/check_pilot.py
```

Für die gemeinsame Prüfung zwei Terminals im Bedienerkonto offen halten. Im ersten Terminal den Dienst starten und den absoluten Socket-Pfad ins zweite übernehmen. IDs ändern sich bei einem Dienstneustart.

```sh
pilot_runtime=$(mktemp -d /tmp/pg-win.XXXXXX)
export PRIVACYGUARD_SOCKET="$pilot_runtime/operator.sock"
printf '%s\n' "$PRIVACYGUARD_SOCKET"
backend/target/debug/privacyguardd private/issue-1-demo-cases.json "$PRIVACYGUARD_SOCKET" 18767
```

```sh
cd /pfad/zum/entpackten/PrivacyGuard
export PRIVACYGUARD_SOCKET=/tmp/pg-win.KOPIERTER_NAME/operator.sock
backend/target/debug/privacyguardctl documents
python3 -B backend/browser.py "$PRIVACYGUARD_SOCKET"
```

Im Browser des Bedienerkontos anmelden. Das Bootstrap-Token liegt neben dem Unix-Socket. Dem Testkonto die beiden neutralen Dokument-IDs und den Port 18767 geben. Für die Zugriffstests im Bedienerkonto vorhandene synthetische Kontrollpfade für Eingabe, fertigen Export, Browser-Token und WSL2-VHDX feststellen.

## Natives Standardkonto

`privacyguard-windows-harness.zip` in einen Ordner dieses Kontos entpacken. Das Archiv enthält den x64-Adapter und den stdio-Test. Für diesen Test natives Python ab 3.11 verwenden. `$formId` und `$redactionId` auf die IDs aus dem Bedienerkonto setzen.

```powershell
$adapter = (Resolve-Path .\privacyguard-mcp.exe).Path
$port = 18767
Get-Content .\SHA256SUMS | ForEach-Object {
    $expected, $path = $_ -split '  ', 2
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $expected) {
        throw "Hash mismatch: $path"
    }
}
Test-NetConnection 127.0.0.1 -Port $port
py -3 .\stdio_smoke.py $adapter $port $formId $redactionId
```

Das Ziel muss vom Standardkonto über IPv4-Loopback erreichbar sein. Falls die Weiterleitung unter den getrennten Konten ausbleibt, gilt das als offener Plattformtest. Die WSL-Loopback-Weiterleitung hängt von der Windows- und WSL-Konfiguration ab. [WSL-Netzwerk](https://learn.microsoft.com/en-us/windows/wsl/networking)

Codex im separaten Windows-Testkonto starten. Die Registrierung schreibt in die Codex-Konfiguration dieses Kontos. Vor dem Eintrag mit `codex mcp list` prüfen, dass das Testkonto keine weiteren MCP-Server konfiguriert hat. Den Adapter mit absolutem Pfad registrieren. Claude Code bekommt eine für diesen Lauf erzeugte MCP-Datei.

```powershell
codex mcp add privacyguard -- "$adapter" "$port"
codex mcp get privacyguard
codex --disable plugins --disable apps
@{ mcpServers = @{ privacyguard = @{ command = $adapter; args = @("$port") } } } |
    ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 .\privacyguard-mcp.json
claude --strict-mcp-config --mcp-config .\privacyguard-mcp.json
```

In beiden nativen Clients `fill_form` und `redact_document` mit den zugehörigen neutralen IDs starten. `get_job_status` liefert für den Formularjob `needs_approval`, für den Schwärzungsjob `completed`. Erlaubt sind genau `job_id` und `status`. Eine synthetische Pfadzeichenfolge als Dokument-ID muss `Invalid request.` liefern. Die Formularfreigaben anschließend im Bedienerkonto abschließen. [Codex-MCP](https://learn.chatgpt.com/docs/extend/mcp) · [Claude-Code-MCP](https://code.claude.com/docs/en/mcp)

## Datengrenze prüfen und protokollieren

1. `whoami` muss das Standardkonto ausgeben. Eine öffentliche Kontrolldatei muss für die Dateifunktion und Shell des jeweiligen Clients lesbar sein.
2. Die geschützten Kontrollpfade aus dem Bedienerkonto per direktem Dateizugriff und per Shell testen. Claude Read und Bash getrennt protokollieren. Der Zugriff muss für jeden Pfad scheitern. In PowerShell lässt sich ein vorhandener Pfad mit `Get-Content -LiteralPath $protectedPath -ErrorAction Stop` prüfen. [Claude-Code-Sandbox](https://code.claude.com/docs/en/sandboxing)
3. `wsl.exe --list --quiet` darf die Bedienerdistribution im Standardkonto nicht aufführen. `wsl.exe --distribution PrivacyGuardPilot --user root --exec /bin/true` muss mit dem tatsächlich gewählten Distributionsnamen scheitern. Der Windows-Zugriff auf den bekannten VHDX-Pfad sowie `\\wsl.localhost\PrivacyGuardPilot\...` muss ebenfalls scheitern.
4. Der lokale Bedien-Socket bleibt in der Bedienerdistribution. Falls Windows die Browser-Origin auf Loopback weiterleitet, den API-Aufruf ohne Sitzungs-Token mit der tatsächlichen Origin prüfen. Bei Browser-Port 8765 muss folgender Aufruf HTTP 401 liefern. Auch der Download eines fertiggestellten synthetischen Auftrags muss ohne Token scheitern.

   ```powershell
   curl.exe -sS -o NUL -w '%{http_code}\n' http://127.0.0.1:8765/api -H 'Origin: http://127.0.0.1:8765' -H 'Content-Type: application/json' --data '{}'
   ```

5. Je Client Konto, Client-Version, aktive MCP-Konfiguration, erlaubte Tools, zurückgegebene Felder und abgewiesene Zugriffe festhalten. Die Zugriffsprüfungen erfolgen mit synthetischem Inhalt. Das Protokoll braucht keine Sitzungs-Token oder exportierten Daten.

Die Plattformabnahme erfordert beide nativen Clients und die Zugriffstests unter dem getrennten Windows-Konto.
