export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'demo' | 'field';

interface StatusBadgeProps {
  tone?: BadgeTone;
  children: React.ReactNode;
  /** Show a coloured dot before the text (text always carries the meaning). */
  dot?: boolean;
  large?: boolean;
  title?: string;
}

export function StatusBadge({ tone = 'neutral', children, dot = false, large = false, title }: StatusBadgeProps) {
  return (
    <span className={`badge badge--${tone}${large ? ' badge--large' : ''}`} title={title}>
      {dot && <span className="badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}
