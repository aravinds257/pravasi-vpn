import path from 'node:path';
import { createServer } from './server.mjs';

const PORT = Number(process.env.PORT || 3420);
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.DB_PATH || path.resolve('data/pravasi-vpn.db');

const { server, db, close } = createServer({ dbPath: DB_PATH });

server.listen(PORT, HOST, () => {
  const nodes = db.listNodes();
  const peers = db.listPeers();
  console.log('');
  console.log('  PravasiVPN Control Plane running');
  console.log(`  URL      : http://${HOST}:${PORT}`);
  console.log(`  Database : ${DB_PATH}`);
  console.log(`  Nodes    : ${nodes.length} | Devices: ${peers.length}`);
  console.log('');
});

const shutdown = async (signal) => {
  console.log(`\nReceived ${signal}, shutting down PravasiVPN...`);
  await close();
  process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
