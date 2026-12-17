/**
 * Contrôle léger d'OBS Studio via le serveur WebSocket v5 intégré nativement à OBS (OBS 28+).
 * Inclut :
 * - Diagnostics précis (mot de passe code 4009, OBS v4 < 28, Mixed Content HTTPS/IP LAN, Brave Shields, Safari)
 * - Auto-configuration de scène + Source Navigateur en 1 clic (`autoConfigureObsScene`)
 * - Mode Simulateur OBS en mémoire pour préparer & tester sur PC pro sans OBS installé
 */

export interface ObsStatusSnapshot {
  connected: boolean;
  streaming: boolean;
  obsVersion?: string;
  obsWebSocketVersion?: string;
  simulated?: boolean;
  error?: string;
}

export type ObsSimulatorErrorMode = 'none' | 'wrong_password' | 'offline';

export interface AutoConfigureObsSceneOptions {
  sceneName: string;
  inputName: string;
  url: string;
  rerouteAudio?: boolean;
  switchScene?: boolean;
  transparentCss?: boolean;
}

export interface AutoConfigureObsSceneResult {
  ok: boolean;
  obsVersion?: string;
  sceneName: string;
  inputName: string;
  createdScene: boolean;
  createdInput: boolean;
  canvasWidth: number;
  canvasHeight: number;
  streamServiceConfigured: boolean;
  warning?: string;
  simulated?: boolean;
  error?: string;
}

const DEFAULT_OBS_WS_URL = 'ws://127.0.0.1:4455';
const OBS_SIMULATOR_STORAGE_KEY = 'mcb_obs_simulator';

const TRANSPARENT_CSS =
  'html, body, #root { background-color: rgba(0, 0, 0, 0) !important; background-image: none !important; margin: 0 auto; overflow: hidden; }';

// ============================================================================
// SIMULATEUR OBS STUDIO EN MÉMOIRE (TEST SUR PC PRO SANS OBS INSTALLÉ)
// ============================================================================

let simErrorMode: ObsSimulatorErrorMode = 'none';
let simStreaming = false;
const simScenes = new Set<string>(['Scène']);
const simInputs = new Map<string, { sceneName: string; url: string }>();

export function isObsSimulatorEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(OBS_SIMULATOR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setObsSimulatorEnabled(on: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (on) {
      localStorage.setItem(OBS_SIMULATOR_STORAGE_KEY, '1');
    } else {
      localStorage.removeItem(OBS_SIMULATOR_STORAGE_KEY);
      simStreaming = false;
      simErrorMode = 'none';
    }
  } catch {}
}

export function getObsSimulatorErrorMode(): ObsSimulatorErrorMode {
  return simErrorMode;
}

export function setObsSimulatorErrorMode(mode: ObsSimulatorErrorMode): void {
  simErrorMode = mode;
}

function assertSimulatorHealthy(): void {
  if (simErrorMode === 'wrong_password') {
    throw new Error(
      'Mot de passe OBS WebSocket incorrect (code 4009 — Simulateur). Vérifiez le mot de passe dans OBS (Outils → Paramètres du serveur WebSocket).'
    );
  }
  if (simErrorMode === 'offline') {
    throw new Error(
      'Impossible de joindre OBS Studio sur ws://127.0.0.1:4455 (Simulateur hors ligne). Ouvrez OBS puis activez le serveur WebSocket.'
    );
  }
}

// ============================================================================
// DIAGNOSTICS NAVIGATEUR & AUTHENTIFICATION WEBSOCKET V5
// ============================================================================

function isLoopbackHost(hostname: string): boolean {
  const h = (hostname || '').toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1';
}

function detectBrowserHint(): string {
  if (typeof navigator === 'undefined') return '';
  const ua = navigator.userAgent || '';
  const isBrave = Boolean((navigator as unknown as { brave?: unknown }).brave);
  if (isBrave) {
    return ' Sur Brave, désactivez les Boucliers (icône lion) pour ce site afin d’autoriser la connexion locale vers OBS.';
  }
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua);
  if (isSafari) {
    return ' Safari bloque souvent ws://127.0.0.1 depuis HTTPS : utilisez Google Chrome ou Microsoft Edge sur le PC OBS.';
  }
  return '';
}

function buildConnectionErrorMessage(url: string, err?: any): string {
  const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';
  let parsed: URL | null = null;
  try {
    parsed = new URL(url);
  } catch {
    return `Adresse OBS WebSocket invalide : ${url}. Utilisez le format ws://127.0.0.1:4455.`;
  }

  const isInsecureWs = parsed.protocol === 'ws:';
  const nonLoopback = !isLoopbackHost(parsed.hostname);

  if (err?.name === 'SecurityError' || (isHttpsPage && isInsecureWs && nonLoopback)) {
    return `Adresse IP locale bloquée en HTTPS (Mixed Content : ${url}) — ouvrez la régie sur le PC OBS avec ws://127.0.0.1:4455 dans Chrome ou Edge.`;
  }

  const browserHint = detectBrowserHint();
  return `Impossible de joindre OBS Studio sur ${url}. Vérifiez qu'OBS Studio 28+ est ouvert et que Outils → Paramètres du serveur WebSocket est activé (port 4455).${browserHint}`;
}

function buildCloseCodeErrorMessage(code: number, receivedHello: boolean, url: string): string {
  if (code === 4009) {
    return "Mot de passe OBS WebSocket incorrect (code 4009). Vérifiez le mot de passe dans OBS (Outils → Paramètres du serveur WebSocket → Afficher les informations de connexion).";
  }
  if (code === 4008 || code === 4007) {
    return `Version OBS WebSocket incompatible (code ${code}) — utilisez OBS Studio 28+ (serveur WebSocket v5 intégré).`;
  }
  if (code === 4005 || code === 4006 || code === 4010) {
    return `Session OBS WebSocket interrompue (code ${code}). Réessayez ou redémarrez le serveur WebSocket dans OBS.`;
  }
  if (!receivedHello) {
    return `OBS a fermé la connexion avant la réponse Hello sur ${url} (code ${code || '?'}). Vérifiez que vous utilisez OBS Studio 28+ (WebSocket v5 sur le port 4455).${detectBrowserHint()}`;
  }
  return `Connexion OBS WebSocket fermée inopinément (code ${code || '?'}).`;
}

function toBase64(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary);
}

async function computeObsWebSocketAuth(
  password: string,
  salt: string,
  challenge: string
): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error(
      "Mot de passe OBS WebSocket requis : utilisez l'appli en HTTPS ou décochez « Activer l'authentification » dans OBS (Outils → Paramètres du serveur WebSocket)."
    );
  }
  const encoder = new TextEncoder();
  const secretHash = await crypto.subtle.digest('SHA-256', encoder.encode(`${password}${salt}`));
  const base64Secret = toBase64(secretHash);
  const authHash = await crypto.subtle.digest('SHA-256', encoder.encode(`${base64Secret}${challenge}`));
  return toBase64(authHash);
}

export interface ObsSessionContext {
  obsVersion?: string;
  obsWebSocketVersion?: string;
  call: <T = Record<string, any>>(
    requestType: string,
    requestData?: Record<string, any>
  ) => Promise<T>;
}

/**
 * Ouvre une session OBS WebSocket v5 authentifiée unique, exécute un ou plusieurs appels
 * avec support `requestData`, puis referme proprement la socket.
 */
export async function runObsSession<T>(
  wsUrl: string | undefined,
  password: string | undefined,
  runner: (ctx: ObsSessionContext) => Promise<T>,
  timeoutMs: number = 4500
): Promise<T> {
  const url = (wsUrl || '').trim() || DEFAULT_OBS_WS_URL;

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let receivedHello = false;
    let identified = false;
    let ws: WebSocket | null = null;
    let obsVersion: string | undefined;
    let obsWebSocketVersion: string | undefined;
    let reqCounter = 0;

    const pendingRequests = new Map<
      string,
      { requestType: string; resolve: (val: any) => void; reject: (err: Error) => void }
    >();

    const rejectAllPending = (err: Error) => {
      for (const p of pendingRequests.values()) {
        p.reject(err);
      }
      pendingRequests.clear();
    };

    const finish = (err: Error | null, data?: T) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (err) {
        rejectAllPending(err);
      }
      if (ws) {
        try {
          ws.onclose = null;
          ws.onerror = null;
          ws.onmessage = null;
          ws.close();
        } catch {}
      }
      if (err) reject(err);
      else resolve(data as T);
    };

    const timer = window.setTimeout(() => {
      const hint = !receivedHello
        ? `OBS Studio ne répond pas sur ${url}. Si vous utilisez une ancienne version d'OBS (< 28 / plugin v4 sur le port 4444), mettez à jour vers OBS Studio 28+ puis activez Outils → Paramètres du serveur WebSocket.${detectBrowserHint()}`
        : `Délai dépassé lors de la communication avec OBS Studio sur ${url}.`;
      finish(new Error(hint));
    }, timeoutMs);

    try {
      ws = new WebSocket(url);
    } catch (err: any) {
      finish(new Error(buildConnectionErrorMessage(url, err)));
      return;
    }

    const sendRequest = <R = Record<string, any>>(
      requestType: string,
      requestData?: Record<string, any>
    ): Promise<R> => {
      return new Promise<R>((resReq, rejReq) => {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          rejReq(new Error('Connexion OBS WebSocket fermée.'));
          return;
        }
        const requestId = `mcb_${Date.now()}_${++reqCounter}`;
        pendingRequests.set(requestId, { requestType, resolve: resReq, reject: rejReq });
        try {
          ws.send(
            JSON.stringify({
              op: 6,
              d: {
                requestType,
                requestId,
                ...(requestData ? { requestData } : {})
              }
            })
          );
        } catch (err: any) {
          pendingRequests.delete(requestId);
          rejReq(err instanceof Error ? err : new Error('Impossible d’envoyer la requête OBS.'));
        }
      });
    };

    ws.onerror = () => {
      finish(new Error(buildConnectionErrorMessage(url)));
    };

    ws.onclose = (ev) => {
      if (settled) return;
      finish(new Error(buildCloseCodeErrorMessage(ev.code, receivedHello, url)));
    };

    ws.onmessage = async (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        const op = msg?.op;
        const d = msg?.d;

        if (op === 0) {
          // Hello -> Identify
          receivedHello = true;
          if (typeof d?.obsVersion === 'string') obsVersion = d.obsVersion;
          if (typeof d?.obsWebSocketVersion === 'string') obsWebSocketVersion = d.obsWebSocketVersion;

          const authSpec = d?.authentication;
          let authHeader: string | undefined;
          if (authSpec?.challenge && authSpec?.salt) {
            if (!password) {
              finish(
                new Error(
                  "OBS Studio demande un mot de passe WebSocket. Saisissez-le ci-dessous (ou décochez l'authentification dans OBS)."
                )
              );
              return;
            }
            authHeader = await computeObsWebSocketAuth(password, authSpec.salt, authSpec.challenge);
          }
          ws?.send(
            JSON.stringify({
              op: 1,
              d: {
                rpcVersion: 1,
                ...(authHeader ? { authentication: authHeader } : {}),
                eventSubscriptions: 0
              }
            })
          );
        } else if (op === 2) {
          // Identified -> execute session runner
          if (identified) return;
          identified = true;
          try {
            const result = await runner({
              obsVersion,
              obsWebSocketVersion,
              call: sendRequest
            });
            finish(null, result);
          } catch (runErr: any) {
            finish(runErr instanceof Error ? runErr : new Error(String(runErr || 'Erreur commande OBS')));
          }
        } else if (op === 7 && d?.requestId) {
          const pending = pendingRequests.get(d.requestId);
          if (!pending) return;
          pendingRequests.delete(d.requestId);

          const ok = Boolean(d?.requestStatus?.result);
          const code = d?.requestStatus?.code;
          if (!ok) {
            // OBS code 500 = Output already active (StartStream) or inactive (StopStream)
            if (pending.requestType === 'StartStream' && code === 500) {
              pending.resolve({ alreadyActive: true });
              return;
            }
            if (pending.requestType === 'StopStream' && code === 500) {
              pending.resolve({ alreadyStopped: true });
              return;
            }
            pending.reject(
              new Error(
                d?.requestStatus?.comment ||
                  `OBS a refusé la commande ${pending.requestType} (code ${code ?? '?'}).`
              )
            );
            return;
          }
          pending.resolve(d?.responseData || {});
        }
      } catch (err: any) {
        finish(err instanceof Error ? err : new Error('Réponse OBS WebSocket invalide.'));
      }
    };
  });
}

export async function checkObsStatus(wsUrl?: string, password?: string): Promise<ObsStatusSnapshot> {
  if (isObsSimulatorEnabled()) {
    try {
      assertSimulatorHealthy();
      return {
        connected: true,
        streaming: simStreaming,
        obsVersion: '30.2.3 (Simulé)',
        obsWebSocketVersion: '5.5.2',
        simulated: true
      };
    } catch (err: any) {
      return {
        connected: false,
        streaming: false,
        simulated: true,
        error: err?.message || 'Simulateur OBS hors ligne.'
      };
    }
  }

  try {
    return await runObsSession<ObsStatusSnapshot>(
      wsUrl,
      password,
      async ({ call, obsVersion, obsWebSocketVersion }) => {
        const res = await call<{ outputActive?: boolean }>('GetStreamStatus');
        return {
          connected: true,
          streaming: Boolean(res?.outputActive),
          obsVersion,
          obsWebSocketVersion
        };
      },
      3000
    );
  } catch (err: any) {
    return {
      connected: false,
      streaming: false,
      error: err?.message || 'OBS Studio non détecté.'
    };
  }
}

export async function startObsStream(wsUrl?: string, password?: string): Promise<void> {
  if (isObsSimulatorEnabled()) {
    assertSimulatorHealthy();
    simStreaming = true;
    return;
  }
  await runObsSession(wsUrl, password, async ({ call }) => {
    await call('StartStream');
  }, 4000);
}

export async function stopObsStream(wsUrl?: string, password?: string): Promise<void> {
  if (isObsSimulatorEnabled()) {
    assertSimulatorHealthy();
    simStreaming = false;
    return;
  }
  await runObsSession(wsUrl, password, async ({ call }) => {
    await call('StopStream');
  }, 4000);
}

/**
 * Configure automatiquement une scène + une Source Navigateur plein écran dans OBS Studio en 1 clic
 * via OBS WebSocket v5 (idempotent : met à jour et rafraîchit la source si elle existe déjà).
 */
export async function autoConfigureObsScene(
  wsUrl: string | undefined,
  password: string | undefined,
  options: AutoConfigureObsSceneOptions
): Promise<AutoConfigureObsSceneResult> {
  if (isObsSimulatorEnabled()) {
    try {
      assertSimulatorHealthy();
      const createdScene = !simScenes.has(options.sceneName);
      simScenes.add(options.sceneName);
      const createdInput = !simInputs.has(options.inputName);
      simInputs.set(options.inputName, { sceneName: options.sceneName, url: options.url });
      return {
        ok: true,
        obsVersion: '30.2.3 (Simulé)',
        sceneName: options.sceneName,
        inputName: options.inputName,
        createdScene,
        createdInput,
        canvasWidth: 1920,
        canvasHeight: 1080,
        streamServiceConfigured: true,
        simulated: true
      };
    } catch (err: any) {
      return {
        ok: false,
        sceneName: options.sceneName,
        inputName: options.inputName,
        createdScene: false,
        createdInput: false,
        canvasWidth: 1920,
        canvasHeight: 1080,
        streamServiceConfigured: false,
        simulated: true,
        error: err?.message || 'Erreur simulateur OBS.'
      };
    }
  }

  try {
    return await runObsSession<AutoConfigureObsSceneResult>(
      wsUrl,
      password,
      async ({ call, obsVersion: helloObsVersion }) => {
        // 1. Version & Canvas dimensions
        let obsVersion = helloObsVersion;
        try {
          const ver = await call<{ obsVersion?: string }>('GetVersion');
          if (ver?.obsVersion) obsVersion = ver.obsVersion;
        } catch {}

        let canvasWidth = 1920;
        let canvasHeight = 1080;
        try {
          const video = await call<{ baseWidth?: number; baseHeight?: number }>('GetVideoSettings');
          if (video?.baseWidth && video.baseWidth >= 640) canvasWidth = video.baseWidth;
          if (video?.baseHeight && video.baseHeight >= 360) canvasHeight = video.baseHeight;
        } catch {}

        // 2. Scene check / creation
        let createdScene = false;
        const sceneList = await call<{ scenes?: Array<{ sceneName?: string }> }>('GetSceneList');
        const sceneExists = Boolean(
          sceneList?.scenes?.some(s => s?.sceneName === options.sceneName)
        );
        if (!sceneExists) {
          await call('CreateScene', { sceneName: options.sceneName });
          createdScene = true;
        }

        // 3. Browser source check / creation / update
        const inputList = await call<{ inputs?: Array<{ inputName?: string }> }>('GetInputList', {
          inputKind: 'browser_source'
        });
        const inputExists = Boolean(
          inputList?.inputs?.some(i => i?.inputName === options.inputName)
        );

        const inputSettings: Record<string, any> = {
          url: options.url,
          width: canvasWidth,
          height: canvasHeight,
          fps: 30,
          fps_custom: true,
          reroute_audio: options.rerouteAudio !== false,
          shutdown: false,
          restart_when_active: false,
          ...(options.transparentCss ? { css: TRANSPARENT_CSS } : {})
        };

        let createdInput = false;
        let sceneItemId: number | undefined;

        if (!inputExists) {
          const created = await call<{ sceneItemId?: number }>('CreateInput', {
            sceneName: options.sceneName,
            inputName: options.inputName,
            inputKind: 'browser_source',
            inputSettings,
            sceneItemEnabled: true
          });
          createdInput = true;
          sceneItemId = created?.sceneItemId;
        } else {
          await call('SetInputSettings', {
            inputName: options.inputName,
            inputSettings,
            overlay: true
          });

          try {
            const itemRes = await call<{ sceneItemId?: number }>('GetSceneItemId', {
              sceneName: options.sceneName,
              sourceName: options.inputName
            });
            sceneItemId = itemRes?.sceneItemId;
          } catch {
            const added = await call<{ sceneItemId?: number }>('CreateSceneItem', {
              sceneName: options.sceneName,
              sourceName: options.inputName,
              sceneItemEnabled: true
            });
            sceneItemId = added?.sceneItemId;
          }

          // Force cacheless refresh so OBS immediately loads the updated URL/settings
          try {
            await call('PressInputPropertiesButton', {
              inputName: options.inputName,
              propertyName: 'refreshnocache'
            });
          } catch {}
        }

        // 4. Exact canvas fit transform
        if (typeof sceneItemId === 'number') {
          try {
            await call('SetSceneItemTransform', {
              sceneName: options.sceneName,
              sceneItemId,
              sceneItemTransform: {
                positionX: 0,
                positionY: 0,
                boundsType: 'OBS_BOUNDS_SCALE_INNER',
                boundsWidth: canvasWidth,
                boundsHeight: canvasHeight,
                boundsAlignment: 0
              }
            });
          } catch {}
        }

        // 5. Optionally switch active scene
        if (options.switchScene !== false) {
          try {
            await call('SetCurrentProgramScene', { sceneName: options.sceneName });
          } catch {}
        }

        // 6. Check if a stream service / key is configured in OBS
        let streamServiceConfigured = true;
        let warning: string | undefined;
        try {
          const svc = await call<{
            streamServiceType?: string;
            streamServiceSettings?: { key?: string; server?: string; service?: string };
          }>('GetStreamServiceSettings');
          const key = String(svc?.streamServiceSettings?.key || '').trim();
          const server = String(svc?.streamServiceSettings?.server || '').trim();
          const service = String(svc?.streamServiceSettings?.service || '').trim();
          if (!key && !server && !service) {
            streamServiceConfigured = false;
            warning =
              'Aucune clé Facebook/YouTube n’est encore configurée dans OBS (Paramètres → Stream). Pensez à la renseigner avant de démarrer le direct.';
          } else if (!key && svc?.streamServiceType === 'rtmp_custom') {
            streamServiceConfigured = false;
            warning =
              'Aucune clé de stream n’est renseignée dans OBS (Paramètres → Stream).';
          }
        } catch {}

        return {
          ok: true,
          obsVersion,
          sceneName: options.sceneName,
          inputName: options.inputName,
          createdScene,
          createdInput,
          canvasWidth,
          canvasHeight,
          streamServiceConfigured,
          warning
        };
      },
      7500
    );
  } catch (err: any) {
    return {
      ok: false,
      sceneName: options.sceneName,
      inputName: options.inputName,
      createdScene: false,
      createdInput: false,
      canvasWidth: 1920,
      canvasHeight: 1080,
      streamServiceConfigured: false,
      error: err?.message || 'Impossible de configurer OBS automatiquement.'
    };
  }
}

/**
 * Démarre une vérification périodique légère (anti-chevauchement) de l'état OBS WebSocket
 * afin de détecter si OBS est fermé ou si le stream est arrêté manuellement dans OBS.
 */
export function startObsStatusMonitor(opts: {
  wsUrl?: string;
  password?: string;
  intervalMs?: number;
  immediate?: boolean;
  onStatus: (snapshot: ObsStatusSnapshot) => void;
}): () => void {
  let stopped = false;
  let inFlight = false;
  const intervalMs = Math.max(2000, opts.intervalMs ?? 5000);

  const poll = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const snap = await checkObsStatus(opts.wsUrl, opts.password);
      if (!stopped) {
        opts.onStatus(snap);
      }
    } finally {
      inFlight = false;
    }
  };

  if (opts.immediate !== false) {
    poll();
  }
  const timer = window.setInterval(poll, intervalMs);

  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}
