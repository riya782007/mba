const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const tls = require('node:tls');
const os = require('node:os');
const path = require('node:path');

// ALB accepts self-signed target certificates. Security groups restrict connections to this listener.
// https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html#target-group-routing-configuration
const appPort = Number(process.argv[2]);
if (![3000, 3001].includes(appPort)) throw new Error('Invalid service port');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mba-tls-'));
let key, cert;
try {
  execFileSync(
    'openssl',
    [
      'req',
      '-new',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '365',
      '-subj',
      '/CN=mba-task',
      '-keyout',
      path.join(tmp, 'key'),
      '-out',
      path.join(tmp, 'cert'),
    ],
    { stdio: 'ignore' },
  );
  key = fs.readFileSync(path.join(tmp, 'key'));
  cert = fs.readFileSync(path.join(tmp, 'cert'));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
const server = tls.createServer(
  { key, cert, minVersion: 'TLSv1.2', handshakeTimeout: 5000 },
  (incoming) => {
    const upstream = net.connect(appPort, '127.0.0.1');
    const close = () => {
      incoming.destroy();
      upstream.destroy();
    };
    incoming.on('error', close).on('close', close);
    upstream.on('error', close).on('close', close);
    incoming.pipe(upstream).pipe(incoming);
  },
);
server.listen(8443, '0.0.0.0');
process.once('SIGTERM', () => server.close());
