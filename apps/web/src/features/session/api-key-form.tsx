import { useId } from 'react';

type Props = {
  onSubmit: (key: string) => void;
  notice: string | null;
};

export function ApiKeyForm({ onSubmit, notice }: Props) {
  const inputId = useId();

  function handleSubmit(form: FormData) {
    const key = form.get('apiKey');
    if (typeof key === 'string' && key.trim() !== '') onSubmit(key.trim());
  }

  return (
    <section className="card" aria-labelledby={`${inputId}-title`}>
      <h2 id={`${inputId}-title`}>Entrar</h2>
      <p className="muted">
        Crear y listar enlaces requiere la clave de administración. Seguir un enlace corto es público.
      </p>
      {notice !== null && (
        <p className="callout callout-warning" role="alert">
          {notice}
        </p>
      )}
      <form action={handleSubmit} className="stack">
        <label htmlFor={inputId}>Clave de administración</label>
        <input id={inputId} name="apiKey" type="password" autoComplete="current-password" required />
        <button type="submit" className="button">
          Entrar
        </button>
      </form>
    </section>
  );
}
