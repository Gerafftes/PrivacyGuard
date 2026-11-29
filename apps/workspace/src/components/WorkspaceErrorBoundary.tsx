import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { Language } from '../types/privacy';

interface WorkspaceErrorBoundaryProps {
  lang: Language;
  onRecover: () => void;
  children: React.ReactNode;
}

interface WorkspaceErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class WorkspaceErrorBoundary extends React.Component<
  WorkspaceErrorBoundaryProps,
  WorkspaceErrorBoundaryState
> {
  constructor(props: WorkspaceErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): WorkspaceErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Unexpected workspace render error.',
    };
  }

  componentDidCatch(error: unknown) {
    // Keep error handling local without leaking vault data
    if (import.meta.env.DEV) {
      console.error('[PrivacyGuard WorkspaceErrorBoundary]', error);
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onRecover();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isDe = this.props.lang === 'de';
    return (
      <div
        role="alert"
        className="p-6 bg-[var(--bc-surface)] border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] flex flex-col gap-3 max-w-xl"
      >
        <div className="flex items-center gap-2 text-sm font-mono font-semibold text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            {isDe
              ? 'Modul konnte nicht geladen oder gerendert werden'
              : 'Workspace module failed to load or render'}
          </span>
        </div>
        <p className="text-xs text-[var(--bc-muted)] leading-relaxed">
          {isDe
            ? 'Dein entsperrter Daten-Tresor bleibt sicher erhalten. Versuche das Modul erneut zu öffnen oder lade die Seite neu.'
            : 'Your unlocked Data Vault remains safe. Try reopening the module or reload the page.'}
        </p>
        {this.state.message && (
          <div className="p-2 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px] text-[11px] font-mono text-[var(--bc-muted)] break-words">
            {this.state.message}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={this.handleReset}
            className="min-h-[36px] px-3.5 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] rounded-[2px] hover:opacity-90"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isDe ? 'Zur Übersicht zurück' : 'Return to Overview'}</span>
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[36px] px-3.5 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] hover:border-[var(--bc-accent)] rounded-[2px]"
          >
            {isDe ? 'Seite neu laden' : 'Reload page'}
          </button>
        </div>
      </div>
    );
  }
}
