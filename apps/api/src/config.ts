import { z } from 'zod';

const configSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  PUBLIC_BASE_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
  // Protege crear y listar enlaces. 32 caracteres como mínimo para que no se pueda adivinar.
  ADMIN_API_KEY: z.string().min(32),
  WEB_DIST_DIR: z.string().optional(),
  // Opcional: sin Redis no hay caché y la API funciona como en la v2 (así sigue el despliegue en Render).
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  // 0 desactiva la caché aunque haya Redis: sirve para comparar con y sin caché en el mismo commit.
  // Solo dígitos y no z.coerce.number(): Number('') es 0 y una variable vacía apagaría la caché sin avisar.
  LINK_CACHE_TTL_SECONDS: z
    .string()
    .regex(/^\d+$/, 'debe ser un entero de 0 en adelante')
    .transform(Number)
    .default(300),
});

export type Config = {
  databaseUrl: string;
  port: number;
  logLevel: z.infer<typeof configSchema>['LOG_LEVEL'];
  publicBaseUrl: URL;
  adminApiKey: string;
  webDistDir: string | null;
  redisUrl: string | null;
  linkCacheTtlSeconds: number;
};

// Sin configuración válida la API no puede arrancar: fallar al inicio, no en la primera petición.
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuración inválida:\n${z.prettifyError(parsed.error)}`);
  }
  return {
    databaseUrl: parsed.data.DATABASE_URL,
    port: parsed.data.PORT,
    logLevel: parsed.data.LOG_LEVEL,
    publicBaseUrl: new URL(parsed.data.PUBLIC_BASE_URL),
    adminApiKey: parsed.data.ADMIN_API_KEY,
    webDistDir: parsed.data.WEB_DIST_DIR ?? null,
    redisUrl: parsed.data.REDIS_URL ?? null,
    linkCacheTtlSeconds: parsed.data.LINK_CACHE_TTL_SECONDS,
  };
}
