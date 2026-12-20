import { useId, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { useShell } from '../../app/Shell';
import { useI18n, type MessageKey } from '../../i18n';
import { createProject } from './api';
import { PROJECT_MODES, PROJECT_NAME_MAX, type ProjectMode } from './types';

interface FieldErrors {
  name?: string;
  mode?: string;
}

/** Count Unicode code points, matching the server's length rule. */
const charLength = (value: string) => [...value].length;

export function CreateProjectForm() {
  const { t } = useI18n();
  const { addProject } = useShell();
  const id = useId();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<ProjectMode | ''>('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [serverMessage, setServerMessage] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const validate = (): FieldErrors => {
    const next: FieldErrors = {};
    const trimmed = name.trim();
    if (charLength(trimmed) === 0) next.name = t('create.errorRequired');
    else if (charLength(trimmed) > PROJECT_NAME_MAX) next.name = t('create.errorLength');
    if (mode === '') next.mode = t('create.errorMode');
    return next;
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current) return; // guard against double submission
    setSuccess(null);
    setFormError(null);
    setServerMessage(null);
    const clientErrors = validate();
    setErrors(clientErrors);
    if (clientErrors.name || clientErrors.mode || mode === '') {
      if (clientErrors.name) nameRef.current?.focus();
      return;
    }

    inFlight.current = true;
    setPending(true);
    try {
      const project = await createProject({ name: name.trim(), mode });
      addProject(project);
      setSuccess(t('create.success', { name: project.name }));
      setName('');
      setMode('');
      setErrors({});
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'http' && error.status === 422) {
        const serverErrors: FieldErrors = {};
        for (const detail of error.details) {
          if (detail.field === 'name') serverErrors.name = detail.message;
          else if (detail.field === 'mode') serverErrors.mode = detail.message;
        }
        setErrors(serverErrors);
        if (!serverErrors.name && !serverErrors.mode) setServerMessage(error.message);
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
  const nameHelpId = `${id}-name-help`;
  const nameErrorId = `${id}-name-error`;
  const modeErrorId = `${id}-mode-error`;
  const modeHelpId = `${id}-mode-help`;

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
            maxLength={PROJECT_NAME_MAX + 50}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={`${nameHelpId}${errors.name ? ` ${nameErrorId}` : ''}`}
            onChange={(e) => setName(e.target.value)}
            disabled={pending}
          />
          <p id={nameHelpId} className="form__help">
            {t('create.nameHelp')}
          </p>
          {errors.name && (
            <p id={nameErrorId} className="form__error">
              {errors.name}
            </p>
          )}
        </div>

        <fieldset
          className="form__field form__fieldset"
          aria-describedby={`${modeHelpId}${errors.mode ? ` ${modeErrorId}` : ''}`}
          disabled={pending}
        >
          <legend className="form__label">{t('create.mode')}</legend>
          <div className="mode-options">
            {PROJECT_MODES.map((option) => (
              <label key={option} className={`mode-option${mode === option ? ' mode-option--checked' : ''}`}>
                <input
                  type="radio"
                  name="mode"
                  value={option}
                  checked={mode === option}
                  onChange={() => setMode(option)}
                  aria-invalid={errors.mode ? true : undefined}
                />
                <span className="mode-option__text">
                  <span className="mode-option__title">{t(`mode.${option}`)}</span>
                  <span className="mode-option__hint">{t(`mode.${option}.hint`)}</span>
                </span>
              </label>
            ))}
          </div>
          <p id={modeHelpId} className="form__help">
            {t('create.modeHelp')}
          </p>
          {errors.mode && (
            <p id={modeErrorId} className="form__error">
              {errors.mode}
            </p>
          )}
        </fieldset>

        {(formError || serverMessage) && (
          <p className="notice notice--error" role="alert">
            {formError ? t(formError) : serverMessage}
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
