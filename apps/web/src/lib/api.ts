// Cliente de la API. Los tipos reflejan el contrato de /openapi.json (apps/api, link-routes.ts).

export type Link = {
  code: string;
  shortUrl: string;
  targetUrl: string;
  createdAt: string;
  expiresAt: string | null;
  clicks: number;
};

export type CreateLinkInput = {
  targetUrl: string;
  alias?: string;
  expiresAt?: string;
};

export type DeviceType = 'desktop' | 'mobile' | 'tablet' | 'other';

export type LinkStats = {
  code: string;
  /** El contador del enlace: puede ser mayor que la suma del desglose (clics anteriores a la v2). */
  totalClicks: number;
  /** `country` es ISO 3166-1 alfa-2, o null si se desconoce. */
  byCountry: { country: string | null; clicks: number }[];
  byDevice: { device: DeviceType; clicks: number }[];
  /** Siempre 24 entradas, de 0 a 23, en UTC. */
  byHour: { hour: number; clicks: number }[];
};

export type ApiError = { code: string; message: string };

export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };

const networkError: ApiError = {
  code: 'network-error',
  message: 'No se pudo conectar con el servidor.',
};

function isErrorBody(body: unknown): body is { error: ApiError } {
  return typeof body === 'object' && body !== null && 'error' in body;
}

async function request<T>(path: string, apiKey: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    });
  } catch {
    return { ok: false, error: networkError };
  }
  const body: unknown = await res.json().catch(() => null);
  // Respuesta correcta de nuestra propia API: se confía en el contrato de /openapi.json.
  if (res.ok) return { ok: true, value: body as T };
  if (isErrorBody(body)) return { ok: false, error: body.error };
  return { ok: false, error: { code: 'unexpected', message: `Error inesperado (${String(res.status)}).` } };
}

export function createLink(apiKey: string, input: CreateLinkInput): Promise<ApiResult<Link>> {
  return request<Link>('/api/links', apiKey, { method: 'POST', body: JSON.stringify(input) });
}

export async function listLinks(apiKey: string): Promise<ApiResult<Link[]>> {
  const result = await request<{ links: Link[] }>('/api/links', apiKey);
  return result.ok ? { ok: true, value: result.value.links } : result;
}

export function getLinkStats(apiKey: string, code: string): Promise<ApiResult<LinkStats>> {
  return request<LinkStats>(`/api/links/${encodeURIComponent(code)}/stats`, apiKey);
}
