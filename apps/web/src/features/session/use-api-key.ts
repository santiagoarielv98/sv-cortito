import { useCallback, useState } from 'react';

const STORAGE_KEY = 'cortito.apiKey';

// sessionStorage y no localStorage: la clave se olvida al cerrar la pestaña.
function readStoredKey(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function useApiKey() {
  const [apiKey, setApiKey] = useState<string | null>(readStoredKey);

  const save = useCallback((key: string) => {
    try {
      sessionStorage.setItem(STORAGE_KEY, key);
    } catch {
      // Sin almacenamiento (modo privado estricto): la clave vive solo en memoria.
    }
    setApiKey(key);
  }, []);

  const clear = useCallback(() => {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nada que borrar.
    }
    setApiKey(null);
  }, []);

  return { apiKey, save, clear };
}
