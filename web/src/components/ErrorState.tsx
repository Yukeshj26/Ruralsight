import { useI18n } from '../i18n';

interface ErrorStateProps {
  message: string;
  title?: string;
  onRetry?: () => void;
  retrying?: boolean;
}

export function ErrorState({ message, title, onRetry, retrying = false }: ErrorStateProps) {
  const { t } = useI18n();
  return (
    <div className="error-state" role="alert">
      <p className="error-state__title">{title ?? t('error.title')}</p>
      <p className="error-state__body">{message}</p>
      {onRetry && (
        <button type="button" className="button button--secondary" onClick={onRetry} disabled={retrying}>
          {retrying ? t('common.loading') : t('common.retry')}
        </button>
      )}
    </div>
  );
}
