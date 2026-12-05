import type { Link } from '../../lib/api.ts';

const dateFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });
const numberFormat = new Intl.NumberFormat('es');

function formatExpiry(expiresAt: string | null, now: Date): string {
  if (expiresAt === null) return 'Nunca';
  const date = new Date(expiresAt);
  return date <= now ? `Caducó el ${dateFormat.format(date)}` : dateFormat.format(date);
}

type Props = {
  links: Link[];
  /** Código del enlace cuyas analíticas están abiertas, o null. */
  openStatsCode: string | null;
  onShowStats: (code: string, trigger: HTMLButtonElement) => void;
};

export function LinksTable({ links, openStatsCode, onShowStats }: Props) {
  if (links.length === 0) {
    return <p className="muted">Todavía no hay enlaces. Crea el primero arriba.</p>;
  }

  const now = new Date();
  return (
    <div className="table-wrapper">
      <table>
        <thead>
          <tr>
            <th scope="col">Enlace corto</th>
            <th scope="col">Destino</th>
            <th scope="col" className="numeric">
              Clics
            </th>
            <th scope="col">Creado</th>
            <th scope="col">Caduca</th>
            <th scope="col">Analíticas</th>
          </tr>
        </thead>
        <tbody>
          {links.map((link) => (
            <tr key={link.code}>
              <td>
                <a href={link.shortUrl} className="code">
                  /{link.code}
                </a>
              </td>
              <td className="truncate" title={link.targetUrl}>
                {link.targetUrl}
              </td>
              <td className="numeric">{numberFormat.format(link.clicks)}</td>
              <td>{dateFormat.format(new Date(link.createdAt))}</td>
              <td>{formatExpiry(link.expiresAt, now)}</td>
              <td>
                <button
                  type="button"
                  className="button button-ghost button-small"
                  aria-label={`Ver analíticas de /${link.code}`}
                  aria-expanded={openStatsCode === link.code}
                  onClick={(event) => {
                    onShowStats(link.code, event.currentTarget);
                  }}
                >
                  Ver analíticas
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
