import net from 'node:net';

/**
 * Proxy TCP hacia un servidor real que se puede «congelar»: a partir de ese momento acepta y recibe
 * datos pero no reenvía nada en ningún sentido. Simula un Redis colgado con la conexión ya hecha.
 * Lo recibido mientras está congelado se guarda y se entrega, en orden, al descongelarlo: como una
 * red que se recupera, no como una que pierde paquetes.
 * (Un servidor que no contesta nunca no sirve: node-redis espera la respuesta del saludo inicial y
 * el cliente no llega a estar listo.)
 */
export async function startFreezableProxy(target: { host: string; port: number }) {
  let isFrozen = false;
  const sockets = new Set<net.Socket>();
  // Envíos retenidos durante la congelación, en el orden en que llegaron.
  let held: (() => void)[] = [];

  const server = net.createServer((client) => {
    const upstream = net.connect(target.port, target.host);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      // Si un extremo se cae, se corta el otro; sin listener, el error tumbaría el proceso de tests.
      socket.on('error', () => {
        client.destroy();
        upstream.destroy();
      });
    }
    function forward(to: net.Socket, chunk: Buffer): void {
      if (isFrozen) held.push(() => to.write(chunk));
      else to.write(chunk);
    }
    client.on('data', (chunk: Buffer) => {
      forward(upstream, chunk);
    });
    upstream.on('data', (chunk: Buffer) => {
      forward(client, chunk);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('el proxy no escucha en TCP');

  return {
    url: `redis://127.0.0.1:${String(address.port)}`,
    freeze: () => {
      isFrozen = true;
    },
    thaw: () => {
      isFrozen = false;
      const pending = held;
      held = [];
      for (const send of pending) send();
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
