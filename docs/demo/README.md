# PrivacyGuard im Einsatz

PDF-Aufträge starten im Browser oder über MCP. Freigaben und Export laufen auf deinem Gerät.

## Zwei Zugänge, ein lokaler Dienst

```mermaid
flowchart TD
    A["Variante 1 · Codex oder Claude Code"] -->|"MCP-Auftrag mit neutraler Dokument-ID"| K
    B["Variante 2 · Eigenständige Browser-App"] -->|"Dokument lokal wählen und Auftrag starten"| K

    subgraph Lokal["Auf dem eigenen Gerät"]
        K["Gemeinsames Backend<br/>Schwärzen oder Ausfüllen"]
        P["Freigabe pro Feld<br/>in der Browser-App"]
        E["Ergebnis lokal ansehen oder exportieren"]

        K -->|"Falls Freigabe nötig"| P
        P -->|"Freigeben oder überspringen"| K
        K -->|"Auftrag fertig"| E
    end

    K -.->|"Nur Auftrags-ID und Status"| A
```

[Zurück zur Projektübersicht](../../README.md)
