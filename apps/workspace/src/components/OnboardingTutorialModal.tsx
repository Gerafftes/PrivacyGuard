import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  HelpCircle,
  Lock,
  ScanEye,
  Shield,
  X,
} from 'lucide-react';
import type { Language, WorkspaceTab } from '../types/privacy';

interface OnboardingTutorialModalProps {
  open: boolean;
  lang: Language;
  onClose: () => void;
  onFinishAndNavigate?: (tab: WorkspaceTab) => void;
}

export function OnboardingTutorialModal({
  open,
  lang,
  onClose,
  onFinishAndNavigate,
}: OnboardingTutorialModalProps) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isDe = lang === 'de';

  const steps = isDe
    ? [
        {
          icon: Shield,
          title: 'Willkommen bei PrivacyGuard',
          lead: 'Deine persönlichen Daten bleiben sicher auf deinem Gerät — du bestimmst genau, was geteilt wird.',
          points: [
            'Die App verarbeitet deine Daten lokal auf deinem Gerät.',
            'Du kannst Texte, Formulare, Word-, PDF-, ODT-, RTF- und 7 weitere Dateiformate direkt im Browser bearbeiten.',
            'Mit einer Passphrase wird dein Tresor lokal mit AES-256-GCM verschlüsselt.',
          ],
          example:
            'Beispiel: Du möchtest einen Mietvertrag prüfen oder ein Formular ausfüllen, ohne dabei deine IBAN oder Steuer-ID preiszugeben.',
        },
        {
          icon: Lock,
          title: '1. Daten-Tresor & 3 einfache Regeln',
          lead: 'Trage deine Angaben einmal im Daten-Tresor ein und wähle für jedes Feld eine Farbe:',
          points: [
            'Grün [auto] — Immer erlaubt: z. B. Vorname, Nachname oder E-Mail.',
            'Gelb [ask] — Erst fragen: z. B. Telefonnummer oder Adresse. Wird nur eingefügt, wenn du ausdrücklich auf „Freigeben“ klickst.',
            'Rot [never] — Nie teilen: z. B. IBAN, Steuer-ID oder Gehalt. Bleibt immer gesperrt.',
          ],
          example:
            'Beispiel: Ein Formular fragt nach Name, Telefon und IBAN → Name wird direkt eingetragen, bei Telefon fragt dich die App, und IBAN bleibt leer.',
        },
        {
          icon: ScanEye,
          title: '2. Formulare, Schwärzer & PDF',
          lead: 'Nutze deine Regeln direkt für Dokumente und Formulare:',
          points: [
            'Formular-Helfer: Formular einfügen oder Datei hochladen — sichere Felder werden ausgefüllt, sensible geschützt.',
            'Schwärzer: Prüfe erkannte Textstellen. Bearbeite Text-PDFs und AcroForms im PDF-Bereich.',
            'Unterstützt 13 Dateiformate: .txt, .md, .pdf, .docx, .doc, .word, .odt, .rtf, .html, .xml, .csv, .json, .log.',
          ],
          example:
            'Lade einen Word-Vertrag im Schwärzer und prüfe die Fundstellen, bevor du den Text speicherst.',
        },
        {
          icon: HelpCircle,
          title: 'Alles klar — du kannst loslegen!',
          lead: 'Die Oberfläche bleibt bewusst aufgeräumt. Falls du später etwas nachschauen willst:',
          points: [
            'Unter „Hilfe & Knöpfe“ (#hilfe) findest du einfache Erklärungen mit Beispielen für jeden Bereich.',
            'Dort kannst du auch diese Einführung jederzeit noch einmal starten.',
            'Am besten startest du jetzt im Daten-Tresor und trägst deine ersten Angaben ein.',
          ],
          example:
            'Tipp: Du kannst das Tutorial jederzeit über „Hilfe & Knöpfe“ in der Seitenleiste wieder öffnen.',
        },
      ]
    : [
        {
          icon: Shield,
          title: 'Welcome to PrivacyGuard',
          lead: 'Your personal data stays safely on your device — you decide exactly what gets shared.',
          points: [
            'The app processes your data locally on your device.',
            'Work directly with text, forms, PDF, Word, ODT, RTF, and 7 more file formats locally.',
            'With a strong passphrase, your vault is stored locally with AES-256-GCM encryption.',
          ],
          example:
            'Example: Fill out a rental application or redact a contract without ever exposing your IBAN or tax ID.',
        },
        {
          icon: Lock,
          title: '1. Data Vault & 3 Simple Rules',
          lead: 'Enter your details once in the Data Vault and pick a rule for each field:',
          points: [
            'Green [auto] — Always allow: e.g. name or email.',
            'Yellow [ask] — Ask first: e.g. phone number or street address. Only used after you click "Approve".',
            'Red [never] — Never share: e.g. IBAN, tax ID, or salary. Always locked.',
          ],
          example:
            'Example: A form asks for Name, Phone, and IBAN → Name fills automatically, Phone asks for your click, and IBAN stays blocked.',
        },
        {
          icon: FileSpreadsheet,
          title: '2. Forms, Redactor & PDFs',
          lead: 'Put your rules to work across files and forms:',
          points: [
            'Form Helper: Paste or upload a form — safe fields fill automatically while sensitive ones stay protected.',
            'Review text matches in the Redactor. Use the PDF workspace for text PDFs and AcroForms.',
            'Supports 13 formats: .txt, .md, .pdf, .docx, .doc, .word, .odt, .rtf, .html, .xml, .csv, .json, .log.',
          ],
          example:
            'For a lease in Word format, load it in the Redactor and review the matches before saving the text.',
        },
        {
          icon: HelpCircle,
          title: 'Ready to go!',
          lead: 'The workspace stays clean and distraction-free. Whenever you want help:',
          points: [
            'Open "Help & Controls" (#hilfe) for plain-language explanations and real examples.',
            'You can replay this short introduction anytime right from the top of Help.',
            'Best first step: add your own details in the Data Vault.',
          ],
          example: 'Tip: Replay this walkthrough anytime from "Help & Controls" in the sidebar.',
        },
      ];

  const current = steps[step];
  const Icon = current.icon;
  const isFirst = step === 0;
  const isLast = step === steps.length - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pg-tutorial-title"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden flex flex-col">
        {/* Top bar */}
        <div className="px-5 py-3.5 border-b border-[var(--bc-border)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-mono text-[var(--bc-accent)] font-semibold">
            <Icon className="w-4 h-4 shrink-0" />
            <span>
              {isDe ? 'Kurze Einführung' : 'Quick Tour'} · {step + 1} / {steps.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isDe ? 'Einführung schließen' : 'Close tour'}
            className="p-1 text-[var(--bc-muted)] hover:text-[var(--bc-ink)] rounded-[2px]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 bg-[var(--bc-surface-alt)] flex flex-col gap-4">
          <div>
            <h2
              id="pg-tutorial-title"
              className="text-base sm:text-lg font-semibold text-[var(--bc-ink)] tracking-tight"
            >
              {current.title}
            </h2>
            <p className="mt-1.5 text-sm text-[var(--bc-muted)] leading-relaxed">{current.lead}</p>
          </div>

          <ul className="flex flex-col gap-2 text-xs sm:text-[13px] text-[var(--bc-ink)] leading-relaxed">
            {current.points.map((pt) => (
              <li key={pt} className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--bc-accent)] shrink-0 mt-0.5" />
                <span>{pt}</span>
              </li>
            ))}
          </ul>

          <div className="p-3 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px] text-xs text-[var(--bc-muted)] leading-relaxed">
            {current.example}
          </div>
        </div>

        {/* Footer navigation */}
        <div className="px-5 py-3.5 border-t border-[var(--bc-border)] bg-[var(--bc-surface)] flex flex-wrap items-center justify-between gap-3">
          {/* Step dots */}
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {steps.map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setStep(idx)}
                className={`h-2 rounded-full transition-all ${
                  idx === step
                    ? 'w-5 bg-[var(--bc-accent)]'
                    : 'w-2 bg-[var(--bc-border)] hover:bg-[var(--bc-muted)]'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {!isFirst ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] hover:border-[var(--bc-accent)] rounded-[2px]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{isDe ? 'Zurück' : 'Back'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[36px] px-3 text-xs font-mono text-[var(--bc-muted)] hover:text-[var(--bc-ink)]"
              >
                {isDe ? 'Überspringen' : 'Skip'}
              </button>
            )}

            {!isLast ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(steps.length - 1, s + 1))}
                className="min-h-[36px] px-4 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] rounded-[2px] hover:opacity-90"
              >
                <span>{isDe ? 'Weiter' : 'Next'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <>
                {onFinishAndNavigate && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onFinishAndNavigate('vault');
                    }}
                    className="min-h-[36px] px-3.5 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] hover:border-[var(--bc-accent)] rounded-[2px]"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    <span>{isDe ? 'Zum Daten-Tresor' : 'Open Data Vault'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[36px] px-4 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] rounded-[2px] hover:opacity-90"
                >
                  <span>{isDe ? 'Los geht’s' : 'Get Started'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
