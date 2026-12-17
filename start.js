const { spawn } = require('child_process');
const electronPath = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

// Run Electron in a separate process group on Windows so Ctrl+C triggers a clean
// graceful shutdown (flushSaveSync + app.quit) instead of a hard SIGINT termination.
const child = spawn(electronPath, ['.'], {
  env,
  detached: process.platform === 'win32',
  stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  windowsHide: false,
});

child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);

let shuttingDown = false;

function requestShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;

  if (child.connected) {
    child.send({ type: 'shutdown' });
  }

  // Fallback force-kill only if Electron doesn't exit within 3s
  const forceTimer = setTimeout(() => {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }, 3000);
  forceTimer.unref();
}

process.on('SIGINT', requestShutdown);
process.on('SIGTERM', requestShutdown);

child.on('exit', (code) => {
  process.exit(shuttingDown ? 0 : (code ?? 0));
});
