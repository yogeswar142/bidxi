import { spawn, ChildProcess } from 'child_process';
import os from 'os';

const isWindows = os.platform() === 'win32';
const npmCmd = isWindows ? 'pnpm.cmd' : 'pnpm';
const cloudflaredCmd = isWindows ? 'cloudflared.exe' : 'cloudflared';

console.log('\x1b[36m%s\x1b[0m', '================================================================================');
console.log('\x1b[1m\x1b[33m%s\x1b[0m', '   🏏 BIDXI — IPL MOCK AUCTION: MULTI-SERVICE RUNNER WITH TUNNEL');
console.log('\x1b[36m%s\x1b[0m', '================================================================================');
console.log('Starting Backend Server, Vite Frontend, and Cloudflare Tunnel...\n');

const processes: ChildProcess[] = [];

function copyToClipboard(text: string) {
  try {
    if (isWindows) {
      const proc = spawn('clip', [], { stdio: ['pipe', 'ignore', 'ignore'] });
      proc.stdin?.write(text);
      proc.stdin?.end();
    }
  } catch {
    // Ignore clipboard errors
  }
}

function cleanup() {
  console.log('\n\x1b[31m[SHUTDOWN] Stopping all services...\x1b[0m');
  for (const p of processes) {
    if (p && !p.killed) {
      if (isWindows && p.pid) {
        try {
          spawn('taskkill', ['/pid', p.pid.toString(), '/f', '/t'], { stdio: 'ignore' });
        } catch {
          p.kill();
        }
      } else {
        p.kill();
      }
    }
  }
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

// 1. Start Server
const serverProc = spawn(npmCmd, ['--filter', '@ipl-mock-auction/server', 'dev:local'], {
  shell: isWindows,
  env: { ...process.env, FORCE_COLOR: '1' },
});
processes.push(serverProc);

serverProc.stdout?.on('data', (data) => {
  const lines = data.toString().split('\n');
  for (const line of lines) {
    if (line.trim()) console.log(`\x1b[36m[SERVER]\x1b[0m ${line.trimEnd()}`);
  }
});
serverProc.stderr?.on('data', (data) => {
  const lines = data.toString().split('\n');
  for (const line of lines) {
    if (line.trim()) console.error(`\x1b[31m[SERVER ERR]\x1b[0m ${line.trimEnd()}`);
  }
});

// 2. Start Client (Vite)
const clientProc = spawn(npmCmd, ['--filter', '@ipl-mock-auction/client', 'dev'], {
  shell: isWindows,
  env: { ...process.env, FORCE_COLOR: '1' },
});
processes.push(clientProc);

clientProc.stdout?.on('data', (data) => {
  const lines = data.toString().split('\n');
  for (const line of lines) {
    if (line.trim()) console.log(`\x1b[35m[CLIENT]\x1b[0m ${line.trimEnd()}`);
  }
});
clientProc.stderr?.on('data', (data) => {
  const lines = data.toString().split('\n');
  for (const line of lines) {
    if (line.trim()) console.error(`\x1b[31m[CLIENT ERR]\x1b[0m ${line.trimEnd()}`);
  }
});

// 3. Start Cloudflare Tunnel
let tunnelUrlFound = false;
const tunnelProc = spawn(cloudflaredCmd, ['tunnel', '--url', 'http://localhost:5173'], {
  shell: isWindows,
});
processes.push(tunnelProc);

function handleTunnelOutput(text: string) {
  const urlMatch = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
  if (urlMatch && !tunnelUrlFound) {
    tunnelUrlFound = true;
    const tunnelUrl = urlMatch[0];
    copyToClipboard(tunnelUrl);

    console.log('\n\x1b[32m%s\x1b[0m', '════════════════════════════════════════════════════════════════════════════════');
    console.log('\x1b[1m\x1b[33m%s\x1b[0m', '  ⚡ CLOUDFLARE PUBLIC TUNNEL IS READY & COPIED TO CLIPBOARD! ⚡');
    console.log('\x1b[32m%s\x1b[0m', '────────────────────────────────────────────────────────────────────────────────');
    console.log(`  👉 Public URL: \x1b[1m\x1b[36m${tunnelUrl}\x1b[0m  \x1b[90m(Copied to clipboard! 📋)\x1b[0m`);
    console.log('');
    console.log('  \x1b[1mDiscord Developer Portal Setup:\x1b[0m');
    console.log('  1. Go to: \x1b[4mhttps://discord.com/developers/applications\x1b[0m');
    console.log('  2. Select your App -> \x1b[1mEmbedded App SDK\x1b[0m -> \x1b[1mURL Mappings\x1b[0m');
    console.log(`  3. Map \x1b[1m/\x1b[0m  -->  \x1b[1m\x1b[33m${tunnelUrl}\x1b[0m`);
    console.log('\x1b[32m%s\x1b[0m\n', '════════════════════════════════════════════════════════════════════════════════');
  } else {
    if (text.includes('ERR') || text.includes('error')) {
      console.log(`\x1b[33m[TUNNEL]\x1b[0m ${text.trimEnd()}`);
    }
  }
}

tunnelProc.stdout?.on('data', (d) => handleTunnelOutput(d.toString()));
tunnelProc.stderr?.on('data', (d) => handleTunnelOutput(d.toString()));
