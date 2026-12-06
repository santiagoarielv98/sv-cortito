// Segunda composition root (como main.ts): conecta los casos de uso reales con Postgres y un reloj
// simulado, lanza el bot de tráfico e imprime el resumen. Punto de entrada de `pnpm bot`.
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { createLinkUseCase } from './application/create-link.ts';
import { resolveLinkUseCase } from './application/resolve-link.ts';
import { parseBotArgs } from './bot/bot-config.ts';
import { formatTrafficSummary } from './bot/format-summary.ts';
import { runTrafficBot, TRAFFIC_BOT_ERROR_MESSAGES } from './bot/run-traffic-bot.ts';
import { simulatedClock } from './bot/simulated-clock.ts';
import { loadConfig } from './config.ts';
import { createPool } from './infrastructure/database/pool.ts';
import { postgresLinkRepository } from './infrastructure/database/postgres-link-repository.ts';

const botConfig = parseBotArgs(process.argv.slice(2));
if (!botConfig.ok) {
  process.stderr.write(`${botConfig.error}\n`);
  process.exit(2);
}

const config = loadConfig(process.env);
const pool = createPool(config.databaseUrl);
const links = postgresLinkRepository(drizzle(pool));
const today = new Date();
const clock = simulatedClock(today);

try {
  const summary = await runTrafficBot(
    {
      links,
      createLink: createLinkUseCase({
        links,
        clock: clock.now,
        // El bot siempre pone alias: si se llega a pedir un código aleatorio, es un fallo del programa.
        generateCode: () => {
          throw new Error('El bot de tráfico no genera códigos aleatorios');
        },
        ownHost: config.publicBaseUrl.host,
      }),
      resolveLink: resolveLinkUseCase({ links, clock: clock.now, generateEventId: randomUUID }),
      clock,
      today,
    },
    botConfig.value,
  );
  if (summary.ok) {
    process.stdout.write(formatTrafficSummary(summary.value));
    process.stdout.write('Compáralo en la web: «Mis enlaces» → «Ver analíticas» de cada enlace bot-….\n');
  } else {
    process.stderr.write(`${TRAFFIC_BOT_ERROR_MESSAGES[summary.error]}\n`);
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
