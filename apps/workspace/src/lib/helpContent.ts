import type { Language } from '../types/privacy';

export const helpContent = {
  de: {
    openBtn: 'Hilfe & Knöpfe',
    title: 'Hilfe, Beispiele & Einführung',
    subtitle:
      'Alles einfach erklärt — ohne Fachchinesisch. Hier findest du kurze Beispiele für jedes Werkzeug und kannst jederzeit die Einführung neu starten.',
    closeBtn: 'Schließen',
    jumpBtn: 'Öffnen',
    searchPlaceholder: 'Suchen (z. B. IBAN, PDF, Word, Passwort)...',
    clearSearch: 'Zurücksetzen',
    noResultsTitle: 'Nichts gefunden',
    noResultsDesc: 'Versuche ein anderes Suchwort oder wähle „Alle Bereiche“.',
    directoryTitle: 'Schnell-Sprung',
    legendTitle: 'Die 3 einfachen Regeln',
    controlsCountLabel: 'Knöpfe',
    exampleLabel: 'Beispiel',
    tutorialCardTitle: 'Kurze Einführung (Tutorial)',
    tutorialCardDesc:
      'Neu hier oder kurz vergessen, wie alles zusammenspielt? Starte die 4-Schritte-Einführung jederzeit noch einmal.',
    tutorialStartBtn: 'Tutorial starten',
    redactorVsPdf: {
      title: 'Unterschied: #redactor vs. #pdf',
      subtitle:
        '#redactor arbeitet auf reinem Text (aus beliebigen Dateiformaten), während #pdf das echte PDF-Dokument inklusive Original-Layout und ausfüllbarer Formularfelder bearbeitet.',
      colTopic: 'Merkmal',
      colRedactor: '#redactor (Schwärzer)',
      colPdf: '#pdf (PDF & Ausfüll-PDF)',
      rows: [
        {
          topic: 'Wofür gedacht?',
          redactor: 'Texte, E-Mails, Verträge & Logs schnell bereinigen und teilen',
          pdf: 'Echte PDF-Dateien dauerhaft schwärzen oder PDF-Formulare ausfüllen',
        },
        {
          topic: 'Eingabe',
          redactor: 'Alle 13+ Formate (.txt, .md, .docx, .doc, .odt, .rtf, .pdf, .html, .csv, .pgenc …) oder eingefügter Text',
          pdf: 'PDF-Dateien (.pdf) bis 4 MiB und 32 Seiten',
        },
        {
          topic: 'Original-Layout',
          redactor: 'Nein — arbeitet auf dem ausgelesenen Text',
          pdf: 'Ja — rendert jede PDF-Seite originalgetreu',
        },
        {
          topic: 'Art der Schwärzung',
          redactor: 'Ersetzt Textstellen durch ████, [REDACTED] oder Platzhalter ([PERSON_1])',
          pdf: 'Entfernt die freigegebenen Textstellen aus der PDF-Datei und prüft den Export',
        },
        {
          topic: 'Extras',
          redactor: 'Umkehrbare Platzhalter, Kopieren / .txt / .md / .pgenc / Drucken',
          pdf: 'AcroForms manuell oder mit den Regeln der beim Dienststart gewählten agent.md ausfüllen',
        },
      ],
      ruleLabel: 'Kurzregel',
      ruleText:
        'Für reinen Text (Word, E-Mail, Vertrag, Chat) → #redactor. Für echte PDFs im Original-Layout (Kontoauszug, Bescheid, Ausfüll-Antrag) → #pdf.',
    },
    quickSteps: [
      {
        num: '1',
        title: 'Daten eintragen',
        desc: 'Trage im Daten-Tresor Name, Adresse oder IBAN ein und wähle pro Feld: Grün (Immer), Gelb (Fragen) oder Rot (Nie).',
      },
      {
        num: '2',
        title: 'Datei oder Text einfügen',
        desc: 'Lade Formulare, Verträge, Word- oder PDF-Dateien hoch — alles passiert lokal auf deinem Gerät.',
      },
      {
        num: '3',
        title: 'Prüfen & sicher nutzen',
        desc: 'Bestätige gelbe Rückfragen mit einem Klick, rote Geheimnisse bleiben immer geschützt.',
      },
    ],
    filters: {
      all: 'Alle Bereiche',
      chrome: 'Bedienleiste',
      everyday: 'Alltag',
      advanced: 'Profi-Tools',
    },
    sections: [
      {
        id: 'chrome',
        group: 'chrome' as const,
        title: 'Obere Leiste & Fußzeile',
        channel: 'überall',
        summary:
          'Wechsle Sprache und Design oder sperre den Tresor. Die Fußzeile zeigt den Status der lokalen Verarbeitung.',
        example:
          'Textfunktionen laufen im Browser. Für PDF-Aufträge muss der lokale PrivacyGuard-Dienst laufen.',
        controls: [
          {
            label: 'PrivacyGuard (Logo)',
            desc: 'Bringt dich mit einem Klick zurück zur Startseite.',
          },
          {
            label: 'DE / EN & LIGHT / DARK',
            desc: 'Wechselt zwischen Deutsch/Englisch und hellem/dunklem Design.',
          },
          {
            label: 'Sperren',
            desc: 'Sperrt deinen Daten-Tresor sofort. Zum Entsperren brauchst du deine Passphrase (einstellbar direkt hier oben).',
          },
          {
            label: 'Fußzeile (unten)',
            desc: 'Zeigt ehrlich an, wie viele Bytes wirklich an eine Cloud gesendet wurden und wie viele Datenlecks gestoppt wurden.',
          },
        ],
      },
      {
        id: 'overview',
        group: 'everyday' as const,
        targetTab: 'overview' as const,
        title: 'Übersicht (Startseite)',
        channel: '#start',
        summary:
          'Dein ruhiges Cockpit: Du siehst sofort deinen aktiven Modus, wie viele Daten geschützt sind, und springst direkt zum gewünschten Werkzeug.',
        example:
          'Falls du aus Versehen eine IBAN auf „Immer teilen“ gesetzt hast, erscheint hier sofort ein gelber Warnhinweis mit Direkt-Knopf zum Reparieren.',
        controls: [
          {
            label: '4 Status-Kacheln',
            desc: 'Zeigen dein aktives Profil und wie viele Felder auf Grün (auto), Gelb (ask) und Rot (never) stehen.',
          },
          {
            label: 'Werkzeug-Karten',
            desc: 'Ein Klick öffnet direkt den Daten-Tresor, Formular-Helfer, Schwärzer, PDF-Bereich oder Chat.',
          },
        ],
      },
      {
        id: 'vault',
        group: 'everyday' as const,
        targetTab: 'vault' as const,
        title: 'Daten-Tresor',
        channel: '#vault',
        summary:
          'Hier speicherst du deine persönlichen Daten einmal zentral — und bestimmst für jede einzelne Zeile, ob sie geteilt werden darf.',
        example:
          'Vorname & E-Mail stellst du auf „Immer“, Telefonnummer & Adresse auf „Fragen“, und IBAN & Steuer-ID auf „Nie“. Deine Geheimnisse sind mit Punkten verdeckt.',
        controls: [
          {
            label: 'Profil-Auswahl & Neues Profil',
            desc: 'Lege z. B. getrennte Profile für „Privat“ und „Arbeit“ an und wechsle schnell dazwischen.',
          },
          {
            label: 'Datei laden / Verschlüsselt speichern (.pgvault)',
            desc: 'Importiert alle 13 Formate plus verschlüsselte .pgvault/.pgenc-Dateien. „Verschlüsselt speichern“ sichert deinen Tresor mit AES-256-GCM direkt in deinen normalen Ordner.',
          },
          {
            label: 'Ordner & Dateien verschlüsseln (.pgenc)',
            desc: 'Verschlüsselt einzelne Dateien oder ganze lokale Ordner (Chrome/Edge) direkt auf deiner Festplatte mit AES-256-GCM — inklusive verstecktem Dateinamen. In PrivacyGuard lassen sich .pgenc-Dateien jederzeit wieder öffnen oder entschlüsseln.',
          },
          {
            label: 'Formular-Ansicht / Code-Ansicht',
            desc: 'Bearbeite deine Daten bequem in Feldern oder direkt als einfache Markdown-Textliste.',
          },
          {
            label: 'Immer / Fragen / Nie',
            desc: 'Legt die Schutzstufe für jedes Feld fest. Das Augen-Symbol blendet verdeckte Geheimnisse kurz ein oder aus.',
          },
          {
            label: 'Auf „Nie teilen“ setzen',
            desc: 'Wenn die App eine ungeschützte IBAN, Steuer-ID oder ein Passwort erkennt, sperrst du es damit mit einem Klick.',
          },
        ],
      },
      {
        id: 'forms',
        group: 'everyday' as const,
        targetTab: 'forms' as const,
        title: 'Formular-Helfer',
        channel: '#forms',
        summary:
          'Fügt deine erlaubten Daten automatisch in beliebige Formulare ein, fragt dich bei sensiblen Feldern und blockt versteckte Trick-Anweisungen.',
        example:
          'Du lädst eine Mieterselbstauskunft (.docx, .pdf, .html, .xml, .csv oder Text) hoch → Name & E-Mail werden direkt eingetragen, bei Telefon klickst du „Freigeben“ oder „Überspringen“, IBAN bleibt leer.',
        controls: [
          {
            label: 'Datei laden',
            desc: 'Öffnet Formulare in 13 Formaten (.txt, .md, .pdf, .docx, .doc, .word, .odt, .rtf, .html, .xml, .csv, .json, .log).',
          },
          {
            label: 'Formular prüfen & ausfüllen',
            desc: 'Ordnet alle gesuchten Felder deinem Tresor zu und warnt, falls im Formular ein versteckter Daten-Klau-Befehl steckt.',
          },
          {
            label: 'Freigeben / Überspringen',
            desc: 'Für jedes gelbe [ask]-Feld entscheidest du selbst. Übersprungene Felder und rote [never]-Felder bleiben im Export leer.',
          },
          {
            label: 'Markdown / JSON / Text',
            desc: 'Kopiert oder speichert nur die von dir freigegebenen Antworten.',
          },
        ],
      },
      {
        id: 'redactor',
        group: 'everyday' as const,
        targetTab: 'redactor' as const,
        title: 'Schwärzer (Sicher teilen)',
        channel: '#redactor',
        summary:
          'Findet Namen, Adressen, Telefonnummern, E-Mails und IBANs in deinen Texten oder Dateien und entfernt sie, bevor du etwas weiterschickst.',
        example:
          'Du willst einen Arbeitsvertrag (.docx, .odt, .rtf, .doc oder .pdf) jemandem zeigen, aber ohne Gehalt und Adresse → Datei laden, geschwärzte Vorschau prüfen, sauber kopieren oder speichern.',
        controls: [
          {
            label: 'Datei laden',
            desc: 'Liest alle 13 Dateiformate direkt im Browser ein — ohne Upload ins Internet.',
          },
          {
            label: 'Endgültig schwärzen / Platzhalter',
            desc: '„Endgültig“ ersetzt Daten dauerhaft durch ████ oder [REDACTED]. „Platzhalter“ schreibt [PERSON_1], [IBAN_1] usw.',
          },
          {
            label: 'Eigene Wörter hinzufügen',
            desc: 'Trage z. B. den Namen deines Vermieters oder deiner Firma ein, damit auch dieses Wort überall geschwärzt wird.',
          },
          {
            label: 'Klick auf markierte Stellen',
            desc: 'Klicke auf eine markierte Stelle, um sie an- oder auszuschalten. Gesperrte Treffer bleiben geschwärzt.',
          },
          {
            label: 'Kopieren / .txt / .md / PDF drucken',
            desc: 'Exportiert nur den fertig geschwärzten Text.',
          },
        ],
      },
      {
        id: 'pdf',
        group: 'everyday' as const,
        targetTab: 'pdf' as const,
        title: 'PDF & AcroForm',
        channel: '#pdf',
        summary: 'Bearbeitet Text-PDFs und leere AcroForms über den lokalen Dienst. Der Download erscheint nach der Exportprüfung.',
        example: 'Wähle eine PDF aus, prüfe sie und registriere sie. Starte den Auftrag unter „Dokumente“.',
        controls: [
          {
            label: 'Datei prüfen / Auftrag starten',
            desc: 'Bearbeite die Datei manuell oder registriere sie für S1, wenn das Modell beim Start geladen wurde.',
          },
        ],
      },
      {
        id: 'chat',
        group: 'everyday' as const,
        targetTab: 'chat' as const,
        title: 'Privater Chat',
        channel: '#chat',
        summary:
          'Schreibe Fragen oder lass dir Briefe entwerfen — der Chat nutzt nur deine erlaubten Daten und fragt direkt nach, wenn er mehr braucht.',
        example:
          'Du schreibst: „Entwirf eine Kündigung mit meiner Adresse.“ → Der Chat fragt dich erst per Knopf, ob er deine gelbe Adresse benutzen darf. Deine rote IBAN gibt er niemals heraus.',
        controls: [
          {
            label: 'Geführte Tresor-Einrichtung (/setup)',
            desc: 'Öffnet ein kurzes Eingabeformular, mit dem du deine wichtigsten Daten schnell in den Tresor einträgst.',
          },
          {
            label: 'Chat löschen (/burn)',
            desc: 'Löscht sofort den gesamten Verlauf und alle vorübergehenden Freigaben.',
          },
          {
            label: 'Erlauben & ergänzen / Ablehnen',
            desc: 'Erscheint direkt bei einer Antwort, wenn ein gelbes [ask]-Feld benötigt wird.',
          },
        ],
      },
      {
        id: 'proxy',
        group: 'advanced' as const,
        targetTab: 'proxy' as const,
        title: 'Platzhalter-Werkstatt',
        channel: '#proxy',
        summary: 'Ersetzt erkannte persönliche Angaben lokal durch Platzhalter.',
        example: 'Kopiere die Platzhalter-Vorschau. Bearbeite die Platzhalter und prüfe den lokal wiederhergestellten Text.',
        controls: [
          {
            label: 'Platzhalter-Vorschau kopieren',
            desc: 'Kopiert den Text mit Platzhaltern. Gesperrte Treffer bleiben geschwärzt.',
          },
        ],
      },
      {
        id: 'export',
        group: 'advanced' as const,
        targetTab: 'export' as const,
        title: 'Export & Prüfung (Profi-Tool)',
        channel: '#export',
        summary:
          'Sitzungsprotokoll, manuelle Prüf-Checkliste und Vorlagen für die Übergabe.',
        example:
          'Nach einem Test siehst du unten im Sitzungs-Protokoll schwarz auf weiß, welche Aktionen 0 Bytes an die Cloud gesendet haben.',
        controls: [
          {
            label: 'Geprüften Bericht kopieren',
            desc: 'Erstellt einen sauberen Prüfbericht und blockiert das Kopieren, falls versehentlich persönliche Daten darin stehen.',
          },
          {
            label: 'Protokoll leeren',
            desc: 'Löscht die temporäre Aktionsliste dieser Sitzung.',
          },
        ],
      },
    ],
  },
  en: {
    openBtn: 'Help & Controls',
    title: 'Help, Examples & Quick Tour',
    subtitle:
      'Everything explained in plain English — with simple examples for every tool and a button to replay the quick tour anytime.',
    closeBtn: 'Close',
    jumpBtn: 'Open',
    searchPlaceholder: 'Search (e.g. IBAN, PDF, Word, passphrase)...',
    clearSearch: 'Reset',
    noResultsTitle: 'Nothing found',
    noResultsDesc: 'Try another keyword or switch to "All Areas".',
    directoryTitle: 'Quick Jump',
    legendTitle: 'The 3 Simple Rules',
    controlsCountLabel: 'buttons',
    exampleLabel: 'Example',
    tutorialCardTitle: 'Quick Introduction (Tutorial)',
    tutorialCardDesc:
      'New here or want a quick refresher on how everything fits together? Replay the 4-step tour anytime.',
    tutorialStartBtn: 'Start Tutorial',
    redactorVsPdf: {
      title: 'Difference: #redactor vs. #pdf',
      subtitle:
        '#redactor works on plain extracted text (from any file format), while #pdf edits the actual PDF document preserving its original page layout and interactive form fields.',
      colTopic: 'Feature',
      colRedactor: '#redactor (Text Redactor)',
      colPdf: '#pdf (PDF & AcroForm)',
      rows: [
        {
          topic: 'Best for',
          redactor: 'Quickly scrubbing text, emails, contracts & logs before sharing',
          pdf: 'Permanently redacting real PDFs or filling interactive PDF forms',
        },
        {
          topic: 'Input',
          redactor: 'All 13+ formats (.txt, .md, .docx, .doc, .odt, .rtf, .pdf, .html, .csv, .pgenc …) or pasted text',
          pdf: 'PDF files (.pdf) up to 4 MiB and 32 pages',
        },
        {
          topic: 'Keeps layout?',
          redactor: 'No — works on the extracted text layer',
          pdf: 'Yes — renders every PDF page true to the original layout',
        },
        {
          topic: 'How it redacts',
          redactor: 'Replaces spans with ████, [REDACTED], or placeholders ([PERSON_1])',
          pdf: 'Removes approved text from the PDF and verifies the exported file',
        },
        {
          topic: 'Extras',
          redactor: 'Reversible placeholders, Copy / .txt / .md / .pgenc / Print',
          pdf: 'Fill AcroForms manually or using the rules in the agent.md selected at launch',
        },
      ],
      ruleLabel: 'Rule of thumb',
      ruleText:
        'Need clean text from Word, emails, contracts, or chats → #redactor. Need a real PDF in original layout (bank statement, official notice, fillable form) → #pdf.',
    },
    quickSteps: [
      {
        num: '1',
        title: 'Add your details',
        desc: 'Enter your name, address, or IBAN in the Data Vault and pick Green (Always), Yellow (Ask), or Red (Never).',
      },
      {
        num: '2',
        title: 'Paste text or upload a file',
        desc: 'Open forms, contracts, Word, or PDF files — everything runs locally in your browser.',
      },
      {
        num: '3',
        title: 'Approve & share safely',
        desc: 'Approve yellow fields with one click; red secrets always stay locked.',
      },
    ],
    filters: {
      all: 'All Areas',
      chrome: 'Top Bar & Modes',
      everyday: 'Everyday',
      advanced: 'Pro Tools',
    },
    sections: [
      {
        id: 'chrome',
        group: 'chrome' as const,
        title: 'Top Bar, Mode & Footer',
        channel: 'global',
        summary:
          'Change language or theme, or lock the vault. The footer shows the local processing status.',
        example:
          'Text tools run in your browser. PDF jobs use the local PrivacyGuard service.',
        controls: [
          {
            label: 'PrivacyGuard (Logo)',
            desc: 'Returns to the home screen with one click.',
          },
          {
            label: 'DE / EN & LIGHT / DARK',
            desc: 'Switches between German/English and light/dark themes.',
          },
          {
            label: 'Lock',
            desc: 'Locks your Data Vault immediately and clears the in-memory key. Manage your passphrase right at the top of this page.',
          },
          {
            label: 'Bottom Proof Strip',
            desc: 'Shows live cloud bytes sent and how many leaks or attacks were blocked.',
          },
        ],
      },
      {
        id: 'overview',
        group: 'everyday' as const,
        targetTab: 'overview' as const,
        title: 'Overview (Home)',
        channel: '#start',
        summary:
          'Your clean dashboard showing your active mode, rule counters, and one-click shortcuts to every tool.',
        example:
          'If an IBAN or API key is accidentally left without "Never share", a warning banner appears right here with a quick-fix button.',
        controls: [
          {
            label: '4 Status Tiles',
            desc: 'Show your active profile and counts of Green (auto), Yellow (ask), and Red (never) fields.',
          },
          {
            label: 'Tool Cards',
            desc: 'Jump straight into Data Vault, Form Helper, Redactor, PDF Studio, or Private Chat.',
          },
        ],
      },
      {
        id: 'vault',
        group: 'everyday' as const,
        targetTab: 'vault' as const,
        title: 'Data Vault',
        channel: '#vault',
        summary:
          'Save your personal info once in one place — and choose per line whether it can be shared.',
        example:
          'Set Name & Email to "Always", Phone & Street to "Ask", and IBAN & Tax ID to "Never". Secrets stay masked behind dots.',
        controls: [
          {
            label: 'Profile Selector & New Profile',
            desc: 'Keep separate profiles (for example "Personal" and "Work") and switch in one click.',
          },
          {
            label: 'Load file / Save encrypted (.pgvault)',
            desc: 'Imports all 13 document formats plus encrypted .pgvault/.pgenc files. "Save encrypted" writes your vault with AES-256-GCM directly into your normal local folder.',
          },
          {
            label: 'Encrypt files & folders (.pgenc)',
            desc: 'Encrypts individual files or entire local folders (Chrome/Edge) directly on disk with AES-256-GCM — hiding both content and original filename. Open or decrypt .pgenc files anytime inside PrivacyGuard.',
          },
          {
            label: 'Form View / Code View',
            desc: 'Edit fields in clean input rows or directly as plain Markdown text.',
          },
          {
            label: 'Always / Ask / Never',
            desc: 'Choose the rule for each line; the eye icon briefly reveals or hides masked secrets.',
          },
          {
            label: 'Set to "Never share"',
            desc: 'One-click fix whenever an unprotected IBAN, tax ID, or secret is detected.',
          },
        ],
      },
      {
        id: 'forms',
        group: 'everyday' as const,
        targetTab: 'forms' as const,
        title: 'Form Helper',
        channel: '#forms',
        summary:
          'Fills forms with your allowed fields, asks you on sensitive items, and blocks hidden trick instructions.',
        example:
          'Upload a tenant form (.docx, .pdf, .html, .xml, .csv, or text) → Name & Email fill automatically, Phone asks for Approve/Skip, IBAN stays empty.',
        controls: [
          {
            label: 'Load File',
            desc: 'Opens forms in 13 formats (.txt, .md, .pdf, .docx, .doc, .word, .odt, .rtf, .html, .xml, .csv, .json, .log).',
          },
          {
            label: 'Analyze & Fill Form',
            desc: 'Matches every field against your vault rules and alerts you if hidden prompt-injection attacks exist.',
          },
          {
            label: 'Approve / Skip',
            desc: 'Decide on every yellow [ask] field. Skipped fields and red [never] fields stay empty on export.',
          },
          {
            label: 'Copy Markdown / Export JSON / Text',
            desc: 'Exports only the fields you explicitly approved.',
          },
        ],
      },
      {
        id: 'redactor',
        group: 'everyday' as const,
        targetTab: 'redactor' as const,
        title: 'Document Redactor (Safe Share)',
        channel: '#redactor',
        summary:
          'Finds names, addresses, phone numbers, emails, and IBANs in text or files and removes them before you share.',
        example:
          'Want to share a contract (.docx, .odt, .rtf, .doc, or .pdf) without your address or IBAN? Load it, review the blurred highlights, and save the clean copy.',
        controls: [
          {
            label: 'Load File',
            desc: 'Reads all 13 file formats locally in your browser with 0 bytes uploaded.',
          },
          {
            label: 'Redact permanently / Placeholders',
            desc: '"Permanent" replaces data with ████ or [REDACTED]. "Placeholders" writes [PERSON_1], [IBAN_1], etc.',
          },
          {
            label: 'Add Custom Words',
            desc: 'Add extra names (like your landlord or company) to redact them everywhere too.',
          },
          {
            label: 'Click highlighted spans',
            desc: 'Click a detected span to toggle it. Locked spans stay redacted.',
          },
          {
            label: 'Copy / Save .txt / .md / Print PDF',
            desc: 'Exports only the clean, redacted text.',
          },
        ],
      },
      {
        id: 'pdf',
        group: 'everyday' as const,
        targetTab: 'pdf' as const,
        title: 'PDF & AcroForm',
        channel: '#pdf',
        summary: 'Process text PDFs and empty AcroForms through the local service. The download appears after export verification.',
        example: 'Choose, inspect, and register a PDF. Start the job under Documents.',
        controls: [
          {
            label: 'Inspect file / Start job',
            desc: 'Edit manually or register for S1 inference if the model was loaded at launch.',
          },
        ],
      },
      {
        id: 'chat',
        group: 'everyday' as const,
        targetTab: 'chat' as const,
        title: 'Private Chat',
        channel: '#chat',
        summary:
          'Ask questions or draft messages — the chat only uses allowed data and asks for permission before touching sensitive fields.',
        example:
          'Type "Draft a cancellation letter with my address" → the chat asks with a button before using your yellow address and never reveals your red IBAN.',
        controls: [
          {
            label: 'Guided Vault Setup (/setup)',
            desc: 'Opens a short form to quickly save your core personal details into the vault.',
          },
          {
            label: 'Burn Chat (/burn)',
            desc: 'Instantly wipes the chat history and temporary approvals.',
          },
          {
            label: 'Allow & Update / Deny',
            desc: 'Inline buttons shown whenever a reply asks for a yellow [ask] field.',
          },
        ],
      },
      {
        id: 'proxy',
        group: 'advanced' as const,
        targetTab: 'proxy' as const,
        title: 'Placeholder workspace',
        channel: '#proxy',
        summary: 'Replace detected personal details with placeholders locally.',
        example: 'Copy the placeholder preview. Edit it and review the locally restored text.',
        controls: [
          {
            label: 'Copy placeholder preview',
            desc: 'Copy the text with placeholders. Locked matches stay redacted.',
          },
        ],
      },
      {
        id: 'export',
        group: 'advanced' as const,
        targetTab: 'export' as const,
        title: 'Export & Audit (Pro Tool)',
        channel: '#export',
        summary:
          'Session log, manual audit checklist, and handoff templates.',
        example:
          'Check the session log after testing to prove 0 bytes were sent to any cloud server.',
        controls: [
          {
            label: 'Copy Checked Report',
            desc: 'Builds a clean audit summary and blocks copying if personal data slipped inside.',
          },
          {
            label: 'Clear Log',
            desc: 'Clears the temporary action log for this session.',
          },
        ],
      },
    ],
  },
} as const;

export function getHelpCopy(lang: Language) {
  return helpContent[lang];
}
