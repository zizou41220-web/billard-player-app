import { supabase } from './supabase';
import { useStore, sanitizeClubId, setClubColumnAvailable } from './store';
import { Match, MatchMetadata, Player, Table, Tournament } from './types';
import { computeAllPlayersStats, createDefaultPlayerStats } from './utils/playerStats';
import { generateFigurineSvg, isCustomPlayerPhoto } from './utils/avatar';
import { applyCloudOverlayProjectsRow, isOverlayProjectsCloudRow } from './utils/liveOverlay';
import { applyCloudDirectorStateRow, isDirectorStateCloudRow, pushDirectorStateToCloud } from './utils/multiCamDirector';

let receivingDepth = 0;
const isReceivingSync = () => receivingDepth > 0;

let hasClubColumn = false;
let subscribedClubId: string | null = null;
let activeChannels: ReturnType<typeof supabase.channel>[] = [];
let realtimeReconnectTimer: number | null = null;
let lifecycleListenersAttached = false;
let lastVisibilitySyncAt = 0;
let obsSafetyResyncTimer: number | null = null;
let pendingInitSyncClubId: string | null = null;
let pendingInitSyncPromise: Promise<void> | null = null;

const isObsReadOnlyMode = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('overlay') || params.get('stream') || params.get('tv'));
  } catch {
    return false;
  }
};

const applyClubProfileToStoreIfPresent = (clubId: string, row: any) => {
  const profile = row?.settings?.clubProfile;
  if (!profile || typeof profile !== 'object') return;
  const state = useStore.getState();
  if (sanitizeClubId(state.currentClub.id) !== sanitizeClubId(clubId)) return;
  const nextName = typeof profile.name === 'string' && profile.name.trim() ? profile.name.trim() : state.currentClub.name;
  const nextLogo = typeof profile.logoUrl === 'string' && profile.logoUrl.trim() ? profile.logoUrl.trim() : state.currentClub.logoUrl;
  if (nextName !== state.currentClub.name || nextLogo !== state.currentClub.logoUrl) {
    useStore.setState({
      currentClub: {
        ...state.currentClub,
        name: nextName,
        logoUrl: nextLogo
      }
    });
  }
};

const attachSyncLifecycleListeners = () => {
  if (typeof window === 'undefined' || lifecycleListenersAttached) return;
  lifecycleListenersAttached = true;

  window.addEventListener('online', () => {
    initSync().catch(() => {});
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        const now = Date.now();
        if (now - lastVisibilitySyncAt >= 5000) {
          lastVisibilitySyncAt = now;
          initSync().catch(() => {});
        }
      }
    });
  }

  // Filet de sécurité léger (60s) en mode OBS Browser Source CEF pour tenir 3–6 h sans gel silencieux
  if (isObsReadOnlyMode() && obsSafetyResyncTimer === null) {
    obsSafetyResyncTimer = window.setInterval(() => {
      if (navigator.onLine !== false) {
        initSync().catch(() => {});
      }
    }, 60_000);
  }
};

const logSupabaseError = (context: string) => ({ error }: { error: unknown }) => {
  if (error) console.warn(`[Supabase] ${context}:`, error);
};

const deleteRowFromDB = (table: string, id: string, clubId: string) => {
  let q = supabase.from(table).delete().eq('id', id);
  if (hasClubColumn && clubId) {
    q = q.eq('club_id', clubId);
  }
  q.then(logSupabaseError(`DELETE ${table}/${id}`));
};

const normalizeStreamUrl = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  const qIdx = url.indexOf('?overlay=');
  if (qIdx !== -1 && typeof window !== 'undefined') {
    const cleanPath = window.location.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '');
    const base = (window.location.hostname === 'localhost' && __LAN_URL__)
      ? __LAN_URL__.replace(/\/+$/, '')
      : `${window.location.origin}${cleanPath}`;
    return `${base}/${url.slice(qIdx)}`;
  }
  return url.replace(/\.github\.io\/\?overlay=/, '.github.io/billard-player-app/?overlay=');
};

// Helpers to extract / rehydrate compact match metadata stored inside tournoi2_tournaments.settings.matchMeta
export const extractMatchMeta = (m?: Match): MatchMetadata | undefined => {
  if (!m) return undefined;
  const meta: MatchMetadata = {};
  if (m.stage !== undefined) meta.stage = m.stage;
  if (m.bracketRound !== undefined) meta.bracketRound = m.bracketRound;
  if (m.bracketPosition !== undefined) meta.bracketPosition = m.bracketPosition;
  if (m.nextMatchId !== undefined) meta.nextMatchId = m.nextMatchId;
  if (m.loserMatchId !== undefined) meta.loserMatchId = m.loserMatchId;
  if (m.bracketType !== undefined) meta.bracketType = m.bracketType;
  if (m.targetSets !== undefined) meta.targetSets = m.targetSets;
  if (m.durationMinutes !== undefined) meta.durationMinutes = m.durationMinutes;
  if (m.handicapP1 !== undefined) meta.handicapP1 = m.handicapP1;
  if (m.handicapP2 !== undefined) meta.handicapP2 = m.handicapP2;
  if (m.poolName !== undefined) meta.poolName = m.poolName;
  if (m.poolIndex !== undefined) meta.poolIndex = m.poolIndex;
  if (m.liveStreamUrl !== undefined) meta.liveStreamUrl = m.liveStreamUrl;
  if (m.isFriendly !== undefined) meta.isFriendly = m.isFriendly;
  if (m.forfeitPlayerId !== undefined) meta.forfeitPlayerId = m.forfeitPlayerId;
  return Object.keys(meta).length > 0 ? meta : undefined;
};

const isMatchMetaEqual = (a?: MatchMetadata, b?: MatchMetadata): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.stage === b.stage &&
    a.bracketRound === b.bracketRound &&
    a.bracketPosition === b.bracketPosition &&
    a.nextMatchId === b.nextMatchId &&
    a.loserMatchId === b.loserMatchId &&
    a.bracketType === b.bracketType &&
    a.targetSets === b.targetSets &&
    a.durationMinutes === b.durationMinutes &&
    a.handicapP1 === b.handicapP1 &&
    a.handicapP2 === b.handicapP2 &&
    a.poolName === b.poolName &&
    a.poolIndex === b.poolIndex &&
    a.liveStreamUrl === b.liveStreamUrl &&
    a.isFriendly === b.isFriendly &&
    a.forfeitPlayerId === b.forfeitPlayerId
  );
};

const buildTournamentMatchMeta = (
  t: Tournament,
  allMatches: Record<string, Match>
): Record<string, MatchMetadata> => {
  const result: Record<string, MatchMetadata> = {};
  const existingMeta = t.settings?.matchMeta;
  const knownIds = new Set<string>(t.matches || []);

  Object.values(allMatches).forEach(m => {
    if (m && m.tournamentId === t.id) {
      knownIds.add(m.id);
    }
  });

  if (existingMeta) {
    Object.entries(existingMeta).forEach(([mId, meta]) => {
      if (meta && (knownIds.size === 0 || knownIds.has(mId))) {
        result[mId] = meta;
      }
    });
  }

  knownIds.forEach(mId => {
    const m = allMatches[mId];
    if (!m) return;
    const extracted = extractMatchMeta(m);
    if (extracted) {
      result[mId] = extracted;
    }
  });

  return result;
};

const applyMatchMeta = (match: Match, meta?: MatchMetadata, rawRow?: any): Match => {
  if (!meta) return match;
  const hasRawStage = Boolean(rawRow?.stage);
  const hasRawRound = rawRow?.bracket_round !== undefined && rawRow?.bracket_round !== null;
  const hasRawPos = rawRow?.bracket_position !== undefined && rawRow?.bracket_position !== null;
  const hasRawNext = Boolean(rawRow?.next_match_id);
  const hasRawLoser = Boolean(rawRow?.loser_match_id);
  const hasRawBracketType = Boolean(rawRow?.bracket_type);
  const hasRawTargetSets = Boolean(rawRow?.target_sets);
  const hasRawDuration = rawRow?.duration_minutes !== undefined && rawRow?.duration_minutes !== null;
  const hasRawH1 = Boolean(rawRow?.handicap_p1);
  const hasRawH2 = Boolean(rawRow?.handicap_p2);
  const hasRawPoolName = Boolean(rawRow?.pool_name);
  const hasRawPoolIndex = rawRow?.pool_index !== undefined && rawRow?.pool_index !== null;
  const hasRawStream = Boolean(rawRow?.live_stream_url);
  const hasRawFriendly = rawRow?.is_friendly !== undefined && rawRow?.is_friendly !== null;
  const hasRawForfeit = Boolean(rawRow?.forfeit_player_id);

  return {
    ...match,
    stage: hasRawStage ? rawRow.stage : (meta.stage ?? match.stage),
    bracketRound: hasRawRound ? rawRow.bracket_round : (meta.bracketRound ?? match.bracketRound),
    bracketPosition: hasRawPos ? rawRow.bracket_position : (meta.bracketPosition ?? match.bracketPosition),
    nextMatchId: hasRawNext ? rawRow.next_match_id : (meta.nextMatchId ?? match.nextMatchId),
    loserMatchId: hasRawLoser ? rawRow.loser_match_id : (meta.loserMatchId ?? match.loserMatchId),
    bracketType: hasRawBracketType ? rawRow.bracket_type : (meta.bracketType ?? match.bracketType),
    targetSets: hasRawTargetSets ? rawRow.target_sets : (meta.targetSets ?? match.targetSets),
    durationMinutes: hasRawDuration ? rawRow.duration_minutes : (meta.durationMinutes ?? match.durationMinutes),
    handicapP1: hasRawH1 ? rawRow.handicap_p1 : (meta.handicapP1 ?? match.handicapP1),
    handicapP2: hasRawH2 ? rawRow.handicap_p2 : (meta.handicapP2 ?? match.handicapP2),
    poolName: hasRawPoolName ? rawRow.pool_name : (meta.poolName ?? match.poolName),
    poolIndex: hasRawPoolIndex ? rawRow.pool_index : (meta.poolIndex ?? match.poolIndex),
    liveStreamUrl: hasRawStream
      ? rawRow.live_stream_url
      : (normalizeStreamUrl(meta.liveStreamUrl) ?? match.liveStreamUrl),
    isFriendly: hasRawFriendly ? Boolean(rawRow.is_friendly) : (meta.isFriendly ?? match.isFriendly),
    forfeitPlayerId: hasRawForfeit ? rawRow.forfeit_player_id : (meta.forfeitPlayerId ?? match.forfeitPlayerId)
  };
};

const findMatchMetaInTournaments = (
  tournaments: Record<string, Tournament>,
  matchId: string,
  tournamentId?: string
): MatchMetadata | undefined => {
  if (tournamentId && tournaments[tournamentId]?.settings?.matchMeta?.[matchId]) {
    return tournaments[tournamentId].settings!.matchMeta![matchId];
  }
  for (const t of Object.values(tournaments)) {
    const meta = t?.settings?.matchMeta?.[matchId];
    if (meta) return meta;
  }
  return undefined;
};

// Lightweight structural check for player persisted fields to avoid write storms after stats recompute
const havePlayerPersistedFieldsChanged = (prev: Player | undefined, next: Player): boolean => {
  if (!prev) return true;
  if (prev === next) return false;
  if (
    prev.name !== next.name ||
    prev.level !== next.level ||
    prev.avatarUrl !== next.avatarUrl ||
    prev.clubId !== next.clubId ||
    prev.clubName !== next.clubName ||
    prev.clubLogoUrl !== next.clubLogoUrl
  ) {
    return true;
  }
  if (prev.stats === next.stats) return false;
  return JSON.stringify(prev.stats || {}) !== JSON.stringify(next.stats || {});
};

// Helpers to map camelCase <-> snake_case
export const mapPlayerToDB = (p: Player) => {
  const statsPayload = {
    ...(p.stats || {}),
    clubName: p.clubName !== undefined ? p.clubName : p.stats?.clubName,
    clubLogoUrl: p.clubLogoUrl !== undefined ? p.clubLogoUrl : p.stats?.clubLogoUrl
  };
  const safeAvatar = p.avatarUrl && !p.avatarUrl.includes('pravatar.cc') ? p.avatarUrl : generateFigurineSvg(p.id, p.name);
  const data: any = { id: p.id, name: p.name, level: p.level, avatar_url: safeAvatar, stats: statsPayload };
  if (hasClubColumn) data.club_id = p.clubId || useStore.getState().currentClub.id;
  return data;
};

export const mapDBToPlayer = (d: any): Player => {
  const rawAvatar = d.avatar_url;
  const avatarUrl = (rawAvatar && isCustomPlayerPhoto(rawAvatar) && !rawAvatar.includes('pravatar.cc'))
    ? rawAvatar
    : generateFigurineSvg(d.id, d.name);
  return {
    id: d.id,
    clubId: d.club_id || undefined,
    name: d.name,
    level: d.level,
    avatarUrl,
    clubName: d.stats?.clubName || d.club_name || undefined,
    clubLogoUrl: d.stats?.clubLogoUrl || d.club_logo_url || undefined,
    stats: d.stats || createDefaultPlayerStats()
  };
};

const getSavedTableStream = (clubId: string | undefined, tableId: string): string | undefined => {
  if (typeof window === 'undefined') return undefined;
  try {
    const cid = clubId || useStore.getState().currentClub.id;
    const saved = JSON.parse(localStorage.getItem(`mb_live_streams_${cid}`) || '{}');
    return normalizeStreamUrl(saved[tableId] || undefined);
  } catch {
    return undefined;
  }
};

export const mapTableToDB = (t: Table) => {
  const data: any = { id: t.id, number: t.number, name: t.name, status: t.status, current_match_id: t.currentMatchId || null, x: t.x || null, y: t.y || null };
  if (hasClubColumn) data.club_id = t.clubId || useStore.getState().currentClub.id;
  return data;
};

const mapDBToTable = (d: any): Table => ({
  id: d.id,
  clubId: d.club_id || undefined,
  number: d.number,
  name: d.name,
  status: d.status,
  currentMatchId: d.current_match_id || undefined,
  x: d.x || undefined,
  y: d.y || undefined,
  liveStreamUrl: d.live_stream_url || getSavedTableStream(d.club_id, d.id) || undefined
});

export const mapMatchToDB = (m: Match) => {
  const data: any = {
    id: m.id,
    table_id: m.status === 'finished' ? null : (m.tableId || null),
    player1_id: m.player1Id || '',
    player2_id: m.player2Id || '',
    score1: m.score1,
    score2: m.score2,
    status: m.status,
    start_time: m.startTime || Date.now(),
    end_time: m.status === 'finished' ? (m.endTime || Date.now()) : null,
    winner_id: m.status === 'finished' ? (m.winnerId || null) : null,
    tournament_id: m.tournamentId || null
  };
  if (hasClubColumn) data.club_id = m.clubId || useStore.getState().currentClub.id;
  return data;
};

const inferNextMatchIdFromId = (id?: string): string | undefined => {
  if (!id) return undefined;
  const ts = id.split('_').pop();
  if (!ts) return undefined;
  const roundMatch = id.match(/_(round128|round64|round32|round16|r128|r64|r32|r16|quarter|semi)_(\d+)_/);
  if (roundMatch) {
    const roundKey = roundMatch[1];
    const posNum = parseInt(roundMatch[2], 10);
    if (!isNaN(posNum) && posNum > 0) {
      if (roundKey === 'semi') {
        return `m_final_${ts}`;
      }
      const nextPrefixMap: Record<string, string> = {
        round128: 'round64',
        r128: 'round64',
        round64: 'round32',
        r64: 'round32',
        round32: 'round16',
        r32: 'round16',
        round16: 'quarter',
        r16: 'quarter',
        quarter: 'semi'
      };
      const nextPrefix = nextPrefixMap[roundKey];
      if (nextPrefix) {
        return `m_${nextPrefix}_${Math.ceil(posNum / 2)}_${ts}`;
      }
    }
  } else if (id.includes('_semi_')) {
    return `m_final_${ts}`;
  }
  return undefined;
};

export const mapDBToMatch = (d: any, meta?: MatchMetadata): Match => {
  let stage: Match['stage'] = d.stage;
  if (!stage && d.id) {
    if (d.id.includes('_third_place_')) stage = 'third_place';
    else if (d.id.includes('_final_')) stage = 'final';
    else if (d.id.includes('_semi_')) stage = 'semi';
    else if (d.id.includes('_quarter_')) stage = 'quarter';
    else if (d.id.includes('_round16_') || d.id.includes('_r16_')) stage = 'round_of_16';
    else if (d.id.includes('_round32_') || d.id.includes('_r32_')) stage = 'round_of_32';
    else if (d.id.includes('_round64_') || d.id.includes('_r64_')) stage = 'round_of_64';
    else if (d.id.includes('_round128_') || d.id.includes('_r128_')) stage = 'round_of_128';
    else stage = 'qualif';
  }

  let bracketRound = (d.bracket_round !== undefined && d.bracket_round !== null) ? d.bracket_round : undefined;
  let bracketPosition = (d.bracket_position !== undefined && d.bracket_position !== null) ? d.bracket_position : undefined;
  if (bracketRound === undefined && d.id) {
    if (d.id.includes('_round128_') || d.id.includes('_r128_')) bracketRound = 1;
    else if (d.id.includes('_round64_') || d.id.includes('_r64_')) bracketRound = 2;
    else if (d.id.includes('_round32_') || d.id.includes('_r32_')) bracketRound = 3;
    else if (d.id.includes('_round16_') || d.id.includes('_r16_')) bracketRound = 4;
    else if (d.id.includes('_quarter_')) bracketRound = 5;
    else if (d.id.includes('_semi_')) bracketRound = 6;
    else if (d.id.includes('_third_place_') || d.id.includes('_final_')) bracketRound = 7;
  }
  if (bracketPosition === undefined && d.id) {
    const m = d.id.match(/_(?:quarter|semi|round16|round32|round64|round128|r16|r32|r64|r128)_(\d+)/);
    if (m) {
      bracketPosition = parseInt(m[1], 10) - 1;
    } else if (d.id.includes('_third_place_')) {
      bracketPosition = 1;
    } else if (d.id.includes('_final_')) {
      bracketPosition = 0;
    }
  }

  const nextMatchId = d.next_match_id || inferNextMatchIdFromId(d.id);

  let parsedTargetSets = d.target_sets || undefined;
  let parsedDurationMinutes = d.duration_minutes !== undefined && d.duration_minutes !== null ? d.duration_minutes : undefined;
  let parsedIsFriendly: boolean | undefined = d.is_friendly !== undefined && d.is_friendly !== null ? Boolean(d.is_friendly) : undefined;
  if (typeof d.id === 'string' && d.id.startsWith('m_live_')) {
    const parts = d.id.split('_');
    if (!parsedTargetSets) {
      const maybeSets = parseInt(parts[2], 10);
      if (!isNaN(maybeSets) && maybeSets > 0 && maybeSets < 100) {
        parsedTargetSets = maybeSets;
      }
    }
    if (parsedDurationMinutes === undefined && parts.length >= 5) {
      const maybeDur = parseInt(parts[3], 10);
      if (!isNaN(maybeDur) && maybeDur >= 0 && maybeDur <= 600) {
        parsedDurationMinutes = maybeDur > 0 ? maybeDur : undefined;
      }
    }
  } else if (typeof d.id === 'string' && d.id.startsWith('m_friendly_')) {
    parsedIsFriendly = true;
    const parts = d.id.split('_');
    if (!parsedTargetSets) {
      const maybeSets = parseInt(parts[2], 10);
      if (!isNaN(maybeSets) && maybeSets > 0 && maybeSets < 100) {
        parsedTargetSets = maybeSets;
      }
    }
  }

  const baseMatch: Match = {
    id: d.id,
    clubId: d.club_id || undefined,
    tableId: d.status === 'finished' ? undefined : (d.table_id || undefined),
    player1Id: d.player1_id || '',
    player2Id: d.player2_id || '',
    targetSets: parsedTargetSets,
    durationMinutes: parsedDurationMinutes,
    score1: d.score1 || 0,
    score2: d.score2 || 0,
    handicapP1: d.handicap_p1 || undefined,
    handicapP2: d.handicap_p2 || undefined,
    status: d.status,
    startTime: d.start_time,
    endTime: d.end_time || undefined,
    winnerId: d.winner_id || undefined,
    tournamentId: d.tournament_id || undefined,
    stage,
    bracketRound,
    bracketPosition,
    nextMatchId,
    loserMatchId: d.loser_match_id || undefined,
    bracketType: d.bracket_type || undefined,
    poolName: d.pool_name || undefined,
    poolIndex: (d.pool_index !== undefined && d.pool_index !== null) ? d.pool_index : undefined,
    liveStreamUrl: d.live_stream_url || (d.table_id ? getSavedTableStream(d.club_id, d.table_id) : undefined) || undefined,
    isFriendly: parsedIsFriendly,
    forfeitPlayerId: d.forfeit_player_id || undefined
  };

  return applyMatchMeta(baseMatch, meta, d);
};

const mapTournamentToDB = (t: Tournament, allMatches?: Record<string, Match>) => {
  const matchMeta = allMatches ? buildTournamentMatchMeta(t, allMatches) : t.settings?.matchMeta;
  const settings: any = {
    ...(t.settings || {}),
    finalStageLaunched: Boolean(t.finalStageLaunched ?? t.settings?.finalStageLaunched)
  };
  if (matchMeta && Object.keys(matchMeta).length > 0) {
    settings.matchMeta = matchMeta;
  } else {
    delete settings.matchMeta;
  }

  const data: any = {
    id: t.id,
    name: t.name,
    format: t.format,
    status: t.status,
    participants: t.participants,
    settings,
    matches: t.matches
  };
  if (hasClubColumn) data.club_id = t.clubId || useStore.getState().currentClub.id;
  return data;
};

const mapDBToTournament = (d: any): Tournament => {
  const isFinalLaunched = Boolean(d.final_stage_launched ?? d.settings?.finalStageLaunched ?? false);
  return {
    id: d.id,
    clubId: d.club_id || undefined,
    name: d.name,
    format: d.format,
    status: d.status,
    participants: d.participants,
    settings: {
      ...(d.settings || {}),
      finalStageLaunched: isFinalLaunched
    },
    matches: d.matches || [],
    finalStageLaunched: isFinalLaunched
  };
};

const saveClubStateCache = (state: {
  currentClub: { id: string };
  players: Record<string, Player>;
  tables: Record<string, Table>;
  matches: Record<string, Match>;
  tournaments: Record<string, Tournament>;
}) => {
  if (typeof window === 'undefined' || isObsReadOnlyMode()) return;
  const clubId = sanitizeClubId(state.currentClub.id);
  try {
    localStorage.setItem(`mb_state_cache_${clubId}`, JSON.stringify({
      players: state.players,
      tables: state.tables,
      matches: state.matches,
      tournaments: state.tournaments
    }));
  } catch {
    try {
      const lightPlayers: Record<string, Player> = {};
      Object.values(state.players).forEach(p => {
        lightPlayers[p.id] = {
          ...p,
          avatarUrl: p.avatarUrl?.startsWith('data:') ? undefined : p.avatarUrl
        };
      });
      localStorage.setItem(`mb_state_cache_${clubId}`, JSON.stringify({
        players: lightPlayers,
        tables: state.tables,
        matches: state.matches,
        tournaments: state.tournaments
      }));
    } catch {}
  }
};

const setupRealtimeChannels = (clubId: string) => {
  const cleanClubId = sanitizeClubId(clubId);
  if (subscribedClubId === cleanClubId && activeChannels.length > 0) return;

  if (realtimeReconnectTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(realtimeReconnectTimer);
    realtimeReconnectTimer = null;
  }

  for (const ch of activeChannels) {
    supabase.removeChannel(ch);
  }
  activeChannels = [];
  subscribedClubId = cleanClubId;

  const scheduleRealtimeReconnect = (failedChannel: ReturnType<typeof supabase.channel>) => {
    if (typeof window === 'undefined') return;
    if (subscribedClubId !== cleanClubId || !activeChannels.includes(failedChannel)) return;
    if (realtimeReconnectTimer !== null) return;
    realtimeReconnectTimer = window.setTimeout(() => {
      realtimeReconnectTimer = null;
      if (subscribedClubId !== cleanClubId) return;
      for (const ch of activeChannels) {
        try { supabase.removeChannel(ch); } catch {}
      }
      activeChannels = [];
      subscribedClubId = null;
      initSync().catch(() => {});
    }, 5000);
  };

  const tablesToSync = ['tournoi2_players', 'tournoi2_tables', 'tournoi2_matches', 'tournoi2_tournaments'];

  tablesToSync.forEach(table => {
    const storeKey = table.replace('tournoi2_', '') as 'players' | 'tables' | 'matches' | 'tournaments';

    const handlePayload = (payload: any) => {
      receivingDepth++;
      try {
        useStore.setState(state => {
          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old || {};
            if (!oldRow.id) return state;
            if (hasClubColumn && oldRow.club_id && oldRow.club_id !== state.currentClub.id) {
              return state;
            }
            if (!(oldRow.id in state[storeKey])) return state;
            const newState = { ...state[storeKey] } as any;
            delete newState[oldRow.id];
            return { [storeKey]: newState };
          }

          const data = payload.new;
          if (!data || !data.id) return state;
          if (hasClubColumn && data.club_id && data.club_id !== state.currentClub.id) {
            return state;
          }

          let mappedData: any;
          if (storeKey === 'players') mappedData = mapDBToPlayer(data);
          if (storeKey === 'tables') {
            const existingT = state.tables[data.id];
            const parsedT = mapDBToTable(data);
            mappedData = {
              ...existingT,
              ...parsedT,
              liveStreamUrl: parsedT.liveStreamUrl ?? existingT?.liveStreamUrl
            };
          }
          if (storeKey === 'matches') {
            const existingM = state.matches[data.id];
            const meta = findMatchMetaInTournaments(state.tournaments, data.id, data.tournament_id || existingM?.tournamentId);
            const parsedM = mapDBToMatch(data, meta);
            mappedData = {
              ...existingM,
              ...parsedM,
              targetSets: parsedM.targetSets ?? existingM?.targetSets,
              durationMinutes: parsedM.durationMinutes ?? existingM?.durationMinutes,
              handicapP1: parsedM.handicapP1 ?? existingM?.handicapP1,
              handicapP2: parsedM.handicapP2 ?? existingM?.handicapP2,
              stage: (data.stage || meta?.stage) ? parsedM.stage : (existingM?.stage || parsedM.stage),
              bracketRound: parsedM.bracketRound ?? existingM?.bracketRound,
              bracketPosition: parsedM.bracketPosition ?? existingM?.bracketPosition,
              nextMatchId: parsedM.nextMatchId || existingM?.nextMatchId,
              loserMatchId: parsedM.loserMatchId || existingM?.loserMatchId,
              bracketType: parsedM.bracketType || existingM?.bracketType,
              poolName: parsedM.poolName || existingM?.poolName,
              poolIndex: parsedM.poolIndex ?? existingM?.poolIndex,
              liveStreamUrl: parsedM.liveStreamUrl ?? existingM?.liveStreamUrl,
              isFriendly: parsedM.isFriendly ?? existingM?.isFriendly,
              forfeitPlayerId: parsedM.forfeitPlayerId ?? existingM?.forfeitPlayerId
            };

            // If match is finished, immediately clear tableId, free table, and recompute player stats!
            if (mappedData.status === 'finished') {
              mappedData.tableId = undefined;
              const newTables = { ...state.tables };
              let tableFreed = false;
              Object.keys(newTables).forEach(tId => {
                if (newTables[tId].currentMatchId === data.id) {
                  newTables[tId] = { ...newTables[tId], status: 'free', currentMatchId: undefined };
                  tableFreed = true;
                }
              });

              const updatedMatches = {
                ...state.matches,
                [mappedData.id]: mappedData
              };
              const updatedPlayers = computeAllPlayersStats(state.players, updatedMatches, state.tournaments);

              return {
                matches: updatedMatches,
                players: updatedPlayers,
                ...(tableFreed ? { tables: newTables } : {})
              };
            }
          }
          if (storeKey === 'tournaments') {
            if (isOverlayProjectsCloudRow(data)) {
              applyCloudOverlayProjectsRow(state.currentClub.id, data);
              return state;
            }
            if (isDirectorStateCloudRow(data)) {
              applyCloudDirectorStateRow(state.currentClub.id, data);
              const profile = data?.settings?.clubProfile;
              if (profile && typeof profile === 'object') {
                const nextName = typeof profile.name === 'string' && profile.name.trim() ? profile.name.trim() : state.currentClub.name;
                const nextLogo = typeof profile.logoUrl === 'string' && profile.logoUrl.trim() ? profile.logoUrl.trim() : state.currentClub.logoUrl;
                if (nextName !== state.currentClub.name || nextLogo !== state.currentClub.logoUrl) {
                  return {
                    currentClub: {
                      ...state.currentClub,
                      name: nextName,
                      logoUrl: nextLogo
                    }
                  };
                }
              }
              return state;
            }
            const existingT = state.tournaments[data.id];
            const parsedT = mapDBToTournament(data);
            mappedData = {
              ...existingT,
              ...parsedT,
              finalStageLaunched: parsedT.finalStageLaunched || existingT?.finalStageLaunched
            };

            // Rehydrate match metadata onto already-loaded matches if settings.matchMeta arrived
            const incomingMeta = parsedT.settings?.matchMeta;
            let rehydratedMatches: Record<string, Match> | undefined;
            if (incomingMeta) {
              Object.entries(incomingMeta).forEach(([mId, meta]) => {
                const curM = state.matches[mId];
                if (!curM || !meta) return;
                const merged = applyMatchMeta(curM, meta);
                if (!isMatchMetaEqual(extractMatchMeta(curM), extractMatchMeta(merged))) {
                  if (!rehydratedMatches) rehydratedMatches = { ...state.matches };
                  rehydratedMatches[mId] = merged;
                }
              });
            }

            const tourStreams = parsedT.settings?.tableLiveStreams;
            let updatedTables: Record<string, Table> | undefined;
            if (tourStreams && parsedT.status === 'ongoing') {
              updatedTables = { ...state.tables };
              Object.keys(updatedTables).forEach(tId => {
                updatedTables![tId] = {
                  ...updatedTables![tId],
                  liveStreamUrl: normalizeStreamUrl(tourStreams[tId]) || getSavedTableStream(state.currentClub.id, tId) || undefined
                };
              });
            }

            if (updatedTables || rehydratedMatches) {
              return {
                tournaments: {
                  ...state.tournaments,
                  [mappedData.id]: mappedData
                },
                ...(updatedTables ? { tables: updatedTables } : {}),
                ...(rehydratedMatches ? { matches: rehydratedMatches } : {})
              };
            }
          }

          if (storeKey === 'tables' && mappedData.status === 'occupied' && mappedData.currentMatchId) {
            const currentM = state.matches[mappedData.currentMatchId];
            if (currentM && currentM.status === 'finished') {
              // Table was marked occupied by a finished match -> force free it
              mappedData = { ...mappedData, status: 'free', currentMatchId: undefined };
            } else if (currentM && currentM.tableId !== mappedData.id) {
              const healedMatch = { ...currentM, tableId: mappedData.id };
              if (state.isAdminActive) {
                supabase.from('tournoi2_matches').upsert(mapMatchToDB(healedMatch)).then(
                  logSupabaseError(`realtime heal match ${healedMatch.id}`)
                );
              }
              return {
                tables: { ...state.tables, [mappedData.id]: mappedData },
                matches: { ...state.matches, [currentM.id]: healedMatch }
              };
            }
          }

          return {
            [storeKey]: {
              ...state[storeKey],
              [mappedData.id]: {
                ...(state[storeKey]?.[mappedData.id] || {}),
                ...mappedData
              }
            }
          };
        });
      } finally {
        receivingDepth = Math.max(0, receivingDepth - 1);
      }

      // Only the active Admin device auto-dispatches next matches on Realtime updates
      const data: any = payload.new;
      if (
        useStore.getState().isAdminActive &&
        ((storeKey === 'matches' && data?.status === 'finished') || (storeKey === 'tables' && data?.status === 'free'))
      ) {
        setTimeout(() => {
          if (useStore.getState().isAdminActive) {
            useStore.getState().autoDispatchMatches();
          }
        }, 60);
      }
    };

    const channel = supabase.channel(`public:${table}:${cleanClubId}`);
    if (hasClubColumn) {
      channel
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter: `club_id=eq.${cleanClubId}` }, handlePayload)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter: `club_id=eq.${cleanClubId}` }, handlePayload)
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table }, handlePayload);
    } else {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, handlePayload);
    }
    channel.subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        console.warn(`[Supabase Realtime] Canal ${table} (${cleanClubId}) état ${status} — reconnexion programmée`);
        scheduleRealtimeReconnect(channel);
      }
    });
    activeChannels.push(channel);
  });
};

// Initial fetch (deduplicated per club so parallel callers await the same fresh cloud sync)
const runInitSync = async () => {
  attachSyncLifecycleListeners();
  const currentClubId = sanitizeClubId(useStore.getState().currentClub.id);

  receivingDepth++;
  try {
    try {
      const testCol = await supabase.from('tournoi2_tables').select('club_id').limit(1);
      hasClubColumn = !testCol.error;
    } catch {
      hasClubColumn = false;
    }
    setClubColumnAvailable(hasClubColumn);

    let pQuery = supabase.from('tournoi2_players').select('*');
    let tQuery = supabase.from('tournoi2_tables').select('*');
    let mQuery = supabase.from('tournoi2_matches').select('*');
    let tourQuery = supabase.from('tournoi2_tournaments').select('*');

    if (hasClubColumn) {
      pQuery = pQuery.or(`club_id.eq.${currentClubId},club_id.is.null`);
      tQuery = tQuery.or(`club_id.eq.${currentClubId},club_id.is.null`);
      mQuery = mQuery.or(`club_id.eq.${currentClubId},club_id.is.null`);
      tourQuery = tourQuery.or(`club_id.eq.${currentClubId},club_id.is.null`);
    }

    const [playersRes, tablesRes, matchesRes, tournamentsRes] = await Promise.all([
      pQuery,
      tQuery,
      mQuery,
      tourQuery
    ]);

    if (playersRes.error) console.warn('[Supabase] initSync players error:', playersRes.error);
    if (tablesRes.error) console.warn('[Supabase] initSync tables error:', tablesRes.error);
    if (matchesRes.error) console.warn('[Supabase] initSync matches error:', matchesRes.error);
    if (tournamentsRes.error) console.warn('[Supabase] initSync tournaments error:', tournamentsRes.error);

    const rawPlayers: Record<string, Player> = {};
    if (!playersRes.error && playersRes.data) {
      playersRes.data.forEach(d => rawPlayers[d.id] = mapDBToPlayer(d));
    } else {
      Object.assign(rawPlayers, useStore.getState().players);
    }

    const rawTables: Record<string, Table> = {};
    if (!tablesRes.error && tablesRes.data) {
      tablesRes.data.forEach(d => rawTables[d.id] = mapDBToTable(d));
    } else {
      Object.assign(rawTables, useStore.getState().tables);
    }

    const rawTournaments: Record<string, Tournament> = {};
    const metaByMatchId: Record<string, MatchMetadata> = {};
    let cloudDirectorRow: any = null;
    if (!tournamentsRes.error && tournamentsRes.data) {
      tournamentsRes.data.forEach(d => {
        if (isOverlayProjectsCloudRow(d)) {
          applyCloudOverlayProjectsRow(currentClubId, d);
          return;
        }
        if (isDirectorStateCloudRow(d)) {
          applyCloudDirectorStateRow(currentClubId, d);
          cloudDirectorRow = d;
          return;
        }
        const tour = mapDBToTournament(d);
        rawTournaments[tour.id] = tour;
        if (tour.settings?.matchMeta) {
          Object.entries(tour.settings.matchMeta).forEach(([mId, meta]) => {
            if (meta) metaByMatchId[mId] = meta;
          });
        }
      });
    } else {
      Object.assign(rawTournaments, useStore.getState().tournaments);
      Object.values(rawTournaments).forEach(tour => {
        if (tour?.settings?.matchMeta) {
          Object.entries(tour.settings.matchMeta).forEach(([mId, meta]) => {
            if (meta) metaByMatchId[mId] = meta;
          });
        }
      });
    }

    const rawMatches: Record<string, Match> = {};
    if (!matchesRes.error && matchesRes.data) {
      matchesRes.data.forEach(d => {
        rawMatches[d.id] = mapDBToMatch(d, metaByMatchId[d.id]);
      });
    } else {
      Object.assign(rawMatches, useStore.getState().matches);
    }

    // Restore any liveStreamUrls stored in the active tournament settings
    const ongoingTour = Object.values(rawTournaments).slice().reverse().find(t => t.status === 'ongoing');
    const tourStreams = ongoingTour?.settings?.tableLiveStreams;
    if (tourStreams) {
      Object.entries(tourStreams).forEach(([tId, url]) => {
        if (rawTables[tId] && url) {
          rawTables[tId] = { ...rawTables[tId], liveStreamUrl: normalizeStreamUrl(url) };
        }
      });
    }

    // Calcul dynamique et complet des statistiques de tous les joueurs depuis les matchs
    const computedPlayers = computeAllPlayersStats(rawPlayers, rawMatches, rawTournaments);

    useStore.setState({
      players: computedPlayers,
      tables: rawTables,
      matches: rawMatches,
      tournaments: rawTournaments
    });

    if (cloudDirectorRow) {
      applyClubProfileToStoreIfPresent(currentClubId, cloudDirectorRow);
    }

    // Auto-heal table <-> match associations if desynced
    const stateNow = useStore.getState();
    const shouldPersistHeal = stateNow.isAdminActive;
    const currentTables = stateNow.tables;
    const currentMatches = stateNow.matches;
    const currentTournaments = stateNow.tournaments;
    const activeTournament = Object.values(currentTournaments).slice().reverse().find(t => t.status === 'ongoing');
    let tablesNeedUpdate = false;
    let matchesNeedUpdate = false;
    const updatedTables: Record<string, Table> = { ...currentTables };
    const updatedMatches: Record<string, Match> = { ...currentMatches };

    // Rule 1: Fix table.currentMatchId -> match.tableId consistency
    Object.values(updatedTables).forEach(table => {
      if (table.status === 'occupied' && table.currentMatchId && updatedMatches[table.currentMatchId]) {
        const curM = updatedMatches[table.currentMatchId];
        if (curM.status === 'finished') {
          updatedTables[table.id] = { ...table, status: 'free', currentMatchId: undefined };
          tablesNeedUpdate = true;
          if (shouldPersistHeal) {
            supabase.from('tournoi2_tables').upsert(mapTableToDB(updatedTables[table.id])).then(
              logSupabaseError(`initSync heal free table ${table.id}`)
            );
          }
        } else if (curM.tableId !== table.id) {
          updatedMatches[table.currentMatchId] = {
            ...curM,
            tableId: table.id
          };
          matchesNeedUpdate = true;
          if (shouldPersistHeal) {
            supabase.from('tournoi2_matches').upsert(mapMatchToDB(updatedMatches[table.currentMatchId])).then(
              logSupabaseError(`initSync heal link match ${table.currentMatchId}`)
            );
          }
        }
      } else if (table.status === 'occupied' && (!table.currentMatchId || !updatedMatches[table.currentMatchId])) {
        updatedTables[table.id] = { ...table, status: 'free', currentMatchId: undefined };
        tablesNeedUpdate = true;
        if (shouldPersistHeal) {
          supabase.from('tournoi2_tables').upsert(mapTableToDB(updatedTables[table.id])).then(
            logSupabaseError(`initSync heal orphan table ${table.id}`)
          );
        }
      }
    });

    // Rule 1b: Heal any ongoing tournament match stuck in 'playing' with no valid table
    if (activeTournament) {
      const tableMatchIds = new Set(
        Object.values(updatedTables)
          .filter(t => t.currentMatchId)
          .map(t => t.currentMatchId as string)
      );
      Object.values(updatedMatches).forEach(m => {
        if (
          m.tournamentId === activeTournament.id &&
          m.status === 'playing' &&
          (!m.tableId || !updatedTables[m.tableId]) &&
          !tableMatchIds.has(m.id)
        ) {
          updatedMatches[m.id] = { ...m, status: 'pending', tableId: undefined };
          matchesNeedUpdate = true;
          if (shouldPersistHeal) {
            supabase.from('tournoi2_matches').upsert(mapMatchToDB(updatedMatches[m.id])).then(
              logSupabaseError(`initSync heal stuck playing match ${m.id}`)
            );
          }
        }
      });
    }

    // Rule 2: If an ongoing tournament exists, clean any foreign matches off tournament tables
    if (activeTournament && activeTournament.settings?.tableIds) {
      const tourTableIds = activeTournament.settings.tableIds;
      tourTableIds.forEach(tId => {
        const table = updatedTables[tId];
        if (!table) return;
        if (table.currentMatchId) {
          const curM = updatedMatches[table.currentMatchId];
          if (!curM || curM.tournamentId !== activeTournament.id) {
            if (curM) {
              updatedMatches[curM.id] = { ...curM, tableId: undefined, status: curM.status === 'playing' ? 'finished' : curM.status };
              matchesNeedUpdate = true;
              if (shouldPersistHeal) {
                supabase.from('tournoi2_matches').upsert(mapMatchToDB(updatedMatches[curM.id])).then(
                  logSupabaseError(`initSync clean foreign match ${curM.id}`)
                );
              }
            }
            updatedTables[tId] = { ...table, status: 'free', currentMatchId: undefined };
            tablesNeedUpdate = true;
            if (shouldPersistHeal) {
              supabase.from('tournoi2_tables').upsert(mapTableToDB(updatedTables[tId])).then(
                logSupabaseError(`initSync clean foreign table ${tId}`)
              );
            }
          }
        }
      });

      Object.values(updatedMatches).forEach(m => {
        if (m.tournamentId !== activeTournament.id && m.tableId && tourTableIds.includes(m.tableId)) {
          updatedMatches[m.id] = { ...m, tableId: undefined, status: m.status === 'playing' ? 'finished' : m.status };
          matchesNeedUpdate = true;
          if (shouldPersistHeal) {
            supabase.from('tournoi2_matches').upsert(mapMatchToDB(updatedMatches[m.id])).then(
              logSupabaseError(`initSync detach foreign match ${m.id}`)
            );
          }
        }
      });
    }

    if (tablesNeedUpdate) {
      useStore.setState({ tables: updatedTables });
    }

    if (matchesNeedUpdate) {
      useStore.setState({ matches: updatedMatches });
    }
  } finally {
    receivingDepth = Math.max(0, receivingDepth - 1);
  }

  // Trigger auto-dispatch AFTER receiving completes, and ONLY when Admin is active
  if (useStore.getState().isAdminActive) {
    useStore.getState().autoDispatchMatches();
  }
  saveClubStateCache(useStore.getState());

  // Subscribe (or re-subscribe if club changed) to Realtime channels scoped to this club
  setupRealtimeChannels(currentClubId);
};

export const initSync = async (): Promise<void> => {
  const clubId = sanitizeClubId(useStore.getState().currentClub.id);
  if (pendingInitSyncPromise && pendingInitSyncClubId === clubId) {
    return pendingInitSyncPromise;
  }
  const run = runInitSync().finally(() => {
    if (pendingInitSyncPromise === run) {
      pendingInitSyncPromise = null;
    }
  });
  pendingInitSyncClubId = clubId;
  pendingInitSyncPromise = run;
  return run;
};

/**
 * Synchronizes fresh cloud state before opening a match from a QR code / URL / mobile button,
 * preventing stale localStorage cache from returning an obsolete table match.
 */
export const fetchFreshMatchForLaunch = async (matchId?: string, tableId?: string): Promise<Match | null> => {
  try {
    await initSync();
  } catch (err) {
    console.warn('Erreur resync avant lancement match:', err);
  }

  const findInStore = (): Match | null => {
    const { matches, tables } = useStore.getState();
    if (matchId && matches[matchId]) {
      return matches[matchId];
    }
    if (tableId) {
      const tableObj = tables[tableId];
      if (tableObj?.currentMatchId) {
        const curM = matches[tableObj.currentMatchId];
        if (curM && curM.status !== 'finished') return curM;
      }
      const byTable = Object.values(matches).find(m => m.tableId === tableId && m.status !== 'finished');
      if (byTable) return byTable;
    }
    return null;
  };

  let match = findInStore();
  if (match) return match;

  const currentClubId = sanitizeClubId(useStore.getState().currentClub.id);

  if (matchId) {
    try {
      let q = supabase
        .from('tournoi2_matches')
        .select('*')
        .eq('id', matchId);
      if (hasClubColumn) {
        q = q.or(`club_id.eq.${currentClubId},club_id.is.null`);
      }
      const { data: dbMatch, error } = await q.maybeSingle();
      if (error) console.warn('[Supabase] fetchFreshMatchForLaunch match error:', error);
      if (dbMatch) {
        const meta = findMatchMetaInTournaments(useStore.getState().tournaments, dbMatch.id, dbMatch.tournament_id);
        const fetched = mapDBToMatch(dbMatch, meta);
        receivingDepth++;
        try {
          useStore.setState(s => ({ matches: { ...s.matches, [fetched.id]: fetched } }));
        } finally {
          receivingDepth = Math.max(0, receivingDepth - 1);
        }
        return fetched;
      }
    } catch (dbErr) {
      console.warn('Erreur fetch match Supabase:', dbErr);
    }
  }

  if (tableId) {
    try {
      let q = supabase
        .from('tournoi2_matches')
        .select('*')
        .eq('table_id', tableId)
        .neq('status', 'finished')
        .limit(1);
      if (hasClubColumn) {
        q = q.or(`club_id.eq.${currentClubId},club_id.is.null`);
      }
      const { data: dbTableMatches, error: tmErr } = await q;
      if (tmErr) console.warn('[Supabase] fetchFreshMatchForLaunch table match error:', tmErr);
      if (dbTableMatches && dbTableMatches.length > 0) {
        const row = dbTableMatches[0];
        const meta = findMatchMetaInTournaments(useStore.getState().tournaments, row.id, row.tournament_id);
        const fetched = mapDBToMatch(row, meta);
        receivingDepth++;
        try {
          useStore.setState(s => ({ matches: { ...s.matches, [fetched.id]: fetched } }));
        } finally {
          receivingDepth = Math.max(0, receivingDepth - 1);
        }
        return fetched;
      }

      let tq = supabase
        .from('tournoi2_tables')
        .select('current_match_id')
        .eq('id', tableId);
      if (hasClubColumn) {
        tq = tq.or(`club_id.eq.${currentClubId},club_id.is.null`);
      }
      const { data: dbTable, error: tErr } = await tq.maybeSingle();
      if (tErr) console.warn('[Supabase] fetchFreshMatchForLaunch table error:', tErr);
      if (dbTable?.current_match_id) {
        let mq = supabase
          .from('tournoi2_matches')
          .select('*')
          .eq('id', dbTable.current_match_id);
        if (hasClubColumn) {
          mq = mq.or(`club_id.eq.${currentClubId},club_id.is.null`);
        }
        const { data: dbTargetMatch, error: mErr } = await mq.maybeSingle();
        if (mErr) console.warn('[Supabase] fetchFreshMatchForLaunch target match error:', mErr);
        if (dbTargetMatch) {
          const meta = findMatchMetaInTournaments(useStore.getState().tournaments, dbTargetMatch.id, dbTargetMatch.tournament_id);
          const fetched = mapDBToMatch(dbTargetMatch, meta);
          receivingDepth++;
          try {
            useStore.setState(s => ({ matches: { ...s.matches, [fetched.id]: fetched } }));
          } finally {
            receivingDepth = Math.max(0, receivingDepth - 1);
          }
          if (fetched.status !== 'finished' || matchId) {
            return fetched;
          }
        }
      }
    } catch (dbErr) {
      console.warn('Erreur fetch table match Supabase:', dbErr);
    }
  }

  return null;
};

// Setup Diffing for outgoing changes
useStore.subscribe(async (state, prevState) => {
  if (state.currentClub.id !== prevState.currentClub.id) {
    initSync();
    return;
  }

  if (
    state.players !== prevState.players ||
    state.tables !== prevState.tables ||
    state.matches !== prevState.matches ||
    state.tournaments !== prevState.tournaments
  ) {
    saveClubStateCache(state);
  }

  if (isReceivingSync()) return;

  const clubId = sanitizeClubId(state.currentClub.id);

  // Sync club profile (name/logoUrl) to Cloud director state row for OBS CEF instances
  if (
    state.currentClub.name !== prevState.currentClub.name ||
    state.currentClub.logoUrl !== prevState.currentClub.logoUrl
  ) {
    pushDirectorStateToCloud(clubId).catch(() => {});
  }

  // Diff Players (skip unchanged persisted fields to prevent write storms after stats recompute)
  if (state.players !== prevState.players) {
    for (const id in state.players) {
      if (havePlayerPersistedFieldsChanged(prevState.players[id], state.players[id])) {
        supabase.from('tournoi2_players').upsert(mapPlayerToDB(state.players[id])).then(
          logSupabaseError(`UPSERT tournoi2_players/${id}`)
        );
      }
    }
    for (const id in prevState.players) {
      if (!state.players[id]) {
        deleteRowFromDB('tournoi2_players', id, clubId);
      }
    }
  }

  // Diff Tables
  if (state.tables !== prevState.tables) {
    for (const id in state.tables) {
      if (state.tables[id] !== prevState.tables[id]) {
        supabase.from('tournoi2_tables').upsert(mapTableToDB(state.tables[id])).then(
          logSupabaseError(`UPSERT tournoi2_tables/${id}`)
        );
      }
    }
    for (const id in prevState.tables) {
      if (!state.tables[id]) {
        deleteRowFromDB('tournoi2_tables', id, clubId);
      }
    }
  }

  // Diff Matches & detect tournament matchMeta updates
  const metaTouchedTournamentIds = new Set<string>();
  if (state.matches !== prevState.matches) {
    for (const id in state.matches) {
      const nextM = state.matches[id];
      const prevM = prevState.matches[id];
      if (nextM !== prevM) {
        supabase.from('tournoi2_matches').upsert(mapMatchToDB(nextM)).then(
          logSupabaseError(`UPSERT tournoi2_matches/${id}`)
        );
        if (nextM.tournamentId && state.tournaments[nextM.tournamentId]) {
          const nextMeta = extractMatchMeta(nextM);
          const prevMeta = extractMatchMeta(prevM);
          if (!isMatchMetaEqual(prevMeta, nextMeta)) {
            metaTouchedTournamentIds.add(nextM.tournamentId);
          }
        }
      }
    }
    for (const id in prevState.matches) {
      if (!state.matches[id]) {
        deleteRowFromDB('tournoi2_matches', id, clubId);
      }
    }
  }

  // Diff Tournaments (embeds compact matchMeta inside settings JSONB)
  const upsertedTournamentIds = new Set<string>();
  if (state.tournaments !== prevState.tournaments) {
    for (const id in state.tournaments) {
      if (state.tournaments[id] !== prevState.tournaments[id]) {
        upsertedTournamentIds.add(id);
        supabase.from('tournoi2_tournaments').upsert(mapTournamentToDB(state.tournaments[id], state.matches)).then(
          logSupabaseError(`UPSERT tournoi2_tournaments/${id}`)
        );
      }
    }
    for (const id in prevState.tournaments) {
      if (!state.tournaments[id]) {
        deleteRowFromDB('tournoi2_tournaments', id, clubId);
      }
    }
  }

  // Push refreshed matchMeta if match metadata changed without tournament object changing
  metaTouchedTournamentIds.forEach(tId => {
    if (upsertedTournamentIds.has(tId)) return;
    const tour = state.tournaments[tId];
    if (!tour) return;
    supabase.from('tournoi2_tournaments').upsert(mapTournamentToDB(tour, state.matches)).then(
      logSupabaseError(`UPSERT tournoi2_tournaments matchMeta/${tId}`)
    );
  });
});
