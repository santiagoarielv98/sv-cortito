import { useCallback, useState } from 'react';
import { LinksPanel } from './features/links/links-panel.tsx';
import { ApiKeyForm } from './features/session/api-key-form.tsx';
import { useApiKey } from './features/session/use-api-key.ts';

export function App() {
  const { apiKey, save, clear } = useApiKey();
  const [notice, setNotice] = useState<string | null>(null);

  const handleUnauthorized = useCallback(() => {
    clear();
    setNotice('La clave no es válida. Vuelve a introducirla.');
  }, [clear]);

  function handleSave(key: string) {
    setNotice(null);
    save(key);
  }

  return (
    <div className="page">
      <header className="header">
        <div>
          <h1>cortito</h1>
          <p className="muted">Acortador de enlaces con analíticas.</p>
        </div>
        <nav className="row">
          <a href="/docs">API</a>
          {apiKey !== null && (
            <button type="button" className="button button-ghost" onClick={clear}>
              Salir
            </button>
          )}
        </nav>
      </header>

      <main className="stack-lg">
        {apiKey === null ? (
          <ApiKeyForm onSubmit={handleSave} notice={notice} />
        ) : (
          <LinksPanel apiKey={apiKey} onUnauthorized={handleUnauthorized} />
        )}
      </main>

      <footer className="footer muted">
        Proyecto de portfolio · <a href="https://github.com/santiagoarielv98/sv-cortito">código en GitHub</a>
      </footer>
    </div>
  );
}
