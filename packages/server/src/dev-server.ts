import http from 'http';
import dotenv from 'dotenv';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomManager } from './rooms/RoomManager.js';
import { ClientMessage, ServerMessage } from '@ipl-mock-auction/shared';

// Load .env from project root
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || process.env.VITE_DISCORD_CLIENT_ID || '1559598149952217168';
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;

const roomManager = RoomManager.getInstance();

const server = http.createServer(async (req, res) => {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/' || url.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'bidxi-auction-server' }));
    return;
  }

  // Room Creation REST Endpoint
  if (url.pathname === '/api/rooms' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const room = roomManager.createRoom(parsed.hostId || '', parsed.roomCode, parsed.config);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          roomId: room.state.roomId,
          roomCode: room.state.roomCode,
          state: room.state,
        }));
      } catch (err: any) {
        console.error('[ROOM POST ERROR]', err);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // Check if user has an active ongoing auction match to auto-reconnect
  if (url.pathname === '/api/user/active-match' && req.method === 'GET') {
    const userId = url.searchParams.get('userId');
    if (!userId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing userId parameter' }));
      return;
    }
    const ongoingRoom = roomManager.findOngoingRoomForUser(userId);
    if (ongoingRoom) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        hasActiveMatch: true,
        roomCode: ongoingRoom.state.roomCode,
        state: ongoingRoom.state,
      }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ hasActiveMatch: false }));
    return;
  }

  // Check room status
  if (url.pathname.startsWith('/api/rooms/') && req.method === 'GET') {
    const code = url.pathname.replace('/api/rooms/', '');
    const room = roomManager.getRoomByCode(code);
    if (!room) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Room not found' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, state: room.state }));
    return;
  }

  if (url.pathname === '/api/token' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const code = parsed.code;

        if (!code) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing code parameter' }));
          return;
        }

        if (!CLIENT_SECRET) {
          console.error('[AUTH ERROR] DISCORD_CLIENT_SECRET is missing from .env');
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'Server misconfiguration: DISCORD_CLIENT_SECRET is missing from .env. Add DISCORD_CLIENT_SECRET="your_secret" to your .env file.'
          }));
          return;
        }

        console.log(`[AUTH] Exchanging OAuth2 code with Discord API for client ID: ${CLIENT_ID}`);

        const response = await fetch('https://discord.com/api/oauth2/token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            client_id: CLIENT_ID,
            client_secret: CLIENT_SECRET,
            grant_type: 'authorization_code',
            code: code,
          }),
        });

        const data = await response.json();

        if (!response.ok) {
          console.error('[AUTH ERROR] Discord API rejected token exchange:', data);
          res.writeHead(response.status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Discord OAuth token exchange failed', details: data }));
          return;
        }

        console.log('[AUTH SUCCESS] Access token issued successfully');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(data));
      } catch (err: any) {
        console.error('[AUTH EXCEPTION]', err);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message || 'Internal server error' }));
      }
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

// WebSocket Server for Multi-user Room Sync
const wss = new WebSocketServer({ server });

wss.on('connection', (ws: WebSocket, req) => {
  const url = new URL(req.url || '/', `http://${req.headers.host}`);
  const roomCode = url.searchParams.get('roomCode') || 'DEFAULT';
  const userId = url.searchParams.get('userId') || `guest_${Date.now()}`;

  const room = roomManager.getOrCreateRoom(roomCode, userId);

  const connection = {
    userId,
    send: (msg: ServerMessage) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    },
  };

  room.addConnection(userId, connection);
  console.log(`[WS] User ${userId} connected to room ${roomCode}`);

  ws.on('message', (raw: string) => {
    try {
      const msg = JSON.parse(raw.toString()) as ClientMessage;
      room.handleMessage(userId, msg);
    } catch (e) {
      console.error('[WS ERROR] Failed to parse message:', e);
    }
  });

  ws.on('close', () => {
    console.log(`[WS] User ${userId} disconnected from room ${roomCode}`);
    room.removeConnection(userId);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[AUTH SERVER & WS] Running on http://${HOST}:${PORT}`);
  if (!CLIENT_SECRET) {
    console.warn(`[WARNING] DISCORD_CLIENT_SECRET is not set! Token exchange will fail until configured.`);
  } else {
    console.log(`[AUTH SERVER] Client ID: ${CLIENT_ID} | Secret: configured`);
  }
});
