import { useActionState, useId, useState } from 'react';
import { createLink, type ApiError, type Link } from '../../lib/api.ts';

type State = { status: 'idle' } | { status: 'created'; link: Link } | { status: 'failed'; error: ApiError };

type Props = {
  apiKey: string;
  onCreated: () => void;
  onUnauthorized: () => void;
};

function optional(value: FormDataEntryValue | null): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

export function CreateLinkForm({ apiKey, onCreated, onUnauthorized }: Props) {
  const id = useId();
  const [copied, setCopied] = useState(false);

  const [state, submit, isPending] = useActionState<State, FormData>(
    async (_previous, form) => {
      const expiresAtLocal = optional(form.get('expiresAt'));
      const alias = optional(form.get('alias'));
      const result = await createLink(apiKey, {
        targetUrl: optional(form.get('targetUrl')) ?? '',
        ...(alias === undefined ? {} : { alias }),
        // datetime-local no lleva zona horaria: se interpreta en la del navegador y se envía en UTC.
        ...(expiresAtLocal === undefined ? {} : { expiresAt: new Date(expiresAtLocal).toISOString() }),
      });
      if (!result.ok) {
        if (result.error.code === 'unauthorized') onUnauthorized();
        return { status: 'failed', error: result.error };
      }
      setCopied(false);
      onCreated();
      return { status: 'created', link: result.value };
    },
    { status: 'idle' },
  );

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Acortar un enlace</h2>
      <form action={submit} className="stack">
        <label htmlFor={`${id}-url`}>URL de destino</label>
        <input
          id={`${id}-url`}
          name="targetUrl"
          type="url"
          required
          placeholder="https://example.com/una/ruta/muy/larga"
        />

        <div className="grid-2">
          <div className="stack">
            <label htmlFor={`${id}-alias`}>
              Alias <span className="muted">(opcional)</span>
            </label>
            <input
              id={`${id}-alias`}
              name="alias"
              pattern="[A-Za-z0-9_\-]{3,32}"
              title="Entre 3 y 32 caracteres: letras, números, guion o guion bajo"
              placeholder="mi-evento"
            />
          </div>
          <div className="stack">
            <label htmlFor={`${id}-expires`}>
              Caduca <span className="muted">(opcional)</span>
            </label>
            <input id={`${id}-expires`} name="expiresAt" type="datetime-local" />
          </div>
        </div>

        <button type="submit" className="button" disabled={isPending}>
          {isPending ? 'Acortando…' : 'Acortar'}
        </button>
      </form>

      <div aria-live="polite">
        {state.status === 'failed' && (
          <p className="callout callout-danger" role="alert">
            {state.error.message}
          </p>
        )}
        {state.status === 'created' && (
          <div className="callout callout-success result">
            <span>Enlace creado:</span>
            <a href={state.link.shortUrl} className="code">
              {state.link.shortUrl}
            </a>
            <button
              type="button"
              className="button button-small"
              onClick={() => void copy(state.link.shortUrl)}
            >
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
