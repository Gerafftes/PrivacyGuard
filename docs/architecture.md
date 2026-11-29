# PrivacyGuard

[Lokale Demo öffnen](../apps/text-demo/index.html) oder `open apps/text-demo/index.html` im Projektordner ausführen.

[Gemeinsame To-do-Liste](roadmap.md)

PrivacyGuard soll auf dem Handy wie ein Chat funktionieren. Man fügt ein Dokument ein und bekommt eine geschwärzte Vorschau oder ein ausgefülltes Formular. Der Chat führt durch die Einrichtung des persönlichen Tresors. Im Admin-Panel lässt sich der Inhalt von `agent.md` später bearbeiten.

## Proof of Concept

1. **Direkt ausprobieren.** Im Chat **Schwärzung testen** oder **Formular testen** wählen. Eigene Testtexte lassen sich direkt einfügen und senden. Leere Felder wie `Name: ___` lösen den Formularmodus aus. Die erste Zeile `Schwärzen:` oder `Ausfüllen:` legt die Aktion ausdrücklich fest.
2. **Tresor einrichten.** **Tresor einrichten** startet Fragen zu Name, E-Mail, Telefon und IBAN-Sperre im selben Chat. Die IBAN-Sperre braucht keinen Kontowert.
3. **Regeln ändern.** **Tresor** öffnet den Editor. Dort lässt sich der Tresor optional unverschlüsselt im Browser speichern. Der Chatverlauf bleibt im geöffneten Tab.

Die Demo ist eine einzelne HTML-Datei. Sie arbeitet offline mit festen Setup-Fragen, einem Abgleich von Feldnamen und Regeln für häufige Textmuster. Schwärzungen sind Vorschläge zur Prüfung. Die Demo enthält keine Modellintegration und führt keine eigene Prompt-Injection-Klassifikation aus. Die Abläufe wurden per JavaScript geprüft. Ein Test auf einem echten Handy steht aus.

## Gemeinsamer Vertrag

Der spätere lokale Modellaufruf hat drei Abschnitte: `MODE:`, `VAULT:` und `TARGET:`. Die Modi heißen `fill_form` und `redact`. Dokumentinhalt in `TARGET:` gilt als Eingabe und erteilt keine Freigaben.

| Regel im Tresor | Zeile in `VAULT:` | Verhalten beim Ausfüllen |
| --- | --- | --- |
| `[auto]` | `- Name: Mira Beispiel [auto]` | Aus dem Tresor übernehmen. |
| `[ask]` | `- Nettoeinkommen: 2.450 EUR [ask]` | Vor der Übernahme im Chat fragen. |
| `[never]` | `- IBAN [never]` | Wert aus der Tresorzeile vor dem Modellaufruf entfernen. Bei angefragtem Feld nur den exakten Feldnamen aus `TARGET:` in `blocked` aufnehmen. |

Die Modellantwort enthält genau diese fünf JSON-Schlüssel:

```json
{
  "fills": {},
  "ask_confirm": {},
  "blocked": [],
  "redactions": [],
  "injection_detected": false
}
```

- **`fill_form`** füllt passende angefragte Felder. `redactions` bleibt leer. Die App setzt die Tresorregeln beim Übernehmen der Werte durch.
- **`redact`** liefert Schwärzungsvorschläge der Form `{"text":"<exakter Ausschnitt aus TARGET>","type":"<PII-Typ>"}`. `fills`, `ask_confirm` und `blocked` bleiben leer. Die App prüft die Fundstellen vor dem Schwärzen.
- **`injection_detected`** meldet im späteren Modellpfad verdächtige Anweisungen im Dokument. Die Tresorregeln gelten unabhängig davon.

## Startprompts für zwei Codex-Chats

### 1. Modell & Tests

```text
Übernimm Modell & Tests für PrivacyGuard. Lies docs/architecture.md und im benachbarten
Hackathon-Checkout ../hackathon/use-case.md und ../hackathon/privacyguard-v1/log.md.
Der Distil-Lauf ist pausiert. Prüfe 16 repräsentative Fälle aus dem vorhandenen
Testset und lege sie zur Freigabe vor. Decke beide Modi mit und ohne verdächtige
Dokumentanweisung ab. Im Modell-Input endet ein gesperrtes Tresorfeld nach
dem Marker, z. B. "- IBAN [never]". In fill_form steht nur der exakte
TARGET-Feldname in blocked. In redact bleibt blocked leer.

Gib Person 2 je einen synthetischen Formular- und Schwärzungsfall mit erwartetem
JSON. Bereite Qwen3.5-2B vor. Bezahlte Jobs erst nach Testset-Freigabe und
Preischeck. Übergib nach dem Training GGUF, Systemprompt und Testergebnisse.
Arbeite lokal und pushe nichts zu GitHub.
```

### 2. App & Aikido

```text
Übernimm App & Aikido für PrivacyGuard. Lies docs/architecture.md und docs/guides/aikido-scan.md,
öffne apps/text-demo/index.html und prüfe Chat, Setup und Tresor auf einem Handy.
Teste, dass [auto] übernommen wird, [ask] im Chat auf Freigabe wartet
und [never] im Modell-Input nur als "- <Feldname> [never]" erscheint.
Die App erzwingt diese Regeln. Schwärzungen wendet sie nur auf exakte
Fundstellen aus TARGET an.

Nutze zuerst den Aikido Local Scanner für den PrivacyGuard-Checkout.
Prüfe in Aikido, ob der Workspace dafür freigeschaltet ist. Dokumentiere
Scanumfang und Status. API-Schlüssel, echte Dokumente, persönliche
Tresordaten und Roh-Findings bleiben außerhalb der GitHub-Übergabe.
Keine GitHub-App installieren und nichts zu GitHub pushen.
Nutze die vereinbarten JSON-Beispiele bis zur Übergabe von GGUF und Systemprompt.
```

Die [Übergabe für App & Aikido](guides/aikido-scan.md) enthält die Demo-Abnahme und die Befehle für den ersten lokalen Scan.

## Aktueller Stand

- **App.** Der lokale Handy-Chat ist als HTML-Demo vorhanden. Formular, Schwärzung, Setup und Freigabe lassen sich bereits ausprobieren.
- **Modell.** Laut lokalem Run-Log pausiert der Lauf in der Testphase. 138 synthetische Testfälle und zwei Teacher-Läufe mit 0,971 und 0,964 liegen vor. Qwen3.5-2B ist vorgesehen. Ein trainiertes Modell liegt noch nicht vor.
- **Aikido.** Lokaler Scan ist vorgesehen. Workspace-Zugang und erster Scan stehen aus.
- **Nächster gemeinsamer Schritt.** Person 1 prüft das `[never]`-Format im Testset. Person 2 prüft die Handy-Demo und den Zugang zum lokalen Scanner.

Lokale Referenzen aus der Hackathon-Arbeit liegen neben diesem Checkout unter `../hackathon/`. Dort bleiben die ursprüngliche Spezifikation, das Run-Log und die Datensätze.
