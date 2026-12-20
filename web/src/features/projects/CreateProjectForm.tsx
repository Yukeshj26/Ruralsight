import { useId, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { useShell } from '../../app/Shell';
import { useI18n, type MessageKey } from '../../i18n';
import { createProject } from './api';
import { PROJECT_NAME_MAX } from './types';

const charLength = (value: string) => [...value].length;

export function CreateProjectForm() {
  const { t } = useI18n();
  const { addProject } = useShell();
  const id = useId();
  const [name, setName] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current) return;
    setSuccess(null);
    setFormError(null);
    setFieldError(null);

    const trimmed = name.trim();
    if (charLength(trimmed) === 0) {
      setFieldError(t('create.errorRequired'));
      nameRef.current?.focus();
      return;
    }
    if (charLength(trimmed) > PROJECT_NAME_MAX) {
      setFieldError(t('create.errorLength'));
      nameRef.current?.focus();
      return;
    }

    inFlight.current = true;
    setPending(true);
    try {
      // Production UI always creates real FIELD projects.
      const project = await createProject({ name: trimmed, mode: 'FIELD' });
      addProject(project);
      setSuccess(t('create.success', { name: project.name }));
      setName('');
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'http' && error.status === 422) {
        const msg = error.details[0]?.message ?? error.message;
        setFieldError(msg);
      } else if (error instanceof ApiError && error.kind === 'unreachable') {
        setFormError('create.errorNetwork');
      } else {
        setFormError('create.errorServer');
      }
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  const nameId = `${id}-name`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;

  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="card__title">
        {t('create.title')}
      </h2>
      <form className="form" noValidate onSubmit={onSubmit} aria-busy={pending}>
        <div className="form__field">
          <label htmlFor={nameId} className="form__label">
            {t('create.name')}
          </label>
          <input
            ref={nameRef}
            id={nameId}
            name="name"
            type="text"
            className="input"
            value={name}
            autoComplete="off"
            placeholder="e.g. Salem District Survey"
            maxLength={PROJECT_NAME_MAX + 50}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={`${helpId}${fieldError ? ` ${errorId}` : ''}`}
            onChange={(e) => setName(e.target.value)}
            disabled={pending}
          />
          <p id={helpId} className="form__help">
            {t('create.nameHelp')}
          </p>
          {fieldError && (
            <p id={errorId} className="form__error">
              {fieldError}
            </p>
          )}
        </div>

        {formError && (
          <p className="notice notice--error" role="alert">
            {t(formError)}
          </p>
        )}
        {success && (
          <p className="notice notice--success" role="status">
            {success}
          </p>
        )}

        <div className="form__actions">
          <button type="submit" className="button button--primary" disabled={pending}>
            {pending ? t('create.submitting') : t('create.submit')}
          </button>
        </div>
      </form>
    </section>
  );
}
