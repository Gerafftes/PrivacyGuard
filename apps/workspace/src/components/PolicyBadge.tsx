import type { Language, PolicyLevel } from '../types/privacy';

interface PolicyBadgeProps {
  policy: PolicyLevel | 'missing';
  labelOverride?: string;
  lang?: Language;
  showFriendly?: boolean;
}

const FRIENDLY_LABELS: Record<Language, Record<PolicyLevel | 'missing', string>> = {
  de: {
    auto: 'Immer teilen',
    ask: 'Erst fragen',
    never: 'Nie teilen',
    missing: 'Fehlt',
  },
  en: {
    auto: 'Always share',
    ask: 'Ask first',
    never: 'Never share',
    missing: 'Missing',
  },
};

export function PolicyBadge({ policy, labelOverride, lang = 'de', showFriendly = false }: PolicyBadgeProps) {
  const styles: Record<PolicyLevel | 'missing', string> = {
    auto: 'text-emerald-700 dark:text-[#00E676] border-emerald-600/40 dark:border-[#00E676]/40 bg-emerald-500/10',
    ask: 'text-amber-700 dark:text-amber-400 border-amber-600/40 dark:border-amber-400/40 bg-amber-500/10',
    never: 'text-rose-700 dark:text-rose-400 border-rose-600/40 dark:border-rose-400/40 bg-rose-500/10',
    missing: 'text-[var(--bc-muted)] border-[var(--bc-border)] bg-[var(--bc-surface-alt)]',
  };

  const text = labelOverride
    ? `[${labelOverride}]`
    : showFriendly
      ? `${FRIENDLY_LABELS[lang][policy]} [${policy}]`
      : `[${policy}]`;

  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono font-medium border rounded-[2px] whitespace-nowrap shrink-0 ${styles[policy]}`}
    >
      {text}
    </span>
  );
}
