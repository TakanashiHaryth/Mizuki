// Run from any directory; systemd always starts Mizuki in its workspace.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const workspace = path.resolve(__dirname, '..');
const unit = 'mizuki.service';
const action = process.argv[2];
const actions = ['install', 'start', 'stop', 'restart', 'status', 'enable', 'disable', 'logs'];
function run(command, args) {
  const result = spawnSync(command, args, { cwd: workspace, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
// systemd expands specifiers even inside quotes; ExecStart also expands dollars.
function quote(value) {
  if (/[\r\n\0]/.test(value)) throw new Error('Unsupported character in service path');
  return '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%') + '"';
}
try {
  if (process.platform !== 'linux') throw new Error('Arahan ini khusus untuk Linux.');
  if (!actions.includes(action)) throw new Error(`Gunakan: node scripts/linux-service.cjs ${actions.join('|')}`);
  if (action === 'install') {
    if (!fs.existsSync(path.join(workspace, '.env'))) throw new Error('Sediakan .env dahulu.');
    if (!fs.existsSync(path.join(workspace, 'dist/tools/supervisor.js'))) throw new Error('Jalankan npm run build dahulu.');
    const directory = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd/user');
    fs.mkdirSync(directory, { recursive: true });
    const content = `[Unit]
Description=Mizuki WhatsApp bot
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
WorkingDirectory=${workspace.replace(/%/g, '%%')}
ExecStart=${[process.execPath, path.join(workspace, 'dist/tools/supervisor.js')].map(value => quote(value).replace(/\$/g, '$$$$')).join(' ')}
Environment="NODE_ENV=production"
Environment=${quote('PATH=' + [path.dirname(process.execPath), path.join(os.homedir(), '.local/bin'), '/usr/local/bin', '/usr/bin', '/bin'].join(':'))}
Restart=on-failure
RestartPreventExitStatus=2
RestartSec=5
TimeoutStopSec=25
KillMode=control-group
UMask=0077

[Install]
WantedBy=default.target
`;
    fs.writeFileSync(path.join(directory, unit), content, { mode: 0o600 });
    run('systemctl', ['--user', 'daemon-reload']);
    console.log('Service Linux dipasang. Mula: npm run linux:start');
    console.log('Auto-start apabila login (pilihan): npm run linux:enable');
  } else if (action === 'logs') {
    // The supervisor writes bot output to its rotating log, rather than journald.
    process.chdir(workspace);
    const { config } = require('../dist/config');
    run('tail', ['-n', '60', '-F', '--', path.resolve(workspace, config.log.directory, 'bot.log')]);
  } else {
    run('systemctl', ['--user', action, ...(action === 'status' ? ['--no-pager'] : []), unit]);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
