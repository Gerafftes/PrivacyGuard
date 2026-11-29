import {
  AlertTriangle,
  ArrowRight,
  FileCode2,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  MessageSquareLock,
  ScanEye,
  Shield,
  Waypoints,
} from 'lucide-react';
import type {
  Language,
  ParsedVault,
  VaultProfile,
  WorkspaceTab,
} from '../types/privacy';
import { getCopy } from '../lib/i18n';

interface OverviewWorkspaceProps {
  lang: Language;
  activeProfile: VaultProfile;
  parsed: ParsedVault;
  onNavigate: (tab: WorkspaceTab) => void;
}

export function OverviewWorkspace({
  lang,
  activeProfile,
  parsed,
  onNavigate,
}: OverviewWorkspaceProps) {
  const copy = getCopy(lang);
  const t = copy.overview;

  const cardIcons = {
    vault: Shield,
    forms: FileSpreadsheet,
    redactor: ScanEye,
    pdf: FileText,
    chat: MessageSquareLock,
    proxy: Waypoints,
    export: FileCode2,
  } as const;

  return (
    <div className="flex flex-col gap-6">
      {/* Clean Hero Header */}
      <div className="pb-4 border-b border-[var(--bc-border)] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="max-w-3xl min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold text-[var(--bc-ink)] tracking-tight text-balance">
            {t.title}
          </h1>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-stretch gap-2.5 shrink-0">
          <div className="px-3 py-2 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] text-xs font-mono shrink-0">
            <div className="text-[11px] text-[var(--bc-muted)]">
              {lang === 'de' ? 'Modus' : 'Mode'}
            </div>
            <div className="text-[var(--bc-accent)] font-semibold mt-0.5">{copy.topbar.strictLocal}</div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('help')}
            className="min-h-[42px] sm:min-h-[40px] px-3.5 inline-flex items-center justify-center gap-2 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] hover:text-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] transition-colors whitespace-nowrap shrink-0"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>{copy.help.overviewCta}</span>
          </button>
        </div>
      </div>

      {/* Urgent Warning if unprotected secrets exist */}
      {parsed.warnings.length > 0 && (
        <div className="p-4 bg-amber-500/10 border border-amber-600/40 dark:border-amber-400/40 rounded-[2px] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-[var(--bc-ink)]">
                {t.warningBannerTitle} ({parsed.warnings.length})
              </div>
              <p className="text-xs text-[var(--bc-muted)] mt-0.5">
                {t.warningBannerDesc}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('vault')}
            className="min-h-[38px] px-4 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-amber-600 dark:bg-amber-400 text-white dark:text-black rounded-[2px] hover:opacity-90 whitespace-nowrap shrink-0"
          >
            <span>{t.warningBannerBtn}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 4-Column Status Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('vault')}
          className="text-left p-3.5 bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] border border-[var(--bc-border)] rounded-[2px] transition-colors"
        >
          <div className="text-[11px] font-mono text-[var(--bc-muted)]">{t.statProfile}</div>
          <div className="mt-1 text-sm font-mono font-semibold text-[var(--bc-ink)] truncate">
            {activeProfile.name}
          </div>
        </button>

        <div className="p-3.5 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] tabular-nums">
          <div className="text-[11px] font-mono text-[var(--bc-muted)]">{t.statAuto}</div>
          <div className="mt-1 text-lg font-mono font-semibold text-emerald-700 dark:text-[#00E676]">
            {parsed.counts.auto}
          </div>
        </div>

        <div className="p-3.5 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] tabular-nums">
          <div className="text-[11px] font-mono text-[var(--bc-muted)]">{t.statAsk}</div>
          <div className="mt-1 text-lg font-mono font-semibold text-amber-700 dark:text-amber-400">
            {parsed.counts.ask}
          </div>
        </div>

        <div className="p-3.5 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] tabular-nums">
          <div className="text-[11px] font-mono text-[var(--bc-muted)]">{t.statNever}</div>
          <div className="mt-1 text-lg font-mono font-semibold text-rose-700 dark:text-rose-400">
            {parsed.counts.never}
          </div>
        </div>
      </div>

      {/* Everyday Task Cards (clean, scannable quick launchers) */}
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-mono font-semibold text-[var(--bc-ink)]">
          {t.cardsTitle}
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {t.cards.map((card, idx) => {
            const Icon = cardIcons[card.tab];
            const isFullWidthLast = idx === t.cards.length - 1 && t.cards.length % 2 === 1;
            return (
              <button
                key={card.tab}
                type="button"
                onClick={() => onNavigate(card.tab)}
                className={`p-4 bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] border border-[var(--bc-border)] rounded-[2px] flex items-center justify-between gap-4 text-left transition-colors group ${
                  isFullWidthLast ? 'md:col-span-2' : ''
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-[2px] bg-[var(--bc-bg)] border border-[var(--bc-border)] flex items-center justify-center text-[var(--bc-accent)] shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-mono text-[var(--bc-muted)] tabular-nums">
                      {card.num}
                    </div>
                    <h3 className="text-sm sm:text-base font-semibold text-[var(--bc-ink)] truncate">
                      {card.title}
                    </h3>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[var(--bc-muted)] group-hover:text-[var(--bc-accent)] shrink-0 transition-colors" />
              </button>
            );
          })}
        </div>
      </section>

      {/* Advanced Section */}
      <section className="flex flex-col gap-3">
        <h2 className="text-xs font-mono font-semibold text-[var(--bc-muted)]">
          {t.advancedTitle}
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {t.advancedCards.map((card) => {
            const Icon = cardIcons[card.tab];
            return (
              <button
                key={card.tab}
                type="button"
                onClick={() => onNavigate(card.tab)}
                className="p-4 bg-[var(--bc-surface-alt)] hover:border-[var(--bc-accent)] border border-[var(--bc-border)] rounded-[2px] flex items-center justify-between gap-3 text-left transition-colors group"
              >
                <div className="flex items-center gap-2.5 text-sm font-semibold text-[var(--bc-ink)] min-w-0">
                  <Icon className="w-4 h-4 text-[var(--bc-muted)] group-hover:text-[var(--bc-accent)] shrink-0" />
                  <span className="truncate">{card.title}</span>
                </div>
                <ArrowRight className="w-4 h-4 text-[var(--bc-muted)] group-hover:text-[var(--bc-accent)] shrink-0 transition-colors" />
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
