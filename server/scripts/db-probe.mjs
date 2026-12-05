// Diagnoses a MySQL endpoint using only host+port - no username or password.
// A MySQL server announces its capability flags in the very first handshake
// packet it sends, before authentication. Bit 11 (CLIENT_SSL, 0x800) tells us
// whether it can do TLS at all, which is what PROTOCOL_CONNECTION_LOST hinges
// on: forcing a TLS handshake on a server without that bit makes it hang up.
import net from 'node:net';
import dns from 'node:dns/promises';

// Defaults to the configured DB so it can be run with no arguments from
// inside a deployed container: `node scripts/db-probe.mjs`
const host = process.argv[2] || process.env.DB_HOST;
const port = Number(process.argv[3] || process.env.DB_PORT || 3306);
if (!host) {
  console.error('usage: node scripts/db-probe.mjs <host> [port]   (or set DB_HOST/DB_PORT)');
  process.exit(1);
}

console.log(`Probing ${host}:${port}\n`);

try {
  const a = await dns.lookup(host, { all: true });
  console.log('DNS      :', a.map((x) => x.address).join(', '));
} catch (e) {
  console.log('DNS      : FAILED -', e.code, '(hostname does not resolve)');
  process.exit(1);
}

const sock = net.connect({ host, port });
sock.setTimeout(12000);

const t0 = Date.now();
let got = false;

sock.on('connect', () => console.log(`TCP      : connected in ${Date.now() - t0}ms`));

sock.on('data', (buf) => {
  got = true;
  try {
    if (buf[4] === 0xff) {
      // Error packet instead of a handshake - server rejected us outright.
      const code = buf.readUInt16LE(5);
      console.log('HANDSHAKE: server returned error', code, '-', buf.slice(7).toString('utf8').trim());
      console.log('\n=> The server is reachable but refused the connection before login.');
      console.log('   Error 1130 = host not allowed (IP allowlist); 1129 = host blocked.');
      sock.destroy(); process.exit(0);
    }
    const proto = buf[4];
    let i = 5;
    while (buf[i] !== 0x00) i++;
    const version = buf.slice(5, i).toString('utf8');
    i++;                 // null terminator
    i += 4;              // connection id
    i += 8;              // auth-plugin-data-part-1
    i += 1;              // filler
    const capLower = buf.readUInt16LE(i); i += 2;
    i += 1;              // charset
    i += 2;              // status flags
    const capUpper = buf.readUInt16LE(i);
    const caps = (capUpper << 16) | capLower;
    const sslSupported = Boolean(caps & 0x0800);

    console.log('PROTOCOL :', proto);
    console.log('VERSION  :', version);
    console.log('TLS      :', sslSupported ? 'SUPPORTED (CLIENT_SSL set)' : 'NOT SUPPORTED (CLIENT_SSL absent)');
    console.log('');
    if (sslSupported) {
      console.log('=> This server CAN do TLS, so forcing SSL is not what broke it.');
      console.log('   Look at credentials, database name, or an IP allowlist instead.');
    } else {
      console.log('=> This server CANNOT do TLS. Connecting with ssl set makes it');
      console.log('   close the socket, which mysql2 reports as PROTOCOL_CONNECTION_LOST.');
      console.log('   Fix: set DB_SSL=false on Render (the new build also auto-negotiates this).');
    }
  } catch (e) {
    console.log('Could not parse handshake:', e.message);
    console.log('raw:', buf.slice(0, 64).toString('hex'));
  }
  sock.destroy(); process.exit(0);
});

sock.on('timeout', () => {
  console.log('TCP      : TIMED OUT after 12s - port filtered/firewalled, or wrong port.');
  sock.destroy(); process.exit(1);
});
sock.on('error', (e) => {
  console.log('TCP      : FAILED -', e.code);
  if (e.code === 'ECONNREFUSED') console.log('\n=> Nothing is listening on that port. Wrong DB_PORT?');
  process.exit(1);
});
sock.on('close', () => {
  if (!got) { console.log('\n=> Server closed the connection without a handshake.'); process.exit(1); }
});
