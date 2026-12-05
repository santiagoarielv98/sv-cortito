import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { listLinks, type ApiError, type Link } from '../../lib/api.ts';
import { CreateLinkForm } from './create-link-form.tsx';
import { LinkStatsPanel } from './link-stats-panel.tsx';
import { LinksTable } from './links-table.tsx';

type ListState =
  { status: 'loading' } | { status: 'loaded'; links: Link[] } | { status: 'failed'; error: ApiError };

type Props = {
  apiKey: string;
  onUnauthorized: () => void;
};

export function LinksPanel({ apiKey, onUnauthorized }: Props) {
  const id = useId();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  // Cambiar este número vuelve a pedir el listado (tras crear un enlace o con «Actualizar»).
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => {
    setVersion((current) => current + 1);
  }, []);

  useEffect(() => {
    // Si el efecto se repite antes de que llegue la respuesta, la respuesta vieja se ignora.
    let isStale = false;
    void listLinks(apiKey).then((result) => {
      if (isStale) return;
      if (result.ok) {
        setList({ status: 'loaded', links: result.value });
        return;
      }
      if (result.error.code === 'unauthorized') onUnauthorized();
      setList({ status: 'failed', error: result.error });
    });
    return () => {
      isStale = true;
    };
  }, [apiKey, onUnauthorized, version]);

  const [statsCode, setStatsCode] = useState<string | null>(null);
  // El botón que abrió las analíticas: al cerrarlas, el foco vuelve a él y no se pierde en la página.
  const statsTriggerRef = useRef<HTMLButtonElement | null>(null);

  function showStats(code: string, trigger: HTMLButtonElement) {
    statsTriggerRef.current = trigger;
    setStatsCode(code);
  }

  function closeStats() {
    setStatsCode(null);
    statsTriggerRef.current?.focus();
  }

  return (
    <>
      <CreateLinkForm apiKey={apiKey} onCreated={refresh} onUnauthorized={onUnauthorized} />

      <section className="card" aria-labelledby={`${id}-title`}>
        <div className="row">
          <h2 id={`${id}-title`}>Mis enlaces</h2>
          <button type="button" className="button button-ghost" onClick={refresh}>
            Actualizar
          </button>
        </div>
        {list.status === 'loading' && <p className="muted">Cargando…</p>}
        {list.status === 'failed' && (
          <p className="callout callout-danger" role="alert">
            {list.error.message}
          </p>
        )}
        {list.status === 'loaded' && (
          <LinksTable links={list.links} openStatsCode={statsCode} onShowStats={showStats} />
        )}
      </section>

      {statsCode !== null && (
        // `key`: al elegir otro enlace, el panel empieza de cero (cargando) en lugar de mostrar el anterior.
        <LinkStatsPanel
          key={statsCode}
          apiKey={apiKey}
          code={statsCode}
          onClose={closeStats}
          onUnauthorized={onUnauthorized}
        />
      )}
    </>
  );
}
