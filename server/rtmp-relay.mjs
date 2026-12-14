import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * Localise automatiquement le binaire ffmpeg sur Windows / macOS / Linux.
 */
export function findFfmpegBinary() {
  const candidates = ['ffmpeg'];
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const userProfile = process.env.USERPROFILE || os.homedir();
    const relayDir = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(
      path.join(userProfile, '.local', 'ffmpeg', 'ffmpeg.exe'),
      path.join(relayDir, 'ffmpeg.exe'),
      'C:\\ffmpeg\\bin\\ffmpeg.exe',
      'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
      path.join(userProfile, 'scoop', 'shims', 'ffmpeg.exe')
    );
    // Scan WinGet packages directory if present
    const wingetPkgDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    try {
      if (fs.existsSync(wingetPkgDir)) {
        for (const entry of fs.readdirSync(wingetPkgDir)) {
          if (entry.toLowerCase().includes('ffmpeg')) {
            const sub = path.join(wingetPkgDir, entry);
            for (const subEntry of fs.readdirSync(sub)) {
              const binPath = path.join(sub, subEntry, 'bin', 'ffmpeg.exe');
              if (fs.existsSync(binPath)) candidates.push(binPath);
            }
          }
        }
      }
    } catch {}
  } else {
    candidates.push('/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg');
  }

  for (const bin of candidates) {
    try {
      const res = spawnSync(bin, ['-version'], { stdio: 'ignore', timeout: 2500 });
      if (res.status === 0) {
        return bin;
      }
    } catch {}
  }
  return null;
}

let ffmpegDownloadPromise = null;

function downloadFileFollowingRedirects(url, destTmpPath, redirectsLeft = 6) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'MonClubBillard/1.6.6' }, timeout: 30000 },
      (res) => {
        const status = res.statusCode || 200;
        const loc = res.headers?.location;
        if ([301, 302, 303, 307, 308].includes(status) && loc && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(loc, url).toString();
          downloadFileFollowingRedirects(nextUrl, destTmpPath, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`Téléchargement FFmpeg échoué (HTTP ${status})`));
          return;
        }
        const fileStream = fs.createWriteStream(destTmpPath);
        res.pipe(fileStream);
        fileStream.on('finish', () => {
          fileStream.close(() => resolve());
        });
        fileStream.on('error', (err) => {
          try { fs.unlinkSync(destTmpPath); } catch {}
          reject(err);
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Timeout téléchargement FFmpeg'));
    });
    req.on('error', (err) => {
      try { fs.unlinkSync(destTmpPath); } catch {}
      reject(err);
    });
  });
}

/**
 * Télécharge automatiquement ffmpeg.exe sous ~/.local/ffmpeg/ffmpeg.exe sous Windows s'il est absent.
 */
export async function ensureFfmpegBinary() {
  const existing = findFfmpegBinary();
  if (existing) return existing;
  if (process.platform !== 'win32') return null;

  if (!ffmpegDownloadPromise) {
    ffmpegDownloadPromise = (async () => {
      const targetDir = path.join(os.homedir(), '.local', 'ffmpeg');
      const targetExe = path.join(targetDir, 'ffmpeg.exe');
      const tmpExe = `${targetExe}.tmp`;
      const downloadUrl = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-x64';

      try {
        fs.mkdirSync(targetDir, { recursive: true });
        if (fs.existsSync(tmpExe)) {
          try { fs.unlinkSync(tmpExe); } catch {}
        }
        console.log('  ⏳ Téléchargement automatique de FFmpeg en cours...');
        await downloadFileFollowingRedirects(downloadUrl, tmpExe);
        if (fs.existsSync(targetExe)) {
          try { fs.unlinkSync(targetExe); } catch {}
        }
        fs.renameSync(tmpExe, targetExe);
        const verified = findFfmpegBinary();
        if (verified) {
          console.log(`  ✅ FFmpeg installé automatiquement : ${verified}\n`);
        }
        return verified;
      } catch (err) {
        console.warn('  ⚠️ Échec installation automatique FFmpeg :', err?.message || err);
        return null;
      } finally {
        ffmpegDownloadPromise = null;
      }
    })();
  }
  return ffmpegDownloadPromise;
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeUInt32BE(Math.floor(len / 0x100000000), 2);
    header.writeUInt32BE(len >>> 0, 6);
  }
  return Buffer.concat([header, payloadBuf]);
}

function sendWsJson(socket, obj) {
  if (!socket || socket.destroyed || !socket.writable) return;
  try {
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    socket.write(encodeWsFrame(0x1, buf));
  } catch {}
}

function normalizeRtmpUrl(rtmpUrl, streamKey) {
  const base = String(rtmpUrl || '').trim();
  const key = String(streamKey || '').trim();
  if (!base || !key) return '';
  if (base.endsWith('/')) return `${base}${key}`;
  return `${base}/${key}`;
}

let activeRelayConnections = 0;
let activeFfmpegProcesses = 0;

function handleRelayWebSocketConnection(socket) {
  let recvBuffer = Buffer.alloc(0);
  let fragmentedChunks = [];
  let fragmentedOpcode = null;
  let isAlive = true;
  let cleanedUp = false;
  activeRelayConnections += 1;

  /** @type {Map<string, { proc: import('node:child_process').ChildProcess, label: string, id: string, targetIds: string[], bytesSent: number, announcedLive: boolean, backpressured: boolean, droppedChunks: number }>} */
  const activeProcesses = new Map();
  let bytesReceived = 0;

  const stopAllTargets = (notify = true) => {
    for (const [, item] of activeProcesses.entries()) {
      activeFfmpegProcesses = Math.max(0, activeFfmpegProcesses - 1);
      try {
        if (item.proc.stdin && !item.proc.stdin.destroyed && !item.proc.stdin.writableEnded) {
          item.proc.stdin.end();
        }
      } catch {}
      try {
        item.proc.kill('SIGTERM');
      } catch {}
      if (notify) {
        for (const tid of item.targetIds) {
          sendWsJson(socket, { type: 'target_status', id: tid, status: 'stopped' });
        }
      }
    }
    activeProcesses.clear();
    if (notify) {
      sendWsJson(socket, { type: 'relay_stopped' });
    }
  };

  // WebSocket ping/pong heartbeat to detect and clean up zombie connections
  const heartbeatInterval = setInterval(() => {
    if (socket.destroyed || !socket.writable) {
      cleanupConnection();
      return;
    }
    if (!isAlive) {
      console.log('[Relais Live] Connexion inactive (timeout ping/pong), nettoyage du flux.');
      cleanupConnection();
      try { socket.destroy(); } catch {}
      return;
    }
    isAlive = false;
    try {
      socket.write(encodeWsFrame(0x9, Buffer.from('hb')));
    } catch {
      cleanupConnection();
    }
  }, 25_000);

  const cleanupConnection = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearInterval(heartbeatInterval);
    stopAllTargets(false);
    activeRelayConnections = Math.max(0, activeRelayConnections - 1);
  };

  const startTargets = async (targets, quality = {}, mimeType = '') => {
    stopAllTargets(false);
    bytesReceived = 0;

    const bitrateKbps = Math.max(800, Math.min(8000, Number(quality?.bitrateKbps) || 2500));
    const fps = Math.max(15, Math.min(60, Number(quality?.fps) || 30));
    const bufsizeKbps = bitrateKbps * 2;
    const gopSize = fps * 2;

    const normalizedMime = String(mimeType || '').toLowerCase();
    const isMp4Input = normalizedMime.includes('mp4');
    const isWebmInput = !normalizedMime || normalizedMime.includes('webm');
    const inputFormatArgs = isMp4Input
      ? ['-probesize', '131072', '-analyzeduration', '1500000', '-f', 'mp4']
      : isWebmInput
        ? ['-probesize', '65536', '-analyzeduration', '1000000', '-f', 'webm']
        : ['-probesize', '131072', '-analyzeduration', '1500000'];

    let ffmpegBin = findFfmpegBinary();
    if (!ffmpegBin) {
      sendWsJson(socket, { type: 'target_status', id: 'ffmpeg', status: 'connecting', label: 'Installation FFmpeg...' });
      ffmpegBin = await ensureFfmpegBinary();
    }
    if (!ffmpegBin) {
      sendWsJson(socket, {
        type: 'error',
        code: 'FFMPEG_NOT_FOUND',
        message: 'FFmpeg est introuvable sur ce serveur/PC. Installez FFmpeg (winget install Gyan.FFmpeg ou apt install ffmpeg) pour diffuser directement vers Facebook et YouTube.'
      });
      return;
    }

    const validTargets = (Array.isArray(targets) ? targets : [])
      .map(t => ({ ...t, fullUrl: normalizeRtmpUrl(t?.rtmpUrl, t?.streamKey) }))
      .filter(t => t && t.fullUrl);
    if (validTargets.length === 0) {
      sendWsJson(socket, {
        type: 'error',
        code: 'NO_TARGETS',
        message: 'Aucune plateforme avec une clé de stream valide n’est activée.'
      });
      return;
    }

    for (const target of validTargets) {
      sendWsJson(socket, { type: 'target_status', id: target.id, status: 'connecting', label: target.label || target.id });
    }

    // Single H.264 encode: use -f tee when streaming to 2+ platforms simultaneously (cuts CPU in half)
    const useTee = validTargets.length > 1;
    const baseArgs = [
      '-hide_banner',
      '-loglevel', 'warning',
      '-stats',
      '-fflags', '+genpts+nobuffer',
      ...inputFormatArgs,
      '-i', 'pipe:0',
      '-map', '0:v:0',
      '-map', '0:a:0?',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-tune', 'zerolatency',
      '-b:v', `${bitrateKbps}k`,
      '-maxrate', `${bitrateKbps}k`,
      '-bufsize', `${bufsizeKbps}k`,
      '-pix_fmt', 'yuv420p',
      '-r', `${fps}`,
      '-g', `${gopSize}`,
      '-keyint_min', `${gopSize}`,
      '-sc_threshold', '0',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '44100',
      '-ac', '2'
    ];

    const outputArgs = useTee
      ? [
          '-flags', '+global_header',
          '-f', 'tee',
          validTargets.map(t => `[f=flv:onfail=ignore]${t.fullUrl}`).join('|')
        ]
      : ['-f', 'flv', validTargets[0].fullUrl];

    const procKey = useTee ? 'tee_multi' : validTargets[0].id;
    const targetIds = validTargets.map(t => t.id);
    const maskedTargets = validTargets.map(t => {
      const k = String(t.streamKey || '');
      const tail = k.length > 4 ? `****${k.slice(-4)}` : '****';
      return `${t.label || t.id} -> ${t.rtmpUrl} (${tail})`;
    }).join(' | ');
    const inputLabel = isMp4Input ? 'MP4' : isWebmInput ? 'WebM' : 'Auto';
    console.log(`[Relais Live] Démarrage diffusion [${inputLabel}] @ ${bitrateKbps}k ${fps}fps ${useTee ? '[TEE mono-encodage] ' : ''}: ${maskedTargets}`);
    const proc = spawn(ffmpegBin, [...baseArgs, ...outputArgs], { stdio: ['pipe', 'ignore', 'pipe'] });
    const entry = {
      proc,
      label: validTargets.map(t => t.label || t.id).join(' + '),
      id: procKey,
      targetIds,
      bytesSent: 0,
      announcedLive: false,
      backpressured: false,
      droppedChunks: 0
    };
    activeProcesses.set(procKey, entry);
    activeFfmpegProcesses += 1;

    proc.stdin.on('error', () => {
      // Safely ignore EPIPE / ERR_STREAM_DESTROYED when FFmpeg exits mid-write
    });

    let stderrTail = '';
    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderrTail = (stderrTail + text).slice(-1200);
      const trimmed = text.trim();
      if (trimmed && !trimmed.startsWith('frame=')) {
        console.log(`[FFmpeg] ${trimmed}`);
      }
      const frameMatch = text.match(/frame=\s*(\d+)/);
      const frameCount = frameMatch ? Number(frameMatch[1]) : 0;
      if (!entry.announcedLive && frameCount > 0) {
        entry.announcedLive = true;
        console.log(`[Relais Live] Flux actif envoyé vers ${entry.label} (frame=${frameCount})`);
        for (const tid of targetIds) {
          sendWsJson(socket, { type: 'target_status', id: tid, status: 'live' });
        }
      }
    });

    proc.on('close', (code) => {
      if (activeProcesses.get(procKey)?.proc === proc) {
        activeProcesses.delete(procKey);
        activeFfmpegProcesses = Math.max(0, activeFfmpegProcesses - 1);
        console.log(`[Relais Live] FFmpeg arrêté (code ${code})`);
        if (code !== 0 && code !== null) {
          const msg = stderrTail.trim() || `FFmpeg arrêté (code ${code}). Vérifiez votre clé de stream.`;
          for (const tid of targetIds) {
            sendWsJson(socket, { type: 'target_status', id: tid, status: 'error', message: msg });
          }
        } else {
          for (const tid of targetIds) {
            sendWsJson(socket, { type: 'target_status', id: tid, status: 'stopped' });
          }
        }
      }
    });

    sendWsJson(socket, { type: 'relay_started', targetCount: validTargets.length, teeMode: useTee, bitrateKbps, fps, inputFormat: inputLabel });
  };

  const handleMessage = (opcode, payload) => {
    isAlive = true;
    if (opcode === 0x1) {
      // Text JSON control message
      try {
        const msg = JSON.parse(payload.toString('utf8'));
        if (msg.type === 'ping') {
          const ffmpegPath = findFfmpegBinary();
          sendWsJson(socket, { type: 'pong', ffmpegAvailable: Boolean(ffmpegPath), ffmpegPath });
        } else if (msg.type === 'start') {
          startTargets(msg.targets, msg.quality, msg.mimeType);
        } else if (msg.type === 'stop') {
          stopAllTargets(true);
        }
      } catch {}
    } else if (opcode === 0x2) {
      // Binary WebM/MP4 chunk -> fan out to every active FFmpeg target with safe backpressure handling
      const isFirstChunk = bytesReceived === 0 && payload.length > 0;
      bytesReceived += payload.length;
      if (isFirstChunk) {
        console.log(`[Relais Live] Flux vidéo reçu du navigateur (${Math.max(1, Math.round(payload.length / 1024))} Ko), envoi vers FFmpeg/RTMP...`);
      }
      for (const [id, entry] of activeProcesses.entries()) {
        const stdin = entry.proc.stdin;
        if (!stdin || !stdin.writable || stdin.destroyed || stdin.writableEnded || entry.proc.killed) {
          continue;
        }
        // Protect server memory under severe upstream congestion while preserving initial container headers
        if (!isFirstChunk && entry.backpressured && stdin.writableLength > 2 * 1024 * 1024) {
          entry.droppedChunks += 1;
          continue;
        }
        try {
          const ok = stdin.write(payload);
          entry.bytesSent += payload.length;
          if (!ok && !entry.backpressured) {
            entry.backpressured = true;
            stdin.once('drain', () => {
              entry.backpressured = false;
            });
          }
        } catch (err) {
          sendWsJson(socket, {
            type: 'target_status',
            id,
            status: 'error',
            message: String(err?.message || 'Erreur écriture flux')
          });
        }
      }
    }
  };

  socket.on('data', (chunk) => {
    recvBuffer = Buffer.concat([recvBuffer, chunk]);

    while (recvBuffer.length >= 2) {
      const byte0 = recvBuffer[0];
      const byte1 = recvBuffer[1];
      const fin = Boolean(byte0 & 0x80);
      const opcode = byte0 & 0x0f;
      const masked = Boolean(byte1 & 0x80);
      let payloadLen = byte1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (recvBuffer.length < 4) return;
        payloadLen = recvBuffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (recvBuffer.length < 10) return;
        const hi = recvBuffer.readUInt32BE(2);
        const lo = recvBuffer.readUInt32BE(6);
        payloadLen = hi * 0x100000000 + lo;
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (recvBuffer.length < offset + maskLen + payloadLen) return;

      let maskKey = null;
      if (masked) {
        maskKey = recvBuffer.subarray(offset, offset + 4);
        offset += 4;
      }

      const payload = Buffer.from(recvBuffer.subarray(offset, offset + payloadLen));
      recvBuffer = recvBuffer.subarray(offset + payloadLen);

      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i % 4];
        }
      }

      if (opcode === 0x8) {
        // Close frame
        cleanupConnection();
        try {
          socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
        } catch {}
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        isAlive = true;
        try {
          socket.write(encodeWsFrame(0xA, payload));
        } catch {}
        continue;
      }
      if (opcode === 0xA) {
        isAlive = true;
        continue;
      }

      if (opcode === 0x0) {
        // Continuation
        fragmentedChunks.push(payload);
        if (fin && fragmentedOpcode !== null) {
          const full = Buffer.concat(fragmentedChunks);
          const op = fragmentedOpcode;
          fragmentedChunks = [];
          fragmentedOpcode = null;
          handleMessage(op, full);
        }
      } else if (!fin) {
        fragmentedOpcode = opcode;
        fragmentedChunks = [payload];
      } else {
        handleMessage(opcode, payload);
      }
    }
  });

  socket.on('close', () => {
    cleanupConnection();
  });
  socket.on('error', () => {
    cleanupConnection();
  });

  // Send immediate hello with ffmpeg status
  const ffmpegPath = findFfmpegBinary();
  sendWsJson(socket, {
    type: 'hello',
    ffmpegAvailable: Boolean(ffmpegPath),
    ffmpegPath
  });
}

/**
 * Attache le relais WebSocket Multi-RTMP sur un serveur HTTP/HTTPS existant (Vite Dev / Preview).
 */
export function attachRtmpRelayToHttpServer(httpServer, routePath = '/api/rtmp-relay') {
  if (!httpServer || httpServer.__mcbRelayAttached) return;
  httpServer.__mcbRelayAttached = true;

  httpServer.on('upgrade', (req, socket, head) => {
    const reqUrl = (req.url || '').split('?')[0];
    if (reqUrl !== routePath) return;

    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(`${key}${WS_GUID}`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n'
      ].join('\r\n')
    );

    if (head && head.length > 0) {
      socket.unshift(head);
    }

    handleRelayWebSocketConnection(socket);
  });
}

function fetchHttpsJsonText(targetUrl, redirectsLeft = 2) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      targetUrl,
      {
        headers: {
          'User-Agent': 'MonClubBillard/1.6',
          Accept: 'application/json'
        },
        timeout: 8000
      },
      (upstreamRes) => {
        const status = upstreamRes.statusCode || 200;
        const loc = upstreamRes.headers?.location;
        if ([301, 302, 307, 308].includes(status) && loc && redirectsLeft > 0) {
          upstreamRes.resume();
          const nextUrl = new URL(loc, targetUrl).toString();
          fetchHttpsJsonText(nextUrl, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        const chunks = [];
        upstreamRes.on('data', (c) => chunks.push(c));
        upstreamRes.on('end', () => {
          resolve({
            statusCode: status,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Délai dépassé vers api.cuescore.com'));
    });
    req.on('error', reject);
  });
}

/**
 * Proxy HTTP côté PC (Vite Dev/Preview & Relais standalone) pour interroger CueScore sans blocage CORS.
 */
export async function handleCueScoreProxyRequest(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  let tournamentId = '';
  try {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    tournamentId = String(parsedUrl.searchParams.get('id') || '').trim();
  } catch {}

  if (!/^\d+$/.test(tournamentId)) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Paramètre id tournoi CueScore manquant ou invalide.' }));
    return;
  }

  try {
    const targetUrl = `https://api.cuescore.com/tournament/?id=${encodeURIComponent(tournamentId)}`;
    const upstream = await fetchHttpsJsonText(targetUrl);
    res.statusCode = upstream.statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(upstream.body);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: String(err?.message || 'Erreur proxy CueScore') }));
  }
}

/**
 * Lance un serveur relais autonome (PC local ou conteneur Cloud Fly.io / Railway / Render).
 */
export function startStandaloneRelayServer(
  port = Number(process.env.PORT || process.env.RELAY_PORT || 8765),
  host = process.env.RELAY_HOST || '127.0.0.1'
) {
  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/api/cuescore') {
      handleCueScoreProxyRequest(req, res);
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const ffmpegPath = findFfmpegBinary();
    if (reqPath === '/health') {
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          ok: true,
          status: 'healthy',
          uptimeSec: Math.round(process.uptime()),
          activeConnections: activeRelayConnections,
          activeStreams: activeFfmpegProcesses,
          ffmpegAvailable: Boolean(ffmpegPath),
          ffmpegPath
        })
      );
      return;
    }
    res.end(
      JSON.stringify({
        ok: true,
        ffmpegAvailable: Boolean(ffmpegPath),
        ffmpegPath,
        activeStreams: activeFfmpegProcesses
      })
    );
  });

  attachRtmpRelayToHttpServer(server, '/api/rtmp-relay');

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.log(`  📡 Relais Live (port ${port}) déjà actif sur ws://${host}:${port}/api/rtmp-relay\n`);
    } else {
      console.error('Relay server error:', err);
    }
  });

  server.listen(port, host, () => {
    const ffmpegPath = findFfmpegBinary();
    console.log(`\n  📡 Relais Live Facebook/YouTube actif sur ws://${host}:${port}/api/rtmp-relay`);
    console.log(`  💚 Healthcheck : http://${host}:${port}/health`);
    console.log(`  🎱 Proxy CueScore actif sur http://${host}:${port}/api/cuescore`);
    if (ffmpegPath) {
      console.log(`  🎬 FFmpeg : Détecté (${ffmpegPath})\n`);
    } else {
      console.log('  🎬 FFmpeg : absent, installation automatique en cours...');
      ensureFfmpegBinary();
    }
  });

  return server;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  startStandaloneRelayServer(
    Number(process.env.PORT || process.env.RELAY_PORT || 8765),
    process.env.RELAY_HOST || '127.0.0.1'
  );
}
