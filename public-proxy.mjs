import { createServer } from 'node:http';
import { Resolver } from 'node:dns/promises';
import { BlockList, connect, isIP } from 'node:net';
import { once } from 'node:events';

const blocked = new BlockList();
for (const [range, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) blocked.addSubnet(range, prefix);
blocked.addAddress('168.63.129.16');

const labels = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const privateSuffix = /\.(?:arpa|example|home|internal|invalid|local|localhost|test|onion|lan|corp)$/;

export function parsePublicHosts(value = '') {
  const hosts = [...new Set(value.split(',').map(host => host.trim().toLowerCase()).filter(Boolean))];
  if (hosts.length > 40 || hosts.some(host => host.length > 253 || !labels.test(host) || privateSuffix.test(host) || isIP(host) ||
    new URL('https://' + host).hostname !== host)) {
    throw new Error('WAYPOINT_PUBLIC_HOSTS requires up to 40 exact public DNS names.');
  }
  return new Set(hosts);
}

export function acceptsPublicUrl(url, hosts) {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && hosts.has(url.hostname);
}

export function publicAddress(addresses) {
  if (!addresses.length || addresses.some(ip => isIP(ip) !== 4 || blocked.check(ip))) return null;
  return addresses[0];
}

export async function startPublicProxy(hosts, active, {
  resolver = new Resolver({ timeout: 1500, tries: 2 }),
  dial = address => connect({ host: address, port: 443, family: 4 })
} = {}) {
  const clients = new Set();
  const server = createServer({ maxHeaderSize: 4096, headersTimeout: 5000 }, (_req, res) => {
    res.writeHead(403, { connection: 'close' }).end();
  });
  server.maxConnections = 24;
  server.on('connection', client => {
    clients.add(client);
    client.once('close', () => clients.delete(client));
    client.on('error', () => client.destroy());
  });

  server.on('connect', async (req, client, head) => {
    client.setTimeout(45000, () => client.destroy());
    let upstream;
    let tunneled = false;
    const deny = () => {
      if (tunneled) client.destroy();
      else if (!client.destroyed) client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      upstream?.destroy();
    };
    try {
      const authority = /^([a-z0-9.-]+):443$/i.exec(req.url);
      const hostname = authority?.[1]?.toLowerCase();
      if (!active() || !hosts.has(hostname)) return deny();
      const address = publicAddress(await resolver.resolve4(hostname));
      if (!address || client.destroyed || !active()) return deny();

      upstream = dial(address);
      client.once('close', () => upstream.destroy());
      upstream.once('error', deny);
      upstream.setTimeout(8000, deny);
      upstream.once('connect', () => {
        if (client.destroyed || !active()) return deny();
        tunneled = true;
        upstream.setTimeout(45000);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) upstream.write(head);
        client.pipe(upstream).pipe(client);
      });
      upstream.once('close', () => {
        if (tunneled) client.destroy();
      });
    } catch {
      deny();
    }
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: server.address().port,
    close() {
      for (const client of clients) client.destroy();
      server.close();
    }
  };
}
