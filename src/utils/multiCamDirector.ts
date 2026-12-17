import { supabase } from '../supabase';

export type DirectorCameraSourceType =
  | 'smartphone_webrtc'
  | 'usb'
  | 'screen_capture'
  | 'vdo'
  | 'external'
  | 'tournament_standings'
  | 'tournament_bracket'
  | 'matches_live_board'
  | 'club_leaderboard';

export function isVirtualScreenSource(sourceType: DirectorCameraSourceType): boolean {
  return (
    sourceType === 'tournament_standings' ||
    sourceType === 'tournament_bracket' ||
    sourceType === 'matches_live_board' ||
    sourceType === 'club_leaderboard'
  );
}
export type DirectorAssignmentType = 'table' | 'tournament_match' | 'live_match' | 'custom_view';
export type DirectorBroadcastMode = 'mosaic' | 'single';
export type DirectorMosaicLayout = 'auto' | 'side_by_side' | 'stacked' | 'grid_2x2';
export type DirectorLiveSituation = 'club_tables' | 'regional_match' | 'cuescore_live';

export interface RegionalMatchConfig {
  eventTitle: string;
  targetSets: number;
  player1Name: string;
  player1Club: string;
  player1PhotoUrl?: string;
  player2Name: string;
  player2Club: string;
  player2PhotoUrl?: string;
  score1: number;
  score2: number;
  cueScoreInput?: string;
  cueScoreTournamentId?: string;
  cueScoreTournamentName?: string;
  cueScoreVenueName?: string;
  cueScorePlayersCount?: number;
  cueScoreMatchesCount?: number;
  cueScorePlayingCount?: number;
  cueScoreMatchId?: string;
  cueScoreTableFilter?: string;
  cueScoreAutoSync?: boolean;
  cueScoreLastSyncAt?: number;
  cueScoreHasActiveMatch?: boolean;
  cueScoreShowCustomPrompt?: boolean;
  cueScoreCustomSubtitle?: string;
  cueScoreCustomP1Name?: string;
  cueScoreCustomP1Club?: string;
  cueScoreCustomP2Name?: string;
  cueScoreCustomP2Club?: string;
  cueScoreCustomScore1?: number;
  cueScoreCustomScore2?: number;
  cueScoreCustomTargetSets?: number;
}

export interface DirectorCameraSlot {
  id: string;
  name: string;
  enabled: boolean;
  sourceType: DirectorCameraSourceType;
  usbDeviceId?: string;
  externalUrl?: string;
  vdoRoom?: string;
  assignmentType: DirectorAssignmentType;
  tableId?: string;
  tournamentMatchId?: string;
  customViewTitle?: string;
  customViewShowAllScores?: boolean;
  rotation: number; // 0 | 90 | 180 | 270
  zoom: number; // 1..3
  fillMode: 'cover' | 'contain';
  forceMuted: boolean;
  brightness?: number; // 50..180 (default 100%)
  contrast?: number; // 50..180 (default 100%)
  saturation?: number; // 0..200 (default 100%)
}

export interface CameraImagePreset {
  id: string;
  label: string;
  brightness: number;
  contrast: number;
  saturation: number;
}

export const CAMERA_IMAGE_PRESETS: CameraImagePreset[] = [
  { id: 'normal', label: 'Normal', brightness: 100, contrast: 100, saturation: 100 },
  { id: 'dark_room', label: 'Salle sombre', brightness: 128, contrast: 110, saturation: 108 },
  { id: 'anti_glare', label: 'Anti-reflet', brightness: 86, contrast: 118, saturation: 112 },
  { id: 'vivid', label: 'Tapis vif', brightness: 104, contrast: 112, saturation: 132 }
];

export function hasCustomCameraImageGrading(
  slot?: Pick<DirectorCameraSlot, 'brightness' | 'contrast' | 'saturation'> | null
): boolean {
  if (!slot) return false;
  const b = Math.round(slot.brightness ?? 100);
  const c = Math.round(slot.contrast ?? 100);
  const s = Math.round(slot.saturation ?? 100);
  return b !== 100 || c !== 100 || s !== 100;
}

export function buildCameraVideoFilter(
  slot?: Pick<DirectorCameraSlot, 'brightness' | 'contrast' | 'saturation'> | null
): string {
  if (!slot) return 'none';
  const b = Math.max(50, Math.min(180, Math.round(slot.brightness ?? 100)));
  const c = Math.max(50, Math.min(180, Math.round(slot.contrast ?? 100)));
  const s = Math.max(0, Math.min(200, Math.round(slot.saturation ?? 100)));
  if (b === 100 && c === 100 && s === 100) return 'none';
  const parts: string[] = [];
  if (b !== 100) parts.push(`brightness(${b}%)`);
  if (c !== 100) parts.push(`contrast(${c}%)`);
  if (s !== 100) parts.push(`saturate(${s}%)`);
  return parts.join(' ');
}

export type StreamQualityPreset = '480p' | '720p' | '1080p';
export type BroadcastEngineMode = 'relay' | 'obs';

export interface StreamDestinationsConfig {
  broadcastEngine?: BroadcastEngineMode;
  obsWsUrl?: string;
  obsWsPassword?: string;
  facebookEnabled: boolean;
  facebookRtmpUrl: string;
  facebookStreamKey: string;
  facebookLiveUrl?: string;
  youtubeEnabled: boolean;
  youtubeRtmpUrl: string;
  youtubeStreamKey: string;
  youtubeLiveUrl?: string;
  customEnabled: boolean;
  customRtmpUrl: string;
  customStreamKey: string;
  customLiveUrl?: string;
  relayWsUrl: string;
  qualityPreset?: StreamQualityPreset;
}

export interface ShotClockState {
  enabled: boolean;
  durationSec: number; // 30 | 45 | 60
  extensionSec: number; // default 30
  running: boolean;
  remainingMs: number;
  startedAt: number | null;
  extensionUsed: boolean;
  soundEnabled: boolean;
}

export const DEFAULT_SHOT_CLOCK: ShotClockState = {
  enabled: false,
  durationSec: 45,
  extensionSec: 30,
  running: false,
  remainingMs: 45_000,
  startedAt: null,
  extensionUsed: false,
  soundEnabled: true
};

export function getShotClockRemainingMs(sc?: ShotClockState | null, now: number = Date.now()): number {
  if (!sc) return DEFAULT_SHOT_CLOCK.remainingMs;
  if (!sc.running || !sc.startedAt) return Math.max(0, sc.remainingMs);
  return Math.max(0, sc.remainingMs - Math.max(0, now - sc.startedAt));
}

export interface MosaicHeaderConfig {
  showBar: boolean;
  logoMode: 'club' | 'custom' | 'none';
  customLogoUrl?: string;
  logoHeightPx?: number; // 36..115 px
  logoBg?: 'circle' | 'transparent' | 'white' | 'dark_gold';
  logoPosition?: 'left' | 'right';
  showPlayerAvatars?: boolean;
}

export const DEFAULT_MOSAIC_HEADER: MosaicHeaderConfig = {
  showBar: true,
  logoMode: 'club',
  customLogoUrl: '',
  logoHeightPx: 62,
  logoBg: 'circle',
  logoPosition: 'left',
  showPlayerAvatars: true
};

export interface MultiCamDirectorState {
  situation: DirectorLiveSituation;
  regionalMatch: RegionalMatchConfig;
  cameras: DirectorCameraSlot[];
  broadcastMode: DirectorBroadcastMode;
  focusedCameraId: string | null;
  activeAudioCameraId: string | null;
  mosaicLayout: DirectorMosaicLayout;
  mosaicHeader?: MosaicHeaderConfig;
  obsFeaturedTableId?: string; // 'auto' ou ID de table vedette pour ?overlay=auto dans OBS
  isIntermission?: boolean;
  intermissionTitle?: string;
  intermissionSubtitle?: string;
  shotClock?: ShotClockState;
  isLiveStreaming: boolean;
  liveStartedAt: number | null;
  updatedAt: number;
}

export const DEFAULT_REGIONAL_MATCH: RegionalMatchConfig = {
  eventTitle: 'Tournoi Régional',
  targetSets: 5,
  player1Name: 'Joueur 1',
  player1Club: '',
  player1PhotoUrl: '',
  player2Name: 'Joueur 2',
  player2Club: '',
  player2PhotoUrl: '',
  score1: 0,
  score2: 0,
  cueScoreInput: '',
  cueScoreTournamentId: '',
  cueScoreTournamentName: '',
  cueScoreVenueName: '',
  cueScorePlayersCount: 0,
  cueScoreMatchesCount: 0,
  cueScorePlayingCount: 0,
  cueScoreMatchId: '',
  cueScoreTableFilter: '',
  cueScoreAutoSync: false,
  cueScoreLastSyncAt: 0,
  cueScoreHasActiveMatch: false,
  cueScoreShowCustomPrompt: false,
  cueScoreCustomSubtitle: '',
  cueScoreCustomP1Name: '',
  cueScoreCustomP1Club: '',
  cueScoreCustomP2Name: '',
  cueScoreCustomP2Club: '',
  cueScoreCustomScore1: 0,
  cueScoreCustomScore2: 0,
  cueScoreCustomTargetSets: 5
};

export const CUSTOM_VIEW_PRESETS: string[] = [
  "Vue d'ensemble Salle",
  'Commentateurs / Interview',
  'Podium / Remise des prix',
  'Tableau des Scores / Bracket',
  'Ambiance Club'
];

export const DEFAULT_CAMERAS: DirectorCameraSlot[] = [
  {
    id: 'cam_1',
    name: 'Caméra 1',
    enabled: true,
    sourceType: 'smartphone_webrtc',
    assignmentType: 'table',
    tableId: 't1',
    customViewTitle: "Vue d'ensemble Salle",
    customViewShowAllScores: true,
    rotation: 0,
    zoom: 1,
    fillMode: 'cover',
    forceMuted: false
  },
  {
    id: 'cam_2',
    name: 'Caméra 2',
    enabled: true,
    sourceType: 'smartphone_webrtc',
    assignmentType: 'table',
    tableId: 't2',
    customViewTitle: "Vue d'ensemble Salle",
    customViewShowAllScores: true,
    rotation: 0,
    zoom: 1,
    fillMode: 'cover',
    forceMuted: false
  },
  {
    id: 'cam_3',
    name: 'Caméra 3',
    enabled: true,
    sourceType: 'smartphone_webrtc',
    assignmentType: 'custom_view',
    customViewTitle: "Vue d'ensemble Salle",
    customViewShowAllScores: true,
    rotation: 0,
    zoom: 1,
    fillMode: 'cover',
    forceMuted: false
  },
  {
    id: 'cam_4',
    name: 'Caméra 4',
    enabled: false,
    sourceType: 'smartphone_webrtc',
    assignmentType: 'live_match',
    customViewTitle: 'Commentateurs / Interview',
    customViewShowAllScores: false,
    rotation: 0,
    zoom: 1,
    fillMode: 'cover',
    forceMuted: false
  }
];

export const DEFAULT_DIRECTOR_STATE: MultiCamDirectorState = {
  situation: 'club_tables',
  regionalMatch: DEFAULT_REGIONAL_MATCH,
  cameras: DEFAULT_CAMERAS,
  broadcastMode: 'mosaic',
  focusedCameraId: null,
  activeAudioCameraId: 'cam_1',
  mosaicLayout: 'auto',
  mosaicHeader: DEFAULT_MOSAIC_HEADER,
  obsFeaturedTableId: 'auto',
  isIntermission: false,
  intermissionTitle: 'PAUSE — REPRISE DANS QUELQUES INSTANTS',
  intermissionSubtitle: '',
  shotClock: DEFAULT_SHOT_CLOCK,
  isLiveStreaming: false,
  liveStartedAt: null,
  updatedAt: 0
};

export const DEFAULT_DESTINATIONS_CONFIG: StreamDestinationsConfig = {
  broadcastEngine: 'relay',
  obsWsUrl: 'ws://127.0.0.1:4455',
  obsWsPassword: '',
  facebookEnabled: true,
  facebookRtmpUrl: 'rtmps://live-api-s.facebook.com:443/rtmp/',
  facebookStreamKey: '',
  facebookLiveUrl: '',
  youtubeEnabled: true,
  youtubeRtmpUrl: 'rtmp://a.rtmp.youtube.com/live2/',
  youtubeStreamKey: '',
  youtubeLiveUrl: '',
  customEnabled: false,
  customRtmpUrl: '',
  customStreamKey: '',
  customLiveUrl: '',
  relayWsUrl: '',
  qualityPreset: '720p'
};

const getDirectorStorageKey = (clubId: string) =>
  `mb_director_state_${clubId || 'default'}`;

const getDestinationsStorageKey = (clubId: string) =>
  `mb_director_destinations_${clubId || 'default'}`;

let directorBc: BroadcastChannel | null = null;
try {
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    directorBc = new BroadcastChannel('mb_director_state_sync');
  }
} catch {}

type DirectorStateListener = (state: MultiCamDirectorState) => void;

interface DirectorChannelEntry {
  channel: ReturnType<typeof supabase.channel>;
  listeners: Set<DirectorStateListener>;
  subscribed: boolean;
  reconnectTimer: number | null;
}

const directorChannelRegistry = new Map<string, DirectorChannelEntry>();

export const DIRECTOR_STATE_ROW_PREFIX = '__mcb_director_state_';

export const getDirectorStateCloudRowId = (clubId: string) =>
  `${DIRECTOR_STATE_ROW_PREFIX}${clubId || 'bc41'}`;

export const isDirectorStateCloudRow = (row: any): boolean => {
  if (!row) return false;
  if (typeof row.id === 'string' && row.id.startsWith(DIRECTOR_STATE_ROW_PREFIX)) return true;
  if (row.settings && row.settings.__kind === 'director_state_v1') return true;
  return false;
};

const directorCloudPushTimers = new Map<string, number>();

const readLocalClubProfile = (clubId: string): { name?: string; logoUrl?: string } => {
  if (typeof window === 'undefined') return {};
  try {
    const name = localStorage.getItem(`mb_club_name_${clubId}`) || undefined;
    const logoUrl = localStorage.getItem(`mb_club_logo_${clubId}`) || undefined;
    return {
      ...(name ? { name } : {}),
      ...(logoUrl ? { logoUrl } : {})
    };
  } catch {
    return {};
  }
};

export const pushDirectorStateToCloud = async (
  clubId: string
): Promise<{ ok: boolean; error?: string }> => {
  const cleanClubId = clubId || 'bc41';
  const directorState = loadDirectorState(cleanClubId);
  const turnConfig = loadTurnConfig();
  const clubProfile = readLocalClubProfile(cleanClubId);
  const rowId = getDirectorStateCloudRowId(cleanClubId);
  const updatedAt = Math.max(directorState.updatedAt || 0, getTurnConfigUpdatedAt(), Date.now());

  const baseRow: Record<string, any> = {
    id: rowId,
    name: '__mcb_director_state',
    format: 'robin',
    status: 'finished',
    participants: [],
    matches: [],
    settings: {
      __kind: 'director_state_v1',
      clubId: cleanClubId,
      directorState,
      turnConfig,
      clubProfile,
      updatedAt
    }
  };

  try {
    const withClub = await supabase.from('tournoi2_tournaments').upsert({ ...baseRow, club_id: cleanClubId });
    if (!withClub.error) return { ok: true };
    if (withClub.error.message?.toLowerCase().includes('club_id')) {
      const withoutClub = await supabase.from('tournoi2_tournaments').upsert(baseRow);
      if (!withoutClub.error) return { ok: true };
      return { ok: false, error: withoutClub.error.message };
    }
    return { ok: false, error: withClub.error.message };
  } catch (err: any) {
    return { ok: false, error: String(err?.message || 'Erreur réseau Cloud') };
  }
};

const scheduleDirectorCloudPush = (clubId: string) => {
  if (typeof window === 'undefined') return;
  const cleanClubId = clubId || 'bc41';
  const prevTimer = directorCloudPushTimers.get(cleanClubId);
  if (prevTimer !== undefined) {
    window.clearTimeout(prevTimer);
  }
  const timer = window.setTimeout(() => {
    directorCloudPushTimers.delete(cleanClubId);
    pushDirectorStateToCloud(cleanClubId).catch(() => {});
  }, 400);
  directorCloudPushTimers.set(cleanClubId, timer);
};

export const applyCloudDirectorStateRow = (clubId: string, row: any): boolean => {
  if (!row || !isDirectorStateCloudRow(row)) return false;
  const cleanClubId = clubId || 'bc41';
  const expectedId = getDirectorStateCloudRowId(cleanClubId);
  if (row.id && row.id !== expectedId) return false;

  const settings = row.settings || {};
  const cloudUpdatedAt = Number(settings.updatedAt) || 0;
  let appliedAnything = false;

  // 1. Hydrater MultiCamDirectorState si plus récent que l'état local
  if (settings.directorState && typeof settings.directorState === 'object') {
    const localState = loadDirectorState(cleanClubId);
    const incomingState = normalizeDirectorState(settings.directorState);
    const incomingTs = Math.max(Number(incomingState.updatedAt) || 0, cloudUpdatedAt);
    const localTs = Number(localState.updatedAt) || 0;

    if (localTs === 0 || incomingTs > localTs) {
      const stamped: MultiCamDirectorState = {
        ...incomingState,
        updatedAt: incomingTs || Date.now()
      };
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(getDirectorStorageKey(cleanClubId), JSON.stringify(stamped));
        } catch {}
        try {
          window.dispatchEvent(
            new CustomEvent('mb-director-state-updated', {
              detail: { clubId: cleanClubId, state: stamped }
            })
          );
        } catch {}
        try {
          directorBc?.postMessage({ clubId: cleanClubId, state: stamped });
        } catch {}
      }
      const regEntry = directorChannelRegistry.get(cleanClubId) || directorChannelRegistry.get('default');
      if (regEntry) {
        regEntry.listeners.forEach(cb => {
          try { cb(stamped); } catch {}
        });
      }
      appliedAnything = true;
    }
  }

  // 2. Hydrater la config TURN (si présente et absente localement ou plus récente)
  if (settings.turnConfig !== undefined && typeof window !== 'undefined') {
    const localTurn = loadTurnConfig();
    const localTurnTs = getTurnConfigUpdatedAt();
    const cloudTurn = settings.turnConfig as TurnServerConfig | null;
    if (cloudTurn && typeof cloudTurn.urls === 'string' && cloudTurn.urls.trim()) {
      if (!localTurn || cloudUpdatedAt > localTurnTs) {
        try {
          localStorage.setItem(
            TURN_CONFIG_STORAGE_KEY,
            JSON.stringify({
              urls: cloudTurn.urls.trim(),
              username: typeof cloudTurn.username === 'string' ? cloudTurn.username.trim() : '',
              credential: typeof cloudTurn.credential === 'string' ? cloudTurn.credential : ''
            })
          );
          if (cloudUpdatedAt > 0) {
            localStorage.setItem(TURN_CONFIG_UPDATED_AT_KEY, String(cloudUpdatedAt));
          }
          appliedAnything = true;
        } catch {}
      }
    }
  }

  // 3. Hydrater le profil club (nom / logo) dans localStorage pour les instances OBS CEF vierges
  if (settings.clubProfile && typeof settings.clubProfile === 'object' && typeof window !== 'undefined') {
    const profileName = typeof settings.clubProfile.name === 'string' ? settings.clubProfile.name.trim() : '';
    const profileLogo = typeof settings.clubProfile.logoUrl === 'string' ? settings.clubProfile.logoUrl.trim() : '';
    try {
      if (profileName) {
        localStorage.setItem(`mb_club_name_${cleanClubId}`, profileName);
        appliedAnything = true;
      }
      if (profileLogo) {
        localStorage.setItem(`mb_club_logo_${cleanClubId}`, profileLogo);
        appliedAnything = true;
      }
    } catch {}
  }

  return appliedAnything;
};

export const hydrateDirectorStateFromCloud = async (
  clubId: string
): Promise<MultiCamDirectorState | null> => {
  const cleanClubId = clubId || 'bc41';
  const rowId = getDirectorStateCloudRowId(cleanClubId);
  try {
    const { data, error } = await supabase
      .from('tournoi2_tournaments')
      .select('id, settings')
      .eq('id', rowId)
      .maybeSingle();

    if (error) {
      console.warn('[Supabase] hydrateDirectorStateFromCloud error:', error);
      return null;
    }
    if (!data) {
      return null;
    }
    applyCloudDirectorStateRow(cleanClubId, data);
    return loadDirectorState(cleanClubId);
  } catch (err) {
    console.warn('[Supabase] hydrateDirectorStateFromCloud exception:', err);
    return null;
  }
};

export const normalizeDirectorState = (parsed: any): MultiCamDirectorState => ({
  ...DEFAULT_DIRECTOR_STATE,
  ...(parsed || {}),
  situation:
    parsed?.situation === 'cuescore_live'
      ? 'cuescore_live'
      : parsed?.situation === 'regional_match'
        ? 'regional_match'
        : 'club_tables',
  regionalMatch: {
    ...DEFAULT_REGIONAL_MATCH,
    ...(parsed?.regionalMatch || {})
  },
  shotClock: {
    ...DEFAULT_SHOT_CLOCK,
    ...(parsed?.shotClock || {})
  },
  mosaicHeader: {
    ...DEFAULT_MOSAIC_HEADER,
    ...(parsed?.mosaicHeader || {})
  },
  obsFeaturedTableId: typeof parsed?.obsFeaturedTableId === 'string' && parsed.obsFeaturedTableId.trim()
    ? parsed.obsFeaturedTableId.trim()
    : 'auto',
  cameras: Array.isArray(parsed?.cameras) && parsed.cameras.length > 0
    ? parsed.cameras.map((c: DirectorCameraSlot) =>
        c && (c.sourceType === 'external' || c.sourceType === 'vdo' || c.sourceType === 'screen_capture')
          ? { ...c, sourceType: 'smartphone_webrtc' as DirectorCameraSourceType }
          : c
      )
    : DEFAULT_CAMERAS
});

export const loadDirectorState = (clubId: string): MultiCamDirectorState => {
  if (typeof window === 'undefined') return DEFAULT_DIRECTOR_STATE;
  try {
    const raw = localStorage.getItem(getDirectorStorageKey(clubId));
    if (!raw) return DEFAULT_DIRECTOR_STATE;
    return normalizeDirectorState(JSON.parse(raw));
  } catch {
    return DEFAULT_DIRECTOR_STATE;
  }
};

export const saveDirectorState = (
  clubId: string,
  state: MultiCamDirectorState,
  broadcast: boolean = true
): MultiCamDirectorState => {
  const stamped: MultiCamDirectorState = {
    ...state,
    updatedAt: Date.now()
  };

  if (typeof window !== 'undefined') {
    const key = getDirectorStorageKey(clubId);
    try {
      localStorage.setItem(key, JSON.stringify(stamped));
    } catch {}

    if (broadcast) {
      try {
        directorBc?.postMessage({ clubId, state: stamped });
      } catch {}

      try {
        window.dispatchEvent(
          new CustomEvent('mb-director-state-updated', {
            detail: { clubId, state: stamped }
          })
        );
      } catch {}

      try {
        const clubKey = clubId || 'default';
        const regEntry = directorChannelRegistry.get(clubKey);
        if (regEntry) {
          regEntry.channel.send({
            type: 'broadcast',
            event: 'director_state',
            payload: { clubId, state: stamped }
          });
        } else {
          // Aucun abonné local enregistré : envoi sur un canal éphémère pour notifier OBS immédiatement
          const tempChannel = supabase.channel(`public:director_state_${clubKey}`);
          tempChannel.subscribe((status) => {
            if (status === 'SUBSCRIBED') {
              try {
                tempChannel.send({
                  type: 'broadcast',
                  event: 'director_state',
                  payload: { clubId, state: stamped }
                });
              } catch {}
              window.setTimeout(() => {
                try { supabase.removeChannel(tempChannel); } catch {}
              }, 1000);
            }
          });
        }
      } catch {}

      // Persistance Cloud débouclée (400 ms) pour PC pro → OBS CEF au démarrage à froid
      scheduleDirectorCloudPush(clubId);
    }
  }
  return stamped;
};

/**
 * Resolves (or creates/assigns) a unified native WebRTC camera slot for a club table,
 * so scanning a table's QR code immediately feeds both the Match view and the Multi-Cam Director.
 */
export const resolveTableWebRtcCameraId = (
  clubId: string,
  tableId: string,
  tableNumber?: number
): string => {
  const state = loadDirectorState(clubId);
  const existingByTable = state.cameras.find(
    c => !isVirtualScreenSource(c.sourceType) && c.assignmentType === 'table' && c.tableId === tableId
  );
  if (existingByTable) return existingByTable.id;
  if (tableNumber && tableNumber >= 1 && tableNumber <= 4) {
    const byIndex = state.cameras.find(c => c.id === `cam_${tableNumber}`);
    if (byIndex && !isVirtualScreenSource(byIndex.sourceType)) return byIndex.id;
  }
  return `cam_${tableId}`;
};

export const ensureTableWebRtcCameraSlot = (
  clubId: string,
  tableId: string,
  tableLabel: string,
  tableNumber?: number
): string => {
  const state = loadDirectorState(clubId);
  const camId = resolveTableWebRtcCameraId(clubId, tableId, tableNumber);
  const exists = state.cameras.some(c => c.id === camId);
  const nextCameras: DirectorCameraSlot[] = exists
    ? state.cameras.map(c =>
        c.id === camId
          ? {
              ...c,
              enabled: true,
              sourceType: 'smartphone_webrtc',
              assignmentType: 'table',
              tableId
            }
          : c
      )
    : [
        ...state.cameras,
        {
          id: camId,
          name: `Caméra ${tableLabel}`,
          enabled: true,
          sourceType: 'smartphone_webrtc',
          assignmentType: 'table',
          tableId,
          rotation: 0,
          zoom: 1,
          fillMode: 'cover',
          forceMuted: false
        }
      ];
  saveDirectorState(clubId, { ...state, cameras: nextCameras }, true);
  return camId;
};

export const subscribeToDirectorState = (
  clubId: string,
  onUpdate: (state: MultiCamDirectorState) => void
): (() => void) => {
  if (typeof window === 'undefined') return () => {};
  const storageKey = getDirectorStorageKey(clubId);
  const clubKey = clubId || 'default';

  const handleStorage = (e: StorageEvent) => {
    if (e.key === storageKey && e.newValue) {
      try {
        onUpdate(normalizeDirectorState(JSON.parse(e.newValue)));
      } catch {}
    }
  };

  const handleCustomEvent = (e: Event) => {
    const detail = (e as CustomEvent)?.detail;
    if (detail && detail.clubId === clubId && detail.state) {
      onUpdate(normalizeDirectorState(detail.state));
    }
  };

  const handleBcMessage = (e: MessageEvent) => {
    const data = e.data;
    if (data && data.clubId === clubId && data.state) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(data.state));
      } catch {}
      onUpdate(normalizeDirectorState(data.state));
    }
  };

  window.addEventListener('storage', handleStorage);
  window.addEventListener('mb-director-state-updated', handleCustomEvent);
  directorBc?.addEventListener('message', handleBcMessage);

  const attachDirectorChannel = (targetEntry: DirectorChannelEntry) => {
    const subKey = `director_state_${clubKey}`;
    const channel = supabase.channel(`public:${subKey}`);
    targetEntry.channel = channel;
    targetEntry.subscribed = false;

    channel
      .on('broadcast', { event: 'director_state' }, (payload) => {
        const data = payload?.payload;
        if (data && data.clubId === clubId && data.state) {
          const currentLocal = loadDirectorState(clubId);
          const incomingTs = Number(data.state.updatedAt) || 0;
          const localTs = Number(currentLocal.updatedAt) || 0;
          // Arbitrage par updatedAt : empêcher un vieil onglet d'écraser une config plus récente
          if (localTs > 0 && incomingTs <= localTs) {
            return;
          }
          try {
            localStorage.setItem(storageKey, JSON.stringify(data.state));
          } catch {}
          const normalized = normalizeDirectorState(data.state);
          targetEntry.listeners.forEach(cb => {
            try { cb(normalized); } catch {}
          });
        }
      })
      .on('broadcast', { event: 'request_director_state' }, (payload) => {
        const req = payload?.payload;
        if (req && req.clubId === clubId) {
          const current = loadDirectorState(clubId);
          if (current.updatedAt > 0) {
            try {
              targetEntry.channel.send({
                type: 'broadcast',
                event: 'director_state',
                payload: { clubId, state: current }
              });
            } catch {}
          }
        }
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          targetEntry.subscribed = true;
          if (targetEntry.reconnectTimer !== null) {
            window.clearTimeout(targetEntry.reconnectTimer);
            targetEntry.reconnectTimer = null;
          }
          try {
            targetEntry.channel.send({
              type: 'broadcast',
              event: 'request_director_state',
              payload: { clubId }
            });
          } catch {}
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          targetEntry.subscribed = false;
          const reg = directorChannelRegistry.get(clubKey);
          if (!reg || reg !== targetEntry || reg.listeners.size === 0 || reg.channel !== channel) {
            return;
          }
          if (targetEntry.reconnectTimer === null) {
            targetEntry.reconnectTimer = window.setTimeout(() => {
              targetEntry.reconnectTimer = null;
              const stillReg = directorChannelRegistry.get(clubKey);
              if (!stillReg || stillReg !== targetEntry || stillReg.listeners.size === 0) return;
              try {
                supabase.removeChannel(targetEntry.channel);
              } catch {}
              attachDirectorChannel(targetEntry);
              hydrateDirectorStateFromCloud(clubId).catch(() => {});
            }, 5000);
          }
        }
      });
  };

  let entry = directorChannelRegistry.get(clubKey);
  if (!entry) {
    const listeners = new Set<DirectorStateListener>();
    entry = { channel: null as any, listeners, subscribed: false, reconnectTimer: null };
    directorChannelRegistry.set(clubKey, entry);
    attachDirectorChannel(entry);
  } else if (entry.subscribed) {
    try {
      entry.channel.send({
        type: 'broadcast',
        event: 'request_director_state',
        payload: { clubId }
      });
    } catch {}
  }

  entry.listeners.add(onUpdate);

  return () => {
    window.removeEventListener('storage', handleStorage);
    window.removeEventListener('mb-director-state-updated', handleCustomEvent);
    directorBc?.removeEventListener('message', handleBcMessage);

    const reg = directorChannelRegistry.get(clubKey);
    if (reg) {
      reg.listeners.delete(onUpdate);
      if (reg.listeners.size === 0) {
        if (reg.reconnectTimer !== null) {
          window.clearTimeout(reg.reconnectTimer);
          reg.reconnectTimer = null;
        }
        directorChannelRegistry.delete(clubKey);
        try {
          supabase.removeChannel(reg.channel);
        } catch {}
      }
    }
  };
};

export const loadStreamDestinations = (clubId: string): StreamDestinationsConfig => {
  if (typeof window === 'undefined') return DEFAULT_DESTINATIONS_CONFIG;
  try {
    const raw = localStorage.getItem(getDestinationsStorageKey(clubId));
    if (!raw) return DEFAULT_DESTINATIONS_CONFIG;
    return {
      ...DEFAULT_DESTINATIONS_CONFIG,
      ...JSON.parse(raw)
    };
  } catch {
    return DEFAULT_DESTINATIONS_CONFIG;
  }
};

export const saveStreamDestinations = (clubId: string, config: StreamDestinationsConfig) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getDestinationsStorageKey(clubId), JSON.stringify(config));
  } catch {}
};

export interface TurnServerConfig {
  urls: string;
  username?: string;
  credential?: string;
}

const TURN_CONFIG_STORAGE_KEY = 'mcb_turn_config';
const TURN_CONFIG_UPDATED_AT_KEY = 'mcb_turn_config_updated_at';
const CUSTOM_RELAY_URL_STORAGE_KEY = 'mcb_custom_relay_url';

const getTurnConfigUpdatedAt = (): number => {
  if (typeof window === 'undefined') return 0;
  try {
    return Number(localStorage.getItem(TURN_CONFIG_UPDATED_AT_KEY) || '0') || 0;
  } catch {
    return 0;
  }
};

export const loadTurnConfig = (): TurnServerConfig | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(TURN_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const urls = typeof parsed?.urls === 'string' ? parsed.urls.trim() : '';
    if (!urls) return null;
    return {
      urls,
      username: typeof parsed?.username === 'string' ? parsed.username.trim() : '',
      credential: typeof parsed?.credential === 'string' ? parsed.credential : ''
    };
  } catch {
    return null;
  }
};

export const saveTurnConfig = (config: TurnServerConfig | null, clubId?: string): void => {
  if (typeof window === 'undefined') return;
  try {
    const urls = config?.urls?.trim() || '';
    if (!urls) {
      localStorage.removeItem(TURN_CONFIG_STORAGE_KEY);
    } else {
      localStorage.setItem(
        TURN_CONFIG_STORAGE_KEY,
        JSON.stringify({
          urls,
          username: config?.username?.trim() || '',
          credential: config?.credential || ''
        })
      );
    }
    localStorage.setItem(TURN_CONFIG_UPDATED_AT_KEY, String(Date.now()));
    const targetClubId = clubId || localStorage.getItem('mb_current_club_id') || 'bc41';
    scheduleDirectorCloudPush(targetClubId);
  } catch {}
};

export const getCustomRelayUrl = (): string => {
  if (typeof window === 'undefined') return '';
  try {
    return (localStorage.getItem(CUSTOM_RELAY_URL_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
};

export const setCustomRelayUrl = (url: string): void => {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = (url || '').trim();
    if (!trimmed) {
      localStorage.removeItem(CUSTOM_RELAY_URL_STORAGE_KEY);
    } else {
      localStorage.setItem(CUSTOM_RELAY_URL_STORAGE_KEY, trimmed);
    }
  } catch {}
};

export const RTC_ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' }
  ]
};

export const getRtcIceConfig = (): RTCConfiguration => {
  const iceServers: RTCIceServer[] = [
    ...(RTC_ICE_CONFIG.iceServers || [])
  ];
  const turn = loadTurnConfig();
  if (turn && turn.urls) {
    const urlList = turn.urls
      .split(/[\s,;]+/)
      .map(u => u.trim())
      .filter(Boolean);
    if (urlList.length > 0) {
      const turnServer: RTCIceServer = {
        urls: urlList.length === 1 ? urlList[0] : urlList,
        ...(turn.username ? { username: turn.username } : {}),
        ...(turn.credential ? { credential: turn.credential } : {})
      };
      iceServers.push(turnServer);
    }
  }
  return { iceServers };
};

export interface CameraSignalingHandle {
  channel: ReturnType<typeof supabase.channel>;
  requestOffer: (viewerId?: string) => void;
  sendSenderOnline: () => void;
  sendOffer: (sdp: RTCSessionDescriptionInit, sessionId: string, viewerId?: string) => void;
  sendAnswer: (sdp: RTCSessionDescriptionInit, sessionId: string, viewerId?: string) => void;
  sendIceCandidate: (candidate: RTCIceCandidateInit, role: 'sender' | 'receiver', sessionId: string, viewerId?: string) => void;
  destroy: () => void;
}

export interface CameraSignalingCallbacks {
  onRequestOffer?: (viewerId: string) => void;
  onSenderOnline?: () => void;
  onOffer?: (sdp: RTCSessionDescriptionInit, sessionId: string, viewerId: string) => void;
  onAnswer?: (sdp: RTCSessionDescriptionInit, sessionId: string, viewerId: string) => void;
  onIceCandidate?: (candidate: RTCIceCandidateInit, role: 'sender' | 'receiver', sessionId: string, viewerId: string) => void;
  onSubscribed?: () => void;
}

/**
 * Crée un canal de signalisation WebRTC dédié à une caméra via Supabase Realtime.
 * Permet au smartphone (sender) de transmettre sa vidéo + micro à un ou plusieurs écrans PC/TV sans app tierce.
 */
export const createCameraSignalingChannel = (
  clubId: string,
  cameraId: string,
  callbacks: CameraSignalingCallbacks
): CameraSignalingHandle => {
  const topic = `mcb_cam_sig_${clubId || 'bc41'}_${cameraId}`;
  const channel = supabase.channel(`public:${topic}`, {
    config: { broadcast: { self: false } }
  });

  channel
    .on('broadcast', { event: 'request_offer' }, (msg) => {
      callbacks.onRequestOffer?.(msg?.payload?.viewerId || 'default');
    })
    .on('broadcast', { event: 'sender_online' }, () => {
      callbacks.onSenderOnline?.();
    })
    .on('broadcast', { event: 'offer' }, (msg) => {
      const p = msg?.payload;
      if (p?.sdp && p?.sessionId) {
        callbacks.onOffer?.(p.sdp, p.sessionId, p.viewerId || 'default');
      }
    })
    .on('broadcast', { event: 'answer' }, (msg) => {
      const p = msg?.payload;
      if (p?.sdp && p?.sessionId) {
        callbacks.onAnswer?.(p.sdp, p.sessionId, p.viewerId || 'default');
      }
    })
    .on('broadcast', { event: 'ice_candidate' }, (msg) => {
      const p = msg?.payload;
      if (p?.candidate && p?.role && p?.sessionId) {
        callbacks.onIceCandidate?.(p.candidate, p.role, p.sessionId, p.viewerId || 'default');
      }
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        callbacks.onSubscribed?.();
      }
    });

  return {
    channel,
    requestOffer: (viewerId = 'default') => {
      try {
        channel.send({ type: 'broadcast', event: 'request_offer', payload: { ts: Date.now(), viewerId } });
      } catch {}
    },
    sendSenderOnline: () => {
      try {
        channel.send({ type: 'broadcast', event: 'sender_online', payload: { ts: Date.now() } });
      } catch {}
    },
    sendOffer: (sdp, sessionId, viewerId = 'default') => {
      try {
        channel.send({ type: 'broadcast', event: 'offer', payload: { sdp, sessionId, viewerId } });
      } catch {}
    },
    sendAnswer: (sdp, sessionId, viewerId = 'default') => {
      try {
        channel.send({ type: 'broadcast', event: 'answer', payload: { sdp, sessionId, viewerId } });
      } catch {}
    },
    sendIceCandidate: (candidate, role, sessionId, viewerId = 'default') => {
      try {
        channel.send({ type: 'broadcast', event: 'ice_candidate', payload: { candidate, role, sessionId, viewerId } });
      } catch {}
    },
    destroy: () => {
      try {
        supabase.removeChannel(channel);
      } catch {}
    }
  };
};
