import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { getLinkStats, type ApiError } from '../../lib/api.ts';
import { toLinkStatsView, type LinkStatsView, type StatsRow } from './link-stats-view.ts';

type StatsState =
  { status: 'loading' } | { status: 'loaded'; view: LinkStatsView } | { status: 'failed'; error: ApiError };

type Props = {
  apiKey: string;
  code: string;
  onClose: () => void;
  onUnauthorized: () => void;
};

const numberFormat = new Intl.NumberFormat('es');

const unexpectedError: ApiError = {
  code: 'unexpected',
  message: 'No se pudieron mostrar las analíticas. Inténtalo de nuevo.',
};

function countClicks(clicks: number): string {
  return `${numberFormat.format(clicks)} ${clicks === 1 ? 'clic' : 'clics'}`;
}

export function LinkStatsPanel({ apiKey, code, onClose, onUnauthorized }: Props) {
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [state, setState] = useState<StatsState>({ status: 'loading' });

  // Al abrirse, el foco pasa al título: el lector de pantalla anuncia el panel y Escape lo cierra.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    let isStale = false;
    void getLinkStats(apiKey, code)
      .then((result) => {
        if (isStale) return;
        if (result.ok) {
          setState({ status: 'loaded', view: toLinkStatsView(result.value) });
          return;
        }
        if (result.error.code === 'unauthorized') onUnauthorized();
        setState({ status: 'failed', error: result.error });
      })
      // Un fallo inesperado al preparar la vista no puede dejar el panel en «Cargando…».
      .catch(() => {
        if (isStale) return;
        setState({ status: 'failed', error: unexpectedError });
      });
    return () => {
      isStale = true;
    };
  }, [apiKey, code, onUnauthorized]);

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') onClose();
  }

  return (
    <section className="card" aria-labelledby={`${id}-title`} onKeyDown={handleKeyDown}>
      <div className="row">
        <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1}>
          Analíticas de <span className="code">/{code}</span>
        </h2>
        <button type="button" className="button button-ghost" onClick={onClose}>
          Cerrar
        </button>
      </div>
      {state.status === 'loading' && <p className="muted">Cargando…</p>}
      {state.status === 'failed' && (
        <p className="callout callout-danger" role="alert">
          {state.error.message}
        </p>
      )}
      {state.status === 'loaded' && <StatsContent view={state.view} />}
    </section>
  );
}

function StatsContent({ view }: { view: LinkStatsView }) {
  return (
    <>
      <p className="stats-total">{countClicks(view.totalClicks)} en total</p>
      {view.clicksWithoutDetail > 0 && (
        <p className="callout callout-warning">
          {countClicks(view.clicksWithoutDetail)} sin detalle (anteriores a las analíticas)
        </p>
      )}
      {view.detailedClicks === 0 ? (
        <p className="muted">Todavía no hay clics con detalle.</p>
      ) : (
        <div className="stats-blocks">
          <StatsTable caption="Por país" groupHeader="País" rows={view.byCountry} />
          <StatsTable caption="Por dispositivo" groupHeader="Dispositivo" rows={view.byDevice} />
          <StatsTable
            caption="Por hora del día (UTC)"
            groupHeader="Hora (UTC)"
            rows={view.byHour}
            className="stats-wide"
          />
        </div>
      )}
    </>
  );
}

type StatsTableProps = { caption: string; groupHeader: string; rows: StatsRow[]; className?: string };

// Los números están en la tabla; la barra solo los acompaña, así el dato no depende de la forma.
function StatsTable({ caption, groupHeader, rows, className }: StatsTableProps) {
  return (
    <div className={className === undefined ? 'table-wrapper' : `table-wrapper ${className}`}>
      <table className="stats-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{groupHeader}</th>
            <th scope="col" className="numeric">
              Clics
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              <td>
                <span className="bar-cell">
                  <span className="bar-track">
                    <span className="bar" style={{ width: `${String(row.barPercent)}%` }} />
                  </span>
                  <span className="numeric bar-value">{numberFormat.format(row.clicks)}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
