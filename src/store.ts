import { create } from 'zustand';
import { Club, Player, PlayerLevel, Table, Match, Tournament, TournamentFormat, TournamentSettings } from './types';
import { getMatchHandicap } from './utils/handicap';
import { getTournamentQualificationStatus } from './utils/qualifiers';
import { buildBracketMatches, isFinalStageMatch } from './utils/bracket';
import { buildDoubleKOBracketMatches } from './utils/doubleBracket';
import { computeTournamentScheduleContext, compareMatchesForScheduling } from './utils/matchScheduler';
import {
  getMatchScoringRules,
  clampMatchScores,
  getMaxAllowedQualifHandicap,
  getMaxAllowedFinalHandicap,
  getTournamentPhaseHandicap,
  resolveDuelTargetSets,
  getPhaseRules
} from './utils/rules';
import { computeAllPlayersStats, createDefaultPlayerStats } from './utils/playerStats';
import { supabase } from './supabase';

interface AppState {
  currentClub: Club;
  currentUser: string; // The ID of the connected player (persisted per club in localStorage, '' if unset)
  isAdminActive: boolean; // True only when this device is actively running the Admin view
  canUndoLastFinish: boolean; // True when a recent match finish/forfeit can be undone
  players: Record<string, Player>;
  tables: Record<string, Table>;
  matches: Record<string, Match>;
  tournaments: Record<string, Tournament>;
  activeMatchId: string | null; // If the current user is playing

  // Actions
  setClub: (club: Partial<Club>) => void;
  setCurrentUser: (playerId: string) => void;
  setAdminActive: (active: boolean) => void;
  addPlayer: (name: string, level: PlayerLevel, photoUrl?: string, clubName?: string, clubLogoUrl?: string) => string;
  updatePlayer: (id: string, name: string, level: PlayerLevel, photoUrl?: string, clubName?: string, clubLogoUrl?: string) => void;
  deletePlayer: (id: string) => void;
  startCustomLiveMatch: (options: {
    tableId?: string;
    player1Id: string;
    player2Id: string;
    targetSets: number;
    durationMinutes?: number;
    handicapP1?: number;
    handicapP2?: number;
  }) => string;
  updateMatchDuration: (matchId: string, durationMinutes: number, resetStartTime?: boolean) => void;
  createTournament: (name: string, format: TournamentFormat, settings: TournamentSettings, participants: string[]) => void;
  startTournamentMatch: (matchId: string, asCurrentUser?: boolean) => void;
  updateScore: (playerId: string, delta: number) => void;
  updateMatchScore: (matchId: string, score1: number, score2: number) => void;
  updateFinishedMatchScore: (matchId: string, score1: number, score2: number) => void;
  assignMatchToTable: (matchId: string, tableId: string) => { success: boolean; reason?: string };
  launchMatchOnTable: (matchId: string, tableId: string) => { success: boolean; reason?: string };
  finishMatch: (matchId?: string) => void;
  freeTable: (tableId: string) => void;
  updateTablePosition: (tableId: string, x: number, y: number) => void;
  addTable: (name: string) => void;
  removeTable: (tableId: string) => void;
  postponeMatch: (matchId: string, replacementMatchId?: string) => void;
  launchFinalStage: (tournamentId: string, hasThirdPlaceMatch?: boolean, customSettings?: Partial<TournamentSettings>) => void;
  reseedFinalStage: (tournamentId: string) => void;
  toggleThirdPlaceMatch: (tournamentId: string) => void;
  updateTournamentSettings: (tournamentId: string, newSettings: Partial<TournamentSettings>) => void;
  updateMatchSettings: (matchId: string, targetSets: number, handicapP1?: number, handicapP2?: number) => void;
  endTournament: (tournamentId: string) => void;
  deleteTournament: (tournamentId: string) => void;
  autoDispatchMatches: () => void;
  setTableLiveStream: (tableId: string, liveStreamUrl?: string) => void;
  setMatchLiveStream: (matchId: string, liveStreamUrl?: string) => void;
  recomputePlayerStats: () => void;
  updateTournamentTables: (tournamentId: string, tableIds: string[]) => void;
  forfeitMatch: (matchId: string, forfeitingPlayerId: string) => void;
  undoLastFinishedMatch: () => { ok: boolean; message: string };
  createFriendlyMatch: (
    player1Id: string,
    player2Id: string,
    targetSets: number,
    tableId?: string,
    liveStreamUrl?: string
  ) => string | null;
  exportClubBackup: () => string;
  importClubBackup: (jsonStr: string) => { ok: boolean; message: string };
}

import { defaultClubLogo, getClubLogoUrl } from './utils/logo';
import { generateFigurineSvg, isCustomPlayerPhoto } from './utils/avatar';

export const CLUB_ID_REGEX = /^[a-z0-9_-]{2,32}$/i;

export const sanitizeClubId = (raw?: string | null): string => {
  if (!raw) return 'bc41';
  const trimmed = raw.trim();
  return CLUB_ID_REGEX.test(trimmed) ? trimmed : 'bc41';
};

let clubColumnAvailable = false;
export const setClubColumnAvailable = (available: boolean) => {
  clubColumnAvailable = available;
};
export const isClubColumnAvailable = () => clubColumnAvailable;

type FinishUndoSnapshot = {
  clubId: string;
  matchId: string;
  previousMatch: Match;
  previousTableId?: string;
  previousTable?: Table;
  affectedChildMatches: Record<string, Match>;
};

let lastFinishSnapshot: FinishUndoSnapshot | null = null;

const getSavedCurrentUser = (clubId: string): string => {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(`mcb_current_user_${clubId}`) || '';
  } catch {
    return '';
  }
};

const shuffleArray = <T,>(items: T[]): T[] => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const logSupabaseError = (context: string) => ({ error }: { error: unknown }) => {
  if (error) console.warn(`[Supabase] ${context}:`, error);
};

const deleteMatchesByIdsInDB = (ids: string[], clubId?: string) => {
  if (ids.length === 0) return;
  let q = supabase.from('tournoi2_matches').delete().in('id', ids);
  if (clubColumnAvailable && clubId) {
    q = q.eq('club_id', clubId);
  }
  q.then(logSupabaseError('delete matches'));
};

const deleteMatchByIdInDB = (id: string, clubId?: string) => {
  let q = supabase.from('tournoi2_matches').delete().eq('id', id);
  if (clubColumnAvailable && clubId) {
    q = q.eq('club_id', clubId);
  }
  q.then(logSupabaseError(`delete match ${id}`));
};

const getInitialClub = (): Club => {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const rawClubParam = params.get('club');
    if (rawClubParam) {
      const clubParam = sanitizeClubId(rawClubParam);
      const savedName = localStorage.getItem(`mb_club_name_${clubParam}`);
      return {
        id: clubParam,
        name: savedName || (clubParam === 'bc41' ? 'Billard Club 41' : `Club ${clubParam.toUpperCase()}`),
        logoUrl: getClubLogoUrl(localStorage.getItem(`mb_club_logo_${clubParam}`))
      };
    }
    const rawSavedId = localStorage.getItem('mb_current_club_id');
    if (rawSavedId) {
      const savedId = sanitizeClubId(rawSavedId);
      return {
        id: savedId,
        name: localStorage.getItem(`mb_club_name_${savedId}`) || (savedId === 'bc41' ? 'Billard Club 41' : `Club ${savedId.toUpperCase()}`),
        logoUrl: getClubLogoUrl(localStorage.getItem(`mb_club_logo_${savedId}`))
      };
    }
  }
  return {
    id: 'bc41',
    name: 'Billard Club 41',
    logoUrl: defaultClubLogo
  };
};

export const getClubCachedState = (clubId: string) => {
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(`mb_state_cache_${clubId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        const cleanPath = window.location.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '');
        const base = (window.location.hostname === 'localhost' && __LAN_URL__)
          ? __LAN_URL__.replace(/\/+$/, '')
          : `${window.location.origin}${cleanPath}`;
        const fixUrl = (u?: string) => {
          if (!u) return undefined;
          const idx = u.indexOf('?overlay=');
          return idx !== -1 ? `${base}/${u.slice(idx)}` : u;
        };
        const tables = (parsed.tables || {}) as Record<string, Table>;
        Object.keys(tables).forEach(k => {
          if (tables[k]?.liveStreamUrl) {
            tables[k] = { ...tables[k], liveStreamUrl: fixUrl(tables[k].liveStreamUrl) };
          }
        });
        const matches = (parsed.matches || {}) as Record<string, Match>;
        Object.keys(matches).forEach(k => {
          if (matches[k]?.liveStreamUrl) {
            matches[k] = { ...matches[k], liveStreamUrl: fixUrl(matches[k].liveStreamUrl) };
          }
        });
        const rawPlayers = (parsed.players || {}) as Record<string, Player>;
        const players: Record<string, Player> = {};
        Object.keys(rawPlayers).forEach(k => {
          const p = rawPlayers[k];
          if (!p) return;
          const isPravatar = p.avatarUrl?.includes('pravatar.cc');
          players[k] = {
            ...p,
            avatarUrl: (!isPravatar && isCustomPlayerPhoto(p.avatarUrl))
              ? p.avatarUrl
              : generateFigurineSvg(p.id, p.name)
          };
        });
        return {
          players,
          tables,
          matches,
          tournaments: (parsed.tournaments || {}) as Record<string, Tournament>
        };
      }
    } catch {}
  }
  return {
    players: {} as Record<string, Player>,
    tables: {} as Record<string, Table>,
    matches: {} as Record<string, Match>,
    tournaments: {} as Record<string, Tournament>
  };
};

export const healAndAdvanceBracketMatches = (
  matches: Record<string, Match>,
  tournaments: Record<string, Tournament>,
  players: Record<string, Player> = {}
): { matches: Record<string, Match>; tournaments: Record<string, Tournament>; updated: boolean; tournamentsUpdated: boolean } => {
  let updated = false;
  let tournamentsUpdated = false;
  const newMatches = { ...matches };
  const newTournaments = { ...tournaments };

  const removeMatchIdFromTour = (tourId: string, matchId: string) => {
    const t = newTournaments[tourId];
    if (!t || !t.matches || !t.matches.includes(matchId)) return;
    newTournaments[tourId] = {
      ...t,
      matches: t.matches.filter(id => id !== matchId)
    };
    tournamentsUpdated = true;
  };

  const appendMatchIdToTour = (tourId: string, matchId: string) => {
    const t = newTournaments[tourId];
    if (!t) return;
    const currentList = t.matches || [];
    if (currentList.includes(matchId)) return;
    newTournaments[tourId] = {
      ...t,
      matches: [...currentList, matchId]
    };
    tournamentsUpdated = true;
  };

  const finalStageTournaments = Object.values(newTournaments).filter(
    t => t && (t.finalStageLaunched || t.settings?.finalStageLaunched || t.status === 'ongoing')
  );

  for (const initialTour of finalStageTournaments) {
    if (initialTour.format === 'double_ko_bracket') continue;
    const getTour = () => newTournaments[initialTour.id] || initialTour;
    const tourMatches = Object.values(newMatches).filter(m => {
      if (!m) return false;
      const curTour = getTour();
      if (curTour.matches && curTour.matches.length > 0) {
        return curTour.matches.includes(m.id);
      }
      return m.tournamentId === curTour.id;
    });
    if (tourMatches.length === 0) continue;

    // 0. Dédupliquer les finales orphelines ou en doublon
    const allFinals = tourMatches.filter(m => (m.stage === 'final' || m.id.includes('_final_')) && !m.id.includes('_third_place_'));
    if (allFinals.length > 1) {
      const curTour = getTour();
      allFinals.sort((a, b) => {
        const aInTour = curTour.matches?.includes(a.id) ? 1 : 0;
        const bInTour = curTour.matches?.includes(b.id) ? 1 : 0;
        if (aInTour !== bInTour) return bInTour - aInTour;
        if (a.status !== b.status) {
          if (a.status === 'playing' || a.status === 'finished') return -1;
          if (b.status === 'playing' || b.status === 'finished') return 1;
        }
        return b.startTime - a.startTime;
      });
      const dupFinalIds: string[] = [];
      for (let i = 1; i < allFinals.length; i++) {
        dupFinalIds.push(allFinals[i].id);
        delete newMatches[allFinals[i].id];
        removeMatchIdFromTour(curTour.id, allFinals[i].id);
        updated = true;
      }
      if (dupFinalIds.length > 0) {
        deleteMatchesByIdsInDB(dupFinalIds, curTour.clubId);
      }
    }

    const allThirdPlaces = tourMatches.filter(m => m.stage === 'third_place' || m.id.includes('_third_place_'));
    if (allThirdPlaces.length > 1) {
      const curTour = getTour();
      allThirdPlaces.sort((a, b) => {
        const aInTour = curTour.matches?.includes(a.id) ? 1 : 0;
        const bInTour = curTour.matches?.includes(b.id) ? 1 : 0;
        if (aInTour !== bInTour) return bInTour - aInTour;
        if (a.status !== b.status) {
          if (a.status === 'playing' || a.status === 'finished') return -1;
          if (b.status === 'playing' || b.status === 'finished') return 1;
        }
        return b.startTime - a.startTime;
      });
      const dupThirdIds: string[] = [];
      for (let i = 1; i < allThirdPlaces.length; i++) {
        dupThirdIds.push(allThirdPlaces[i].id);
        delete newMatches[allThirdPlaces[i].id];
        removeMatchIdFromTour(curTour.id, allThirdPlaces[i].id);
        updated = true;
      }
      if (dupThirdIds.length > 0) {
        deleteMatchesByIdsInDB(dupThirdIds, curTour.clubId);
      }
    }

    const tour = getTour();

    const quarters = tourMatches
      .filter(m => m.stage === 'quarter' || m.id.includes('_quarter_'))
      .sort((a, b) => (a.bracketPosition ?? 0) - (b.bracketPosition ?? 0));
    const semis = tourMatches
      .filter(m => m.stage === 'semi' || m.id.includes('_semi_'))
      .sort((a, b) => (a.bracketPosition ?? 0) - (b.bracketPosition ?? 0));
    const final = tourMatches.find(m => (m.stage === 'final' || m.id.includes('_final_')) && !m.id.includes('_third_place_'));
    const thirdPlace = tourMatches.find(m => m.stage === 'third_place' || m.id.includes('_third_place_'));

    const getWinner = (m?: Match) => {
      if (!m || m.status !== 'finished') return undefined;
      return m.winnerId || (m.score1 > m.score2 ? m.player1Id : (m.score2 > m.score1 ? m.player2Id : undefined));
    };

    const getLoser = (m?: Match) => {
      if (!m || m.status !== 'finished') return undefined;
      const w = getWinner(m);
      if (!w) return undefined;
      return w === m.player1Id ? m.player2Id : m.player1Id;
    };

    // 1. Quarts -> Demis
    if (quarters.length === 4 && semis.length >= 2) {
      const qWinners = quarters.map(q => getWinner(q));
      const semi1 = semis.find(s => s.bracketPosition === 0 || s.id.includes('_semi_1_')) || semis[0];
      const semi2 = semis.find(s => s.bracketPosition === 1 || s.id.includes('_semi_2_')) || semis[1];

      if (semi1 && semi1.status === 'pending') {
        const p1 = qWinners[0] || semi1.player1Id;
        const p2 = qWinners[1] || semi1.player2Id;
        if (p1 !== semi1.player1Id || p2 !== semi1.player2Id) {
          const { handicap: finalH } = getPhaseRules(tour.settings, 'semi');
          const p1Level = players[p1]?.level;
          const p2Level = players[p2]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour.settings, true, 'semi');
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(p1Level, p2Level, finalH, maxH);
          newMatches[semi1.id] = {
            ...semi1,
            player1Id: p1 || '',
            player2Id: p2 || '',
            targetSets,
            score1: (p1 && p2) ? h1 : semi1.score1,
            score2: (p1 && p2) ? h2 : semi1.score2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
          updated = true;
        }
      }

      if (semi2 && semi2.status === 'pending') {
        const p1 = qWinners[2] || semi2.player1Id;
        const p2 = qWinners[3] || semi2.player2Id;
        if (p1 !== semi2.player1Id || p2 !== semi2.player2Id) {
          const { handicap: finalH } = getPhaseRules(tour.settings, 'semi');
          const p1Level = players[p1]?.level;
          const p2Level = players[p2]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour.settings, true, 'semi');
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(p1Level, p2Level, finalH, maxH);
          newMatches[semi2.id] = {
            ...semi2,
            player1Id: p1 || '',
            player2Id: p2 || '',
            targetSets,
            score1: (p1 && p2) ? h1 : semi2.score1,
            score2: (p1 && p2) ? h2 : semi2.score2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
          updated = true;
        }
      }
    }

    // 2. Demis -> Finale & Petite Finale
    if (semis.length >= 2) {
      const semi1 = semis.find(s => s.bracketPosition === 0 || s.id.includes('_semi_1_')) || semis[0];
      const semi2 = semis.find(s => s.bracketPosition === 1 || s.id.includes('_semi_2_')) || semis[1];

      const s1Winner = getWinner(semi1);
      const s2Winner = getWinner(semi2);
      const s1Loser = getLoser(semi1);
      const s2Loser = getLoser(semi2);

      // Finale du Tournoi
      let targetFinal = final;
      const registeredFinalId = tour.matches?.find(id => (id.includes('_final_') || newMatches[id]?.stage === 'final') && !id.includes('_third_place_'));
      if (!targetFinal && registeredFinalId && newMatches[registeredFinalId]) {
        targetFinal = newMatches[registeredFinalId];
      }

      // N'instancier une nouvelle finale QUE si absolument aucune finale n'a été pré-générée
      if (!targetFinal && !registeredFinalId && semis.length >= 2) {
        const finalId = `m_final_${Date.now()}`;
        targetFinal = {
          id: finalId,
          clubId: tour.clubId || '',
          player1Id: s1Winner || '',
          player2Id: s2Winner || '',
          score1: 0,
          score2: 0,
          status: 'pending',
          startTime: Date.now(),
          tournamentId: tour.id,
          stage: 'final',
          bracketRound: quarters.length > 0 ? 3 : 2,
          bracketPosition: 0
        };
        newMatches[finalId] = targetFinal;
        appendMatchIdToTour(tour.id, finalId);
        updated = true;
      }

      if (targetFinal && targetFinal.status === 'pending') {
        const p1 = s1Winner || targetFinal.player1Id;
        const p2 = s2Winner || targetFinal.player2Id;
        if (p1 !== targetFinal.player1Id || p2 !== targetFinal.player2Id) {
          const { handicap: finalH } = getPhaseRules(tour.settings, 'final');
          const p1Level = players[p1]?.level;
          const p2Level = players[p2]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour.settings, true, 'final');
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(p1Level, p2Level, finalH, maxH);
          newMatches[targetFinal.id] = {
            ...targetFinal,
            player1Id: p1 || '',
            player2Id: p2 || '',
            targetSets,
            score1: (p1 && p2) ? h1 : targetFinal.score1,
            score2: (p1 && p2) ? h2 : targetFinal.score2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
          updated = true;
        }
      }

      // Petite Finale (3ème place)
      let targetThirdPlace = thirdPlace;
      const registeredThirdId = tour.matches?.find(id => id.includes('_third_place_') || newMatches[id]?.stage === 'third_place');
      if (!targetThirdPlace && registeredThirdId && newMatches[registeredThirdId]) {
        targetThirdPlace = newMatches[registeredThirdId];
      }

      const shouldIncludeThirdPlace = Boolean(tour.settings?.hasThirdPlaceMatch ?? true);
      if (!targetThirdPlace && !registeredThirdId && shouldIncludeThirdPlace && semis.length >= 2) {
        const tpId = `m_third_place_${Date.now()}`;
        targetThirdPlace = {
          id: tpId,
          clubId: tour.clubId || '',
          player1Id: s1Loser || '',
          player2Id: s2Loser || '',
          score1: 0,
          score2: 0,
          status: 'pending',
          startTime: Date.now(),
          tournamentId: tour.id,
          stage: 'third_place',
          bracketRound: quarters.length > 0 ? 3 : 2,
          bracketPosition: 1
        };
        newMatches[tpId] = targetThirdPlace;
        appendMatchIdToTour(tour.id, tpId);
        updated = true;
      }

      if (targetThirdPlace && targetThirdPlace.status === 'pending') {
        const p1 = s1Loser || targetThirdPlace.player1Id;
        const p2 = s2Loser || targetThirdPlace.player2Id;
        if (p1 !== targetThirdPlace.player1Id || p2 !== targetThirdPlace.player2Id) {
          const { handicap: finalH } = getPhaseRules(tour.settings, 'third_place');
          const p1Level = players[p1]?.level;
          const p2Level = players[p2]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour.settings, true, 'third_place');
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(p1Level, p2Level, finalH, maxH);
          newMatches[targetThirdPlace.id] = {
            ...targetThirdPlace,
            player1Id: p1 || '',
            player2Id: p2 || '',
            targetSets,
            score1: (p1 && p2) ? h1 : targetThirdPlace.score1,
            score2: (p1 && p2) ? h2 : targetThirdPlace.score2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
          updated = true;
        }
      }
    }
  }

  return {
    matches: updated ? newMatches : matches,
    tournaments: tournamentsUpdated ? newTournaments : tournaments,
    updated,
    tournamentsUpdated
  };
};

export const dispatchTournamentMatches = (
  tables: Record<string, Table>,
  matches: Record<string, Match>,
  tournaments: Record<string, Tournament>,
  tournamentId?: string,
  players: Record<string, Player> = {}
): { tables: Record<string, Table>; matches: Record<string, Match>; tournaments: Record<string, Tournament> } => {
  const newTables = { ...tables };
  const newMatches = { ...matches };

  // =========================================================================
  // 0. AUTO-HEAL & ADVANCE FINAL STAGE BRACKET MATCHES
  // =========================================================================
  const bracketHealing = healAndAdvanceBracketMatches(newMatches, tournaments, players);
  if (bracketHealing.updated) {
    Object.keys(newMatches).forEach(k => {
      if (!(k in bracketHealing.matches)) delete newMatches[k];
    });
    Object.assign(newMatches, bracketHealing.matches);
  }
  const workingTournaments = bracketHealing.tournaments;

  // =========================================================================
  // 1. AUTO-HEALING & SANITIZATION OF STALE / DUPLICATE TABLE ASSIGNMENTS
  // =========================================================================
  // Rule A0: Clean any finished match that still has a tableId
  Object.keys(newMatches).forEach(mId => {
    if (newMatches[mId].status === 'finished' && newMatches[mId].tableId) {
      newMatches[mId] = { ...newMatches[mId], tableId: undefined };
    }
  });

  // Rule A0-FinalStage: Si la phase finale d'un tournoi est active, AUCUN match de qualification (cartésien / poule) ne doit occuper de table
  Object.keys(newMatches).forEach(mId => {
    const m = newMatches[mId];
    if (m && m.tournamentId && m.tableId) {
      const tour = workingTournaments[m.tournamentId];
      const isFinalStageActive = Boolean(tour?.finalStageLaunched || tour?.settings?.finalStageLaunched);
      if (isFinalStageActive && !isFinalStageMatch(m)) {
        newMatches[mId] = {
          ...m,
          tableId: undefined,
          status: m.status === 'playing' ? 'finished' : m.status
        };
      }
    }
  });

  // Libérer aussi les tables qui pointaient vers un match de qualification alors que la phase finale est active
  Object.keys(newTables).forEach(tId => {
    const table = newTables[tId];
    if (table.currentMatchId) {
      const curM = newMatches[table.currentMatchId];
      if (curM && curM.tournamentId) {
        const tour = workingTournaments[curM.tournamentId];
        const isFinalStageActive = Boolean(tour?.finalStageLaunched || tour?.settings?.finalStageLaunched);
        if (isFinalStageActive && !isFinalStageMatch(curM)) {
          newTables[tId] = { ...table, status: 'free', currentMatchId: undefined };
        }
      }
    }
  });

  // Rule A-Link: Ensure any table pointing to a live match links match.tableId before deduplication
  Object.values(newTables).forEach(table => {
    if (table.status === 'occupied' && table.currentMatchId) {
      const curM = newMatches[table.currentMatchId];
      if (curM && curM.status !== 'finished' && !curM.tableId) {
        newMatches[curM.id] = { ...curM, tableId: table.id };
      }
    }
  });

  // Rule A: Each table can have at most ONE match assigned to it
  Object.keys(newTables).forEach(tId => {
    const table = newTables[tId];
    const assignedMatches = Object.values(newMatches).filter(m => m.tableId === tId && m.status !== 'finished');

    if (assignedMatches.length > 1) {
      // Prioritize: playing > currentMatchId > first
      const keeper = assignedMatches.find(m => m.status === 'playing')
        || assignedMatches.find(m => m.id === table.currentMatchId)
        || assignedMatches[0];

      assignedMatches.forEach(m => {
        if (m.id !== keeper.id) {
          newMatches[m.id] = { ...m, tableId: undefined, status: 'pending' };
        }
      });
      newTables[tId] = { ...table, status: 'occupied', currentMatchId: keeper.id };
    } else if (assignedMatches.length === 1) {
      const single = assignedMatches[0];
      if (table.currentMatchId !== single.id || table.status === 'free') {
        newTables[tId] = { ...table, status: 'occupied', currentMatchId: single.id };
      }
    } else if (table.currentMatchId && (!newMatches[table.currentMatchId] || newMatches[table.currentMatchId].status === 'finished')) {
      newTables[tId] = { ...table, status: 'free', currentMatchId: undefined };
    }
  });

  // Rule B: A player can be in at most ONE active table match across all tables
  const playerSeen = new Set<string>();
  // Process playing matches first
  Object.values(newMatches).filter(m => m.status === 'playing' && Boolean(m.tableId)).forEach(m => {
    if (m.player1Id) playerSeen.add(m.player1Id);
    if (m.player2Id) playerSeen.add(m.player2Id);
  });
  // Process pending table matches
  Object.values(newMatches).filter(m => m.status === 'pending' && Boolean(m.tableId)).forEach(m => {
    const p1Conflict = m.player1Id && playerSeen.has(m.player1Id);
    const p2Conflict = m.player2Id && playerSeen.has(m.player2Id);
    if (p1Conflict || p2Conflict) {
      // Duplicate player on multiple tables: unassign this pending match
      newMatches[m.id] = { ...m, tableId: undefined, status: 'pending' };
      if (m.tableId && newTables[m.tableId]?.currentMatchId === m.id) {
        newTables[m.tableId] = { ...newTables[m.tableId], status: 'free', currentMatchId: undefined };
      }
    } else {
      if (m.player1Id) playerSeen.add(m.player1Id);
      if (m.player2Id) playerSeen.add(m.player2Id);
    }
  });

  // Rule C: Auto-heal any ongoing tournament match stuck in 'playing' without a valid table
  const tablePointedMatchIds = new Set(
    Object.values(newTables)
      .filter(t => t.currentMatchId)
      .map(t => t.currentMatchId as string)
  );
  Object.keys(newMatches).forEach(mId => {
    const m = newMatches[mId];
    if (
      m &&
      m.tournamentId &&
      workingTournaments[m.tournamentId]?.status === 'ongoing' &&
      m.status === 'playing' &&
      (!m.tableId || !newTables[m.tableId]) &&
      !tablePointedMatchIds.has(m.id)
    ) {
      newMatches[mId] = { ...m, status: 'pending', tableId: undefined };
    }
  });

  // =========================================================================
  // 2. DISPATCH READY MATCHES TO FREE TABLES
  // =========================================================================
  const targetTournaments = tournamentId
    ? [workingTournaments[tournamentId]].filter(Boolean)
    : Object.values(workingTournaments).filter(t => t && t.status === 'ongoing');

  for (const tournament of targetTournaments) {
    if (!tournament.settings?.tableIds || tournament.settings.tableIds.length === 0) continue;

    const tournamentTableIds = tournament.settings.tableIds;

    // Detach any foreign or obsolete matches not belonging to this tournament from tournament tables
    tournamentTableIds.forEach(tId => {
      const t = newTables[tId];
      if (!t) return;
      if (t.currentMatchId) {
        const curM = newMatches[t.currentMatchId];
        if (!curM || curM.tournamentId !== tournament.id) {
          if (curM) {
            newMatches[curM.id] = { ...curM, tableId: undefined, status: curM.status === 'playing' ? 'finished' : curM.status };
          }
          newTables[tId] = { ...t, status: 'free', currentMatchId: undefined };
        }
      }
      Object.values(newMatches).forEach(m => {
        if (m.tableId === tId && m.tournamentId !== tournament.id) {
          newMatches[m.id] = { ...m, tableId: undefined, status: m.status === 'playing' ? 'finished' : m.status };
        }
      });
    });

    // Available tables that are truly free (no match assigned to tableId and no active currentMatchId)
    const availableTables = tournamentTableIds
      .map(tId => newTables[tId])
      .filter(t => {
        if (!t) return false;
        if (t.status === 'occupied' && t.currentMatchId && newMatches[t.currentMatchId]?.status !== 'finished') return false;
        const hasAssignedMatch = Object.values(newMatches).some(m => m.tournamentId === tournament.id && m.tableId === t.id && m.status !== 'finished');
        return !hasAssignedMatch;
      })
      .sort((a, b) => a.number - b.number);

    if (availableTables.length === 0) continue;

    const isPlayerBusy = (playerId: string) => {
      if (!playerId) return false;
      return Object.values(newMatches).some(m => {
        if (m.status === 'finished') return false;
        const hasTable = Boolean(m.tableId) || Object.values(newTables).some(t => t.currentMatchId === m.id && t.status !== 'free');
        return hasTable && (m.player1Id === playerId || m.player2Id === playerId);
      });
    };

    // Contexte complet de programmation (enjeux, éliminations, équité des matchs joués, repos)
    const scheduleContext = computeTournamentScheduleContext(
      tournament,
      newMatches,
      players,
      newTables
    );

    for (const table of availableTables) {
      // Find all ready pending matches whose players are not busy
      const eligibleMatchIds = tournament.matches.filter(id => {
        const m = newMatches[id];
        if (!m) return false;
        // CRITICAL: MUST be pending and NOT already assigned to any table
        if (m.status !== 'pending' || m.tableId) return false;
        // MUST have both players defined
        if (!m.player1Id || !m.player2Id) return false;

        const isFinalStageActive = Boolean(tournament.finalStageLaunched || tournament.settings?.finalStageLaunched);
        // If final stage launched, do not dispatch unplayed qualif matches
        if (isFinalStageActive && !isFinalStageMatch(m)) return false;
        // If tournament has qualifications and final stage not launched, do not dispatch final stage matches
        if (!isFinalStageActive && isFinalStageMatch(m) && tournament.format !== 'direct_ko') return false;
        return (
          !isPlayerBusy(m.player1Id) &&
          !isPlayerBusy(m.player2Id)
        );
      }).sort((a, b) => {
        return compareMatchesForScheduling(newMatches[a], newMatches[b], scheduleContext);
      });

      if (eligibleMatchIds.length > 0) {
        const nextMatchId = eligibleMatchIds[0];

        // Ensure no other match points to this table
        Object.values(newMatches).forEach(m => {
          if (m.tableId === table.id && m.id !== nextMatchId) {
            newMatches[m.id] = { ...m, tableId: undefined };
          }
        });

        newMatches[nextMatchId] = {
          ...newMatches[nextMatchId],
          tableId: table.id,
          status: 'pending'
        };
        newTables[table.id] = {
          ...table,
          status: 'occupied',
          currentMatchId: nextMatchId
        };
      }
    }
  }

  const tablesChanged =
    Object.keys(newTables).length !== Object.keys(tables).length ||
    Object.keys(newTables).some(k => newTables[k] !== tables[k]);
  const matchesChanged =
    Object.keys(newMatches).length !== Object.keys(matches).length ||
    Object.keys(newMatches).some(k => newMatches[k] !== matches[k]);

  return {
    tables: tablesChanged ? newTables : tables,
    matches: matchesChanged ? newMatches : matches,
    tournaments: bracketHealing.tournamentsUpdated ? workingTournaments : tournaments
  };
};

const initialClub = getInitialClub();
const initialCache = getClubCachedState(initialClub.id);

export const useStore = create<AppState>((set, get) => ({
  currentClub: initialClub,
  currentUser: getSavedCurrentUser(initialClub.id),
  isAdminActive: false,
  canUndoLastFinish: false,
  players: initialCache.players,
  tables: initialCache.tables,
  matches: initialCache.matches,
  tournaments: initialCache.tournaments,
  activeMatchId: null,

  setCurrentUser: (playerId) => {
    const clubId = get().currentClub.id;
    const cleanId = playerId || '';
    if (typeof window !== 'undefined') {
      try {
        if (cleanId) {
          localStorage.setItem(`mcb_current_user_${clubId}`, cleanId);
        } else {
          localStorage.removeItem(`mcb_current_user_${clubId}`);
        }
      } catch {}
    }
    set({ currentUser: cleanId });
  },

  setAdminActive: (active) => {
    set({ isAdminActive: Boolean(active) });
  },

  setClub: (updated) => {
    set((state) => {
      const sanitizedId = updated.id !== undefined ? sanitizeClubId(updated.id) : state.currentClub.id;
      const nextClub = { ...state.currentClub, ...updated, id: sanitizedId };
      const clubChanged = nextClub.id !== state.currentClub.id;
      if (typeof window !== 'undefined') {
        localStorage.setItem('mb_current_club_id', nextClub.id);
        localStorage.setItem(`mb_club_name_${nextClub.id}`, nextClub.name);
        if (nextClub.logoUrl) {
          localStorage.setItem(`mb_club_logo_${nextClub.id}`, nextClub.logoUrl);
        }
        const url = new URL(window.location.href);
        if (url.searchParams.get('club') !== nextClub.id) {
          url.searchParams.set('club', nextClub.id);
          window.history.replaceState({}, '', url.toString());
        }
      }
      if (clubChanged) {
        lastFinishSnapshot = null;
        const nextCache = getClubCachedState(nextClub.id);
        return {
          currentClub: nextClub,
          currentUser: getSavedCurrentUser(nextClub.id),
          activeMatchId: null,
          canUndoLastFinish: false,
          players: nextCache.players,
          tables: nextCache.tables,
          matches: nextCache.matches,
          tournaments: nextCache.tournaments
        };
      }
      return { currentClub: nextClub };
    });
  },

  addPlayer: (name, level, photoUrl, clubName, clubLogoUrl) => {
    const id = `p_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const defaultStats = createDefaultPlayerStats();
    if (clubName) defaultStats.clubName = clubName;
    if (clubLogoUrl) defaultStats.clubLogoUrl = clubLogoUrl;
    const finalAvatar = photoUrl || generateFigurineSvg(id, name);
    set((state) => ({
      players: {
        ...state.players,
        [id]: {
          id,
          clubId: state.currentClub.id,
          name,
          level,
          avatarUrl: finalAvatar,
          ...(clubName ? { clubName } : {}),
          ...(clubLogoUrl ? { clubLogoUrl } : {}),
          stats: defaultStats
        }
      }
    }));
    return id;
  },

  updatePlayer: (id, name, level, photoUrl, clubName, clubLogoUrl) => {
    set((state) => {
      const player = state.players[id];
      if (!player) return state;
      const nextClubName = clubName !== undefined ? (clubName || undefined) : player.clubName;
      const nextClubLogo = clubLogoUrl !== undefined ? (clubLogoUrl || undefined) : player.clubLogoUrl;
      const nextStats = {
        ...player.stats,
        clubName: nextClubName,
        clubLogoUrl: nextClubLogo
      };
      const isExistingPravatar = player.avatarUrl?.includes('pravatar.cc');
      const finalAvatar = photoUrl
        || ((!isExistingPravatar && isCustomPlayerPhoto(player.avatarUrl))
          ? player.avatarUrl
          : generateFigurineSvg(id, name));
      return {
        players: {
          ...state.players,
          [id]: {
            ...player,
            name,
            level,
            avatarUrl: finalAvatar,
            clubName: nextClubName,
            clubLogoUrl: nextClubLogo,
            stats: nextStats
          }
        }
      };
    });
  },

  startCustomLiveMatch: ({ tableId = 'live', player1Id, player2Id, targetSets, durationMinutes = 0, handicapP1 = 0, handicapP2 = 0 }) => {
    const cleanTarget = Math.max(1, targetSets);
    const cleanDuration = Math.max(0, Math.round(durationMinutes || 0));
    const matchId = `m_live_${cleanTarget}_${cleanDuration}_${Date.now()}`;
    set((state) => {
      const table = state.tables[tableId];
      let savedStream: string | undefined = table?.liveStreamUrl;
      if (!savedStream && typeof window !== 'undefined') {
        try {
          const storageKey = `mb_live_streams_${state.currentClub.id}`;
          const existing = JSON.parse(localStorage.getItem(storageKey) || '{}');
          savedStream = existing[tableId];
        } catch {}
      }

      const updatedMatches = { ...state.matches };
      // Detach any non-finished match currently assigned to this live channel / table
      Object.values(updatedMatches).forEach(m => {
        if (m.tableId === tableId && m.status !== 'finished') {
          updatedMatches[m.id] = {
            ...m,
            tableId: undefined,
            status: m.status === 'playing' ? 'finished' : m.status
          };
        }
      });

      const newMatch: Match = {
        id: matchId,
        clubId: state.currentClub.id,
        tableId,
        player1Id,
        player2Id,
        targetSets: cleanTarget,
        durationMinutes: cleanDuration > 0 ? cleanDuration : undefined,
        score1: Math.max(0, handicapP1),
        score2: Math.max(0, handicapP2),
        handicapP1: handicapP1 > 0 ? handicapP1 : undefined,
        handicapP2: handicapP2 > 0 ? handicapP2 : undefined,
        status: 'playing',
        startTime: Date.now(),
        liveStreamUrl: savedStream
      };
      updatedMatches[matchId] = newMatch;

      if (!table) {
        return {
          matches: updatedMatches
        };
      }

      return {
        matches: updatedMatches,
        tables: {
          ...state.tables,
          [tableId]: {
            ...table,
            status: 'occupied',
            currentMatchId: matchId
          }
        }
      };
    });
    return matchId;
  },

  updateMatchDuration: (matchId, durationMinutes, resetStartTime = false) => {
    const cleanDuration = Math.max(0, Math.round(durationMinutes || 0));
    set((state) => {
      const m = state.matches[matchId];
      if (!m) return state;
      return {
        matches: {
          ...state.matches,
          [matchId]: {
            ...m,
            durationMinutes: cleanDuration,
            ...(resetStartTime ? { startTime: Date.now() } : {})
          }
        }
      };
    });
  },

  deletePlayer: (id) => {
    const clubId = get().currentClub.id;
    let q = supabase.from('tournoi2_players').delete().eq('id', id);
    if (clubColumnAvailable && clubId) {
      q = q.eq('club_id', clubId);
    }
    q.then(logSupabaseError(`delete player ${id}`));
    set((state) => {
      const newPlayers = { ...state.players };
      delete newPlayers[id];
      return { players: newPlayers };
    });
  },

  createTournament: (name, format, settings, rawParticipants) => {
    const participants = Array.from(
      new Set((rawParticipants || []).filter(pId => Boolean(pId && get().players[pId]?.name)))
    );
    const tourId = `tour_${Date.now()}`;
    const newMatches: Record<string, Match> = {};
    const matchIds: string[] = [];

    const qualifNbSetsMixed = settings?.qualifNbSetsMixed || settings?.qualifNbSets || 1;
    const finalNbSetsMixed = settings?.finalNbSetsMixed || settings?.finalNbSets || 3;

    const maxAllowedQualifHandicap = getMaxAllowedQualifHandicap(
      qualifNbSetsMixed,
      settings?.qualifIsWinningSets ?? true
    );
    const maxAllowedFinalHandicap = getMaxAllowedFinalHandicap(
      finalNbSetsMixed,
      settings?.finalIsWinningSets ?? true
    );

    const rawQualifHandicap = settings?.qualifHandicapAmateurSets !== undefined
      ? settings.qualifHandicapAmateurSets
      : (settings?.handicapAmateurSets || 0);

    const rawFinalHandicap = settings?.finalHandicapAmateurSets !== undefined
      ? settings.finalHandicapAmateurSets
      : (settings?.handicapAmateurSets || 0);

    const cleanQualifHandicap = Math.min(rawQualifHandicap, maxAllowedQualifHandicap);
    const cleanFinalHandicap = Math.min(rawFinalHandicap, maxAllowedFinalHandicap);

    const grandFinalMixed = settings?.grandFinalNbSetsMixed || settings?.grandFinalNbSets || finalNbSetsMixed;
    const maxAllowedGrandFinalHandicap = getMaxAllowedFinalHandicap(
      grandFinalMixed,
      settings?.grandFinalIsWinningSets ?? settings?.finalIsWinningSets ?? true
    );
    const rawGrandFinalH = settings?.grandFinalHandicapAmateurSets !== undefined
      ? settings.grandFinalHandicapAmateurSets
      : cleanFinalHandicap;
    const cleanGrandFinalH = Math.min(rawGrandFinalH, maxAllowedGrandFinalHandicap);

    const thirdPlaceMixed = settings?.thirdPlaceNbSetsMixed || settings?.thirdPlaceNbSets || finalNbSetsMixed;
    const maxAllowedThirdPlaceHandicap = getMaxAllowedFinalHandicap(
      thirdPlaceMixed,
      settings?.thirdPlaceIsWinningSets ?? settings?.finalIsWinningSets ?? true
    );
    const rawThirdPlaceH = settings?.thirdPlaceHandicapAmateurSets !== undefined
      ? settings.thirdPlaceHandicapAmateurSets
      : cleanFinalHandicap;
    const cleanThirdPlaceH = Math.min(rawThirdPlaceH, maxAllowedThirdPlaceHandicap);

    const isDirectTreeFormat = format === 'direct_ko' || format === 'double_ko_bracket';
    const cleanQualifNbQualifiers = (!isDirectTreeFormat && participants.length >= 3)
      ? Math.max(2, Math.min(participants.length - 1, settings?.qualifNbQualifiers || 2))
      : (settings?.qualifNbQualifiers || 2);

    const cleanSettings: TournamentSettings = {
      ...settings,
      qualifNbSets: settings?.qualifNbSets || qualifNbSetsMixed,
      qualifNbSetsAmateur: settings?.qualifNbSetsAmateur || settings?.qualifNbSets || 1,
      qualifNbSetsPrestige: settings?.qualifNbSetsPrestige || settings?.qualifNbSets || 1,
      qualifNbSetsMixed: qualifNbSetsMixed,
      finalNbSets: settings?.finalNbSets || finalNbSetsMixed,
      finalNbSetsAmateur: settings?.finalNbSetsAmateur || settings?.finalNbSets || 3,
      finalNbSetsPrestige: settings?.finalNbSetsPrestige || settings?.finalNbSets || 3,
      finalNbSetsMixed: finalNbSetsMixed,
      qualifNbQualifiers: cleanQualifNbQualifiers,
      qualifNbPoules: settings?.qualifNbPoules ? Math.max(1, settings.qualifNbPoules) : 1,
      poolsDistribution: settings?.poolsDistribution,
      qualifHandicapAmateurSets: cleanQualifHandicap,
      finalHandicapAmateurSets: cleanFinalHandicap,
      handicapAmateurSets: cleanFinalHandicap,

      grandFinalCustom: Boolean(settings?.grandFinalCustom),
      grandFinalIsWinningSets: settings?.grandFinalIsWinningSets ?? (settings?.finalIsWinningSets ?? true),
      grandFinalNbSets: grandFinalMixed,
      grandFinalNbSetsAmateur: settings?.grandFinalNbSetsAmateur || settings?.finalNbSetsAmateur || 3,
      grandFinalNbSetsPrestige: settings?.grandFinalNbSetsPrestige || settings?.finalNbSetsPrestige || 3,
      grandFinalNbSetsMixed: grandFinalMixed,
      grandFinalHandicapAmateurSets: cleanGrandFinalH,

      thirdPlaceCustom: Boolean(settings?.thirdPlaceCustom),
      thirdPlaceIsWinningSets: settings?.thirdPlaceIsWinningSets ?? (settings?.finalIsWinningSets ?? true),
      thirdPlaceNbSets: thirdPlaceMixed,
      thirdPlaceNbSetsAmateur: settings?.thirdPlaceNbSetsAmateur || settings?.finalNbSetsAmateur || 3,
      thirdPlaceNbSetsPrestige: settings?.thirdPlaceNbSetsPrestige || settings?.finalNbSetsPrestige || 3,
      thirdPlaceNbSetsMixed: thirdPlaceMixed,
      thirdPlaceHandicapAmateurSets: cleanThirdPlaceH
    };

    if (format === 'double_ko_bracket') {
      // Arbre Double KO officiel (Winner Bracket + Loser Bracket + Grande Finale)
      const { newMatches: dkoMatches, newMatchIds } = buildDoubleKOBracketMatches({
        tournamentId: tourId,
        clubId: get().currentClub.id,
        participants,
        finalNbSets: cleanSettings.finalNbSets,
        finalIsWinningSets: cleanSettings.finalIsWinningSets,
        handicapAmateurSets: cleanFinalHandicap,
        players: get().players,
        tournamentSettings: cleanSettings
      });
      Object.assign(newMatches, dkoMatches);
      matchIds.push(...newMatchIds);
    } else if (format === 'direct_ko') {
      // Arbre à élimination directe immédiat (de 2 à 128 joueurs)
      const { newMatches: bracketMatches, newMatchIds } = buildBracketMatches({
        tournamentId: tourId,
        clubId: get().currentClub.id,
        qualifiers: participants,
        handicapAmateurSets: cleanFinalHandicap,
        finalNbSets: cleanSettings.finalNbSets,
        finalIsWinningSets: cleanSettings.finalIsWinningSets,
        hasThirdPlaceMatch: cleanSettings.hasThirdPlaceMatch ?? true,
        players: get().players,
        tournamentSettings: cleanSettings
      });
      Object.assign(newMatches, bracketMatches);
      matchIds.push(...newMatchIds);
    } else {
      // Qualifications en Poule / Round Robin
      const nbPoules = Math.max(1, cleanSettings.qualifNbPoules || 1);
      const isMultiPool = (format === 'cartesien' || format === 'robin') && nbPoules > 1;
      const playersState = get().players;

      if (isMultiPool) {
        const poolLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
        let poolsDistribution: Record<string, string[]> = {};

        // Vérifier si une répartition manuelle valide a été fournie par l'utilisateur
        const hasValidCustom = cleanSettings.poolsDistribution &&
          Object.keys(cleanSettings.poolsDistribution).length === nbPoules &&
          participants.every(pId => Object.values(cleanSettings.poolsDistribution!).some(list => list.includes(pId)));

        if (hasValidCustom) {
          poolsDistribution = cleanSettings.poolsDistribution!;
        } else {
          for (let p = 0; p < nbPoules; p++) {
            const pName = `Poule ${poolLetters[p] || (p + 1)}`;
            poolsDistribution[pName] = [];
          }

          // Répartition aléatoire et équilibrée (Fisher-Yates)
          const shuffled = shuffleArray(participants);
          shuffled.forEach((pId, idx) => {
            const pIdx = idx % nbPoules;
            const pName = `Poule ${poolLetters[pIdx] || (pIdx + 1)}`;
            poolsDistribution[pName].push(pId);
          });
        }

        cleanSettings.poolsDistribution = poolsDistribution;
        cleanSettings.qualifNbPoules = nbPoules;

        // Génération des matchs par poule
        Object.entries(poolsDistribution).forEach(([pName, pList], pIdx) => {
          for (let i = 0; i < pList.length; i++) {
            for (let j = i + 1; j < pList.length; j++) {
              const matchId = `m_${Date.now()}_p${pIdx}_${i}_${j}`;
              const p1 = playersState[pList[i]];
              const p2 = playersState[pList[j]];
              const targetSets = resolveDuelTargetSets(p1?.level, p2?.level, cleanSettings, false);
              const maxQualifHandicap = Math.max(0, targetSets - 1);
              const { h1, h2 } = getMatchHandicap(p1?.level, p2?.level, cleanQualifHandicap, maxQualifHandicap);

              newMatches[matchId] = {
                id: matchId,
                clubId: get().currentClub.id,
                player1Id: pList[i],
                player2Id: pList[j],
                targetSets,
                score1: h1,
                score2: h2,
                handicapP1: h1 > 0 ? h1 : undefined,
                handicapP2: h2 > 0 ? h2 : undefined,
                status: 'pending',
                startTime: Date.now(),
                tournamentId: tourId,
                stage: 'qualif',
                poolName: pName,
                poolIndex: pIdx
              };
              matchIds.push(matchId);
            }
          }
        });
        const shuffledIds = shuffleArray(matchIds);
        matchIds.splice(0, matchIds.length, ...shuffledIds);
      } else {
        cleanSettings.qualifNbPoules = 1;
        const shuffled = shuffleArray(participants);

        for (let i = 0; i < shuffled.length; i++) {
          for (let j = i + 1; j < shuffled.length; j++) {
            const matchId = `m_${Date.now()}_${i}_${j}`;
            const p1 = playersState[shuffled[i]];
            const p2 = playersState[shuffled[j]];
            const targetSets = resolveDuelTargetSets(p1?.level, p2?.level, cleanSettings, false);
            const maxQualifHandicap = Math.max(0, targetSets - 1);
            const { h1, h2 } = getMatchHandicap(p1?.level, p2?.level, cleanQualifHandicap, maxQualifHandicap);

            newMatches[matchId] = {
              id: matchId,
              clubId: get().currentClub.id,
              player1Id: shuffled[i],
              player2Id: shuffled[j],
              targetSets,
              score1: h1,
              score2: h2,
              handicapP1: h1 > 0 ? h1 : undefined,
              handicapP2: h2 > 0 ? h2 : undefined,
              status: 'pending',
              startTime: Date.now(),
              tournamentId: tourId,
              stage: 'qualif'
            };
            matchIds.push(matchId);
          }
        }
        // Shuffle the matches so the initial queue isn't completely sequential for one player (Fisher-Yates)
        const shuffledIds = shuffleArray(matchIds);
        matchIds.splice(0, matchIds.length, ...shuffledIds);
      }
    }

    set((state) => {
      // 1. Mark any previous ongoing tournaments as finished
      const allTournaments = { ...state.tournaments };
      Object.keys(allTournaments).forEach(tId => {
        if (allTournaments[tId].status === 'ongoing') {
          allTournaments[tId] = { ...allTournaments[tId], status: 'finished' as const };
        }
      });
      allTournaments[tourId] = {
        id: tourId,
        clubId: state.currentClub.id,
        name,
        format,
        status: 'ongoing' as const,
        participants,
        settings: {
          ...cleanSettings,
          finalStageLaunched: (format === 'direct_ko' || format === 'double_ko_bracket') ? true : undefined
        },
        matches: matchIds,
        finalStageLaunched: (format === 'direct_ko' || format === 'double_ko_bracket') ? true : undefined
      };

      // 2. Detach ANY old match from any table and finish any lingering playing match
      const allMatches = { ...state.matches };
      Object.keys(allMatches).forEach(mId => {
        const m = allMatches[mId];
        if (m.tournamentId !== tourId && m.tableId) {
          allMatches[mId] = {
            ...m,
            tableId: undefined,
            status: m.status === 'playing' ? 'finished' : m.status
          };
        }
      });
      // Add the new tournament matches
      Object.assign(allMatches, newMatches);

      // 3. Clear tables selected for tournament (and club tables)
      const clearedTables = { ...state.tables };
      Object.values(clearedTables).forEach(t => {
        clearedTables[t.id] = { ...t, status: 'free' as const, currentMatchId: undefined };
      });

      // 4. Dispatch new matches onto clean tables
      const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } = dispatchTournamentMatches(
        clearedTables,
        allMatches,
        allTournaments,
        tourId,
        state.players
      );

      return {
        tables: dispatchedTables,
        matches: dispatchedMatches,
        tournaments: dispatchedTournaments
      };
    });
  },

  startTournamentMatch: (matchId, asCurrentUser = true) => {
    set((state) => {
      const match = state.matches[matchId];
      if (!match || match.status === 'finished') return state;
      
      const effectiveTableId = match.tableId || Object.values(state.tables).find(t => t.currentMatchId === matchId)?.id;
      if (!effectiveTableId) return state; // Should have a table assigned
      
      const startTime = match.status === 'playing' ? match.startTime : Date.now();

      // Direct push for match start
      supabase.from('tournoi2_matches').upsert({
        id: matchId,
        table_id: effectiveTableId,
        player1_id: match.player1Id || '',
        player2_id: match.player2Id || '',
        score1: match.score1,
        score2: match.score2,
        status: 'playing',
        start_time: startTime,
        end_time: null,
        winner_id: null,
        tournament_id: match.tournamentId || null,
        ...(clubColumnAvailable ? { club_id: match.clubId || state.currentClub.id } : {})
      }).then(logSupabaseError(`start match ${matchId}`));

      if (state.tables[effectiveTableId]) {
        supabase.from('tournoi2_tables').upsert({
          id: effectiveTableId,
          number: state.tables[effectiveTableId]?.number,
          name: state.tables[effectiveTableId]?.name,
          status: 'occupied',
          current_match_id: matchId,
          x: state.tables[effectiveTableId]?.x || null,
          y: state.tables[effectiveTableId]?.y || null,
          ...(clubColumnAvailable ? { club_id: state.tables[effectiveTableId]?.clubId || state.currentClub.id } : {})
        }).then(logSupabaseError(`start match table ${effectiveTableId}`));
      }
      
      return {
        matches: { 
          ...state.matches, 
          [matchId]: { ...match, tableId: effectiveTableId, status: 'playing', startTime } 
        },
        tables: state.tables[effectiveTableId] ? {
          ...state.tables,
          [effectiveTableId]: {
            ...state.tables[effectiveTableId],
            status: 'occupied',
            currentMatchId: matchId
          }
        } : state.tables,
        ...(asCurrentUser ? { activeMatchId: matchId } : {})
      };
    });
  },

  updateScore: (playerId, delta) => {
    const { activeMatchId, matches, tournaments, players, currentClub } = get();
    if (!activeMatchId) return;
    const match = matches[activeMatchId];
    if (!match) return;

    const isPlayer1 = match.player1Id === playerId;
    const targetScore1 = isPlayer1 ? match.score1 + delta : match.score1;
    const targetScore2 = !isPlayer1 ? match.score2 + delta : match.score2;

    const tour = match.tournamentId ? tournaments[match.tournamentId] : undefined;
    const rules = getMatchScoringRules(match, tour, players);
    const clamped = clampMatchScores(
      targetScore1,
      targetScore2,
      match.score1,
      match.score2,
      rules,
      match.player1Id,
      match.player2Id
    );

    const updatedM = {
      ...match,
      score1: clamped.score1,
      score2: clamped.score2,
      winnerId: clamped.winnerId || match.winnerId
    };

    supabase.from('tournoi2_matches').upsert({
      id: updatedM.id,
      table_id: updatedM.tableId || null,
      player1_id: updatedM.player1Id || '',
      player2_id: updatedM.player2Id || '',
      score1: updatedM.score1,
      score2: updatedM.score2,
      status: updatedM.status,
      start_time: updatedM.startTime || Date.now(),
      end_time: updatedM.endTime || null,
      winner_id: updatedM.winnerId || null,
      tournament_id: updatedM.tournamentId || null,
      ...(clubColumnAvailable ? { club_id: updatedM.clubId || currentClub.id } : {})
    }).then(logSupabaseError(`updateScore ${updatedM.id}`));

    set((state) => ({
      matches: {
        ...state.matches,
        [activeMatchId]: updatedM
      }
    }));
  },

  postponeMatch: (matchId, replacementMatchId) => {
    set((state) => {
      const match = state.matches[matchId];
      if (!match || match.status === 'finished') return state;

      // Find the effective table id this match was assigned to
      const tableId = match.tableId || Object.values(state.tables).find(t => t.currentMatchId === matchId)?.id;
      if (!tableId) return state;

      const newMatches = { ...state.matches };
      const newTables = { ...state.tables };

      // 1. Unassign the postponed match and send it to the end of tournament queue
      newMatches[matchId] = { ...match, tableId: undefined, status: 'pending' };

      let newTournaments = state.tournaments;
      if (match.tournamentId && state.tournaments[match.tournamentId]) {
        const tournament = state.tournaments[match.tournamentId];
        newTournaments = {
          ...state.tournaments,
          [match.tournamentId]: {
            ...tournament,
            matches: [...tournament.matches.filter(id => id !== matchId), matchId]
          }
        };
      }

      // 2. Clear ANY match that was pointing to this tableId
      Object.values(newMatches).forEach(m => {
        if (m.tableId === tableId && m.id !== replacementMatchId && m.status !== 'finished') {
          newMatches[m.id] = { ...m, tableId: undefined, status: 'pending' };
        }
      });

      // 3. CASE A: A specific replacement match was chosen
      if (replacementMatchId && newMatches[replacementMatchId]) {
        const repMatch = newMatches[replacementMatchId];

        // Check if either player of replacement match is busy on ANOTHER table
        const isPlayerBusyOnOtherTable = (pId: string) => {
          if (!pId) return false;
          return Object.values(newMatches).some(m => {
            if (m.id === replacementMatchId || m.id === matchId || m.status === 'finished') return false;
            const assignedTable = m.tableId || Object.values(newTables).find(t => t.currentMatchId === m.id)?.id;
            return Boolean(assignedTable) && assignedTable !== tableId && (m.player1Id === pId || m.player2Id === pId);
          });
        };

        if (isPlayerBusyOnOtherTable(repMatch.player1Id) || isPlayerBusyOnOtherTable(repMatch.player2Id)) {
          // Cannot replace with this match because player is on another table. Fall back to auto-rotation
          newTables[tableId] = { ...newTables[tableId], status: 'free', currentMatchId: undefined };
          const { tables: dTables, matches: dMatches, tournaments: dTournaments } = dispatchTournamentMatches(
            newTables,
            newMatches,
            newTournaments,
            match.tournamentId,
            state.players
          );
          return { tables: dTables, matches: dMatches, tournaments: dTournaments };
        }

        // If replacement match had another table, free it
        if (repMatch.tableId && repMatch.tableId !== tableId) {
          const oldT = newTables[repMatch.tableId];
          if (oldT && oldT.currentMatchId === replacementMatchId) {
            newTables[repMatch.tableId] = { ...oldT, status: 'free', currentMatchId: undefined };
          }
        }

        // Assign replacement match to tableId
        newMatches[replacementMatchId] = {
          ...repMatch,
          tableId: tableId,
          status: 'pending'
        };

        newTables[tableId] = {
          ...newTables[tableId],
          status: 'occupied',
          currentMatchId: replacementMatchId
        };

        return { matches: newMatches, tables: newTables, tournaments: newTournaments };
      }

      // 4. CASE B: Automatic rotation (no replacement selected)
      newTables[tableId] = { ...newTables[tableId], status: 'free', currentMatchId: undefined };
      const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } = dispatchTournamentMatches(
        newTables,
        newMatches,
        newTournaments,
        match.tournamentId,
        state.players
      );

      return { matches: dispatchedMatches, tables: dispatchedTables, tournaments: dispatchedTournaments };
    });
  },

  updateMatchScore: (matchId, score1, score2) => {
    set((state) => {
      const match = state.matches[matchId];
      if (!match) return state;

      const tour = match.tournamentId ? state.tournaments[match.tournamentId] : undefined;
      const rules = getMatchScoringRules(match, tour, state.players);
      const clamped = clampMatchScores(
        score1,
        score2,
        match.score1,
        match.score2,
        rules,
        match.player1Id,
        match.player2Id
      );

      return {
        matches: {
          ...state.matches,
          [matchId]: {
            ...match,
            score1: clamped.score1,
            score2: clamped.score2,
            winnerId: clamped.winnerId || match.winnerId
          }
        }
      };
    });
  },

  updateFinishedMatchScore: (matchId, score1, score2) => {
    set((state) => {
      const match = state.matches[matchId];
      if (!match) return state;

      const tour = match.tournamentId ? state.tournaments[match.tournamentId] : undefined;
      const rules = getMatchScoringRules(match, tour, state.players);
      const clamped = clampMatchScores(
        score1,
        score2,
        match.score1,
        match.score2,
        rules,
        match.player1Id,
        match.player2Id
      );

      const s1 = clamped.score1;
      const s2 = clamped.score2;
      const newWinnerId = clamped.winnerId || (s1 > s2 ? match.player1Id : (s2 > s1 ? match.player2Id : undefined));

      const newMatches = {
        ...state.matches,
        [matchId]: {
          ...match,
          score1: s1,
          score2: s2,
          winnerId: newWinnerId,
          status: 'finished' as const,
          tableId: undefined
        }
      };

      // Advance/update winner in next bracket match if defined
      if (match.nextMatchId && newMatches[match.nextMatchId]) {
        let nextM = newMatches[match.nextMatchId];
        if (match.bracketPosition !== undefined) {
          if (match.bracketPosition % 2 === 0) {
            nextM = { ...nextM, player1Id: newWinnerId || '' };
          } else {
            nextM = { ...nextM, player2Id: newWinnerId || '' };
          }
        } else {
          if (nextM.player1Id === match.winnerId || !nextM.player1Id) {
            nextM = { ...nextM, player1Id: newWinnerId || '' };
          } else if (nextM.player2Id === match.winnerId || !nextM.player2Id) {
            nextM = { ...nextM, player2Id: newWinnerId || '' };
          }
        }

        // If next match now has both players and hasn't started, apply handicap and target sets
        if (nextM.player1Id && nextM.player2Id && nextM.status === 'pending') {
          const tour = match.tournamentId ? state.tournaments[match.tournamentId] : null;
          const nextStage = nextM.stage || (nextM.id.includes('_final_') ? 'final' : undefined);
          const { handicap: finalH } = getPhaseRules(tour?.settings, nextStage);
          const p1Level = state.players[nextM.player1Id]?.level;
          const p2Level = state.players[nextM.player2Id]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour?.settings, true, nextStage);
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(
            p1Level,
            p2Level,
            finalH,
            maxH
          );
          nextM = {
            ...nextM,
            targetSets,
            score1: h1,
            score2: h2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
        }

        newMatches[match.nextMatchId] = nextM;
      }

      // Progression du perdant vers la Petite Finale si présente (hors Double KO)
      if (
        match.stage === 'semi' &&
        match.tournamentId &&
        !match.bracketType &&
        state.tournaments[match.tournamentId]?.format !== 'double_ko_bracket'
      ) {
        const loserId = (newWinnerId === match.player1Id) ? match.player2Id : match.player1Id;
        const tourMatches = Object.values(newMatches).filter(m => m.tournamentId === match.tournamentId);
        const thirdPlaceMatch = tourMatches.find(m => m.stage === 'third_place' || m.id.includes('_third_place_'));
        if (loserId && thirdPlaceMatch && newMatches[thirdPlaceMatch.id]) {
          let tpM = newMatches[thirdPlaceMatch.id];
          if (match.bracketPosition === 0) {
            tpM = { ...tpM, player1Id: loserId };
          } else {
            tpM = { ...tpM, player2Id: loserId };
          }
          if (tpM.player1Id && tpM.player2Id && tpM.status === 'pending') {
            const tour = state.tournaments[match.tournamentId];
            const { handicap: finalH } = getPhaseRules(tour?.settings, 'third_place');
            const p1Level = state.players[tpM.player1Id]?.level;
            const p2Level = state.players[tpM.player2Id]?.level;
            const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour?.settings, true, 'third_place');
            const maxH = Math.max(0, targetSets - 1);
            const { h1, h2 } = getMatchHandicap(
              p1Level,
              p2Level,
              finalH,
              maxH
            );
            tpM = {
              ...tpM,
              targetSets,
              score1: h1,
              score2: h2,
              handicapP1: h1 > 0 ? h1 : undefined,
              handicapP2: h2 > 0 ? h2 : undefined
            };
          }
          newMatches[thirdPlaceMatch.id] = tpM;
        }
      }

      // Progression du perdant vers le Losers Bracket (Double KO)
      if (match.loserMatchId && newMatches[match.loserMatchId]) {
        const loserId = (newWinnerId === match.player1Id) ? match.player2Id : match.player1Id;
        let loserM = newMatches[match.loserMatchId];
        if (match.bracketPosition !== undefined && match.bracketType === 'winner' && match.stage !== 'semi') {
          if (match.bracketPosition % 2 === 0) {
            loserM = { ...loserM, player1Id: loserId || '' };
          } else {
            loserM = { ...loserM, player2Id: loserId || '' };
          }
        } else {
          if (!loserM.player1Id || loserM.player1Id === loserId) {
            loserM = { ...loserM, player1Id: loserId || '' };
          } else if (!loserM.player2Id || loserM.player2Id === loserId) {
            loserM = { ...loserM, player2Id: loserId || '' };
          }
        }

        if (loserM.player1Id && loserM.player2Id && loserM.status === 'pending') {
          const tour = match.tournamentId ? state.tournaments[match.tournamentId] : null;
          const { handicap: finalH } = getPhaseRules(tour?.settings, loserM.stage);
          const p1Level = state.players[loserM.player1Id]?.level;
          const p2Level = state.players[loserM.player2Id]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour?.settings, true, loserM.stage);
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(p1Level, p2Level, finalH, maxH);
          loserM = {
            ...loserM,
            targetSets,
            score1: h1,
            score2: h2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
        }
        newMatches[match.loserMatchId] = loserM;
      }

      const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } = dispatchTournamentMatches(
        state.tables,
        newMatches,
        state.tournaments,
        match.tournamentId,
        state.players
      );

      const updatedPlayers = computeAllPlayersStats(state.players, dispatchedMatches, dispatchedTournaments);
      return {
        matches: dispatchedMatches,
        tables: dispatchedTables,
        players: updatedPlayers,
        ...(dispatchedTournaments !== state.tournaments ? { tournaments: dispatchedTournaments } : {})
      };
    });
  },

  assignMatchToTable: (matchId, tableId) => {
    let result: { success: boolean; reason?: string } = { success: true };

    set((state) => {
      const match = state.matches[matchId];
      const table = state.tables[tableId];
      if (!match || !table) {
        result = { success: false, reason: 'Match ou table introuvable' };
        return state;
      }

      if (match.tournamentId) {
        const tour = state.tournaments[match.tournamentId];
        const isFinalStageActive = Boolean(tour?.finalStageLaunched || tour?.settings?.finalStageLaunched);
        if (isFinalStageActive && !isFinalStageMatch(match)) {
          result = { success: false, reason: 'La phase finale est active : les matchs de qualification ne peuvent plus être placés sur les billards.' };
          return state;
        }
      }

      const newMatches = { ...state.matches };
      const newTables = { ...state.tables };

      // Check if player1 or player2 is already busy on another table
      const isPlayerBusyOnOtherTable = (playerId: string) => {
        if (!playerId) return null;
        for (const m of Object.values(newMatches)) {
          if (m.id === matchId || m.status === 'finished') continue;
          const assignedTableId = m.tableId || Object.values(newTables).find(t => t.currentMatchId === m.id)?.id;
          if (assignedTableId && assignedTableId !== tableId) {
            if (m.player1Id === playerId || m.player2Id === playerId) {
              if (m.status === 'playing') {
                const busyTable = newTables[assignedTableId];
                const tName = busyTable?.name || `Table ${busyTable?.number || assignedTableId}`;
                const pName = state.players[playerId]?.name || 'Ce joueur';
                return `${pName} joue actuellement sur ${tName}`;
              } else {
                // Si l'ancien match était seulement en attente sur une autre table, le désassigner pour libérer le joueur
                newMatches[m.id] = { ...m, tableId: undefined };
                if (newTables[assignedTableId]?.currentMatchId === m.id) {
                  newTables[assignedTableId] = { ...newTables[assignedTableId], status: 'free', currentMatchId: undefined };
                }
              }
            }
          }
        }
        return null;
      };

      const p1Conflict = isPlayerBusyOnOtherTable(match.player1Id);
      if (p1Conflict) {
        result = { success: false, reason: p1Conflict };
        return state;
      }

      const p2Conflict = isPlayerBusyOnOtherTable(match.player2Id);
      if (p2Conflict) {
        result = { success: false, reason: p2Conflict };
        return state;
      }

      // Clean up ANY match currently assigned to this target table
      Object.values(newMatches).forEach(m => {
        if (m.tableId === tableId && m.id !== matchId && m.status !== 'finished') {
          newMatches[m.id] = {
            ...m,
            tableId: undefined,
            status: 'pending'
          };
        }
      });

      // If this match was already assigned to another table, clear that table
      Object.keys(newTables).forEach(tId => {
        if ((newTables[tId].currentMatchId === matchId || match.tableId === tId) && tId !== tableId) {
          newTables[tId] = {
            ...newTables[tId],
            status: 'free' as const,
            currentMatchId: undefined
          };
        }
      });

      // Assign match to table
      newMatches[matchId] = {
        ...match,
        tableId: tableId,
        status: 'pending'
      };

      newTables[tableId] = {
        ...table,
        status: 'occupied',
        currentMatchId: matchId
      };

      return {
        matches: newMatches,
        tables: newTables
      };
    });

    return result;
  },

  launchMatchOnTable: (matchId, tableId) => {
    const res = get().assignMatchToTable(matchId, tableId);
    if (!res.success) return res;
    get().startTournamentMatch(matchId, false);
    return { success: true };
  },

  finishMatch: (targetMatchId?: string) => {
    const activeId = targetMatchId || get().activeMatchId;
    if (!activeId) return;
    const match = get().matches[activeId];
    if (!match) return;
    
    const winnerId = match.score1 > match.score2 ? match.player1Id : (match.score2 > match.score1 ? match.player2Id : undefined);

    set((state) => {
      // Snapshot pre-finish state for Undo
      const effectivePrevTableId =
        match.tableId || Object.values(state.tables).find(t => t.currentMatchId === activeId)?.id;
      const affectedChildMatches: Record<string, Match> = {};
      const recordChildSnapshot = (childId?: string) => {
        if (childId && state.matches[childId] && !affectedChildMatches[childId]) {
          affectedChildMatches[childId] = { ...state.matches[childId] };
        }
      };

      // 1. Mark match as finished and explicitly remove tableId
      const newMatches = {
        ...state.matches,
        [activeId]: { ...match, status: 'finished', endTime: Date.now(), winnerId, tableId: undefined }
      } as Record<string, Match>;

      // 2. Advance winner to next bracket match if defined or infer next match (single elimination only)
      let targetNextId = match.nextMatchId;
      if (
        !targetNextId &&
        match.tournamentId &&
        !match.bracketType &&
        state.tournaments[match.tournamentId]?.format !== 'double_ko_bracket'
      ) {
        const tourMatches = Object.values(newMatches).filter(m => m.tournamentId === match.tournamentId);
        if (match.stage === 'quarter') {
          const semiPos = (match.bracketPosition !== undefined && match.bracketPosition >= 2) ? 1 : 0;
          const semiMatch = tourMatches.find(m => (m.stage === 'semi' || m.id.includes('_semi_')) && m.bracketPosition === semiPos);
          if (semiMatch) targetNextId = semiMatch.id;
        } else if (match.stage === 'semi') {
          const finalMatch = tourMatches.find(m => (m.stage === 'final' || m.id.includes('_final_')) && !m.id.includes('_third_place_'));
          if (finalMatch) targetNextId = finalMatch.id;
        }
      }

      if (winnerId && targetNextId && newMatches[targetNextId]) {
        recordChildSnapshot(targetNextId);
        let nextM = newMatches[targetNextId];
        if (match.bracketPosition !== undefined) {
          if (match.bracketPosition % 2 === 0) {
            nextM = { ...nextM, player1Id: winnerId };
          } else {
            nextM = { ...nextM, player2Id: winnerId };
          }
        } else {
          if (!nextM.player1Id) {
            nextM = { ...nextM, player1Id: winnerId };
          } else if (!nextM.player2Id) {
            nextM = { ...nextM, player2Id: winnerId };
          }
        }

        // If next match now has both players and hasn't started, apply handicap and target sets
        if (nextM.player1Id && nextM.player2Id && nextM.status === 'pending') {
          const tour = match.tournamentId ? state.tournaments[match.tournamentId] : null;
          const nextStage = nextM.stage || (nextM.id.includes('_final_') ? 'final' : undefined);
          const { handicap: finalH } = getPhaseRules(tour?.settings, nextStage);
          const p1Level = state.players[nextM.player1Id]?.level;
          const p2Level = state.players[nextM.player2Id]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour?.settings, true, nextStage);
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(
            p1Level,
            p2Level,
            finalH,
            maxH
          );
          nextM = {
            ...nextM,
            targetSets,
            score1: h1,
            score2: h2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
        }

        newMatches[targetNextId] = nextM;
      }

      // 3. Advance loser of semi-final to Petite Finale (match pour la 3eme place) if it exists (hors Double KO)
      if (
        match.stage === 'semi' &&
        match.tournamentId &&
        !match.bracketType &&
        state.tournaments[match.tournamentId]?.format !== 'double_ko_bracket'
      ) {
        const loserId = (winnerId === match.player1Id) ? match.player2Id : match.player1Id;
        const tourMatches = Object.values(newMatches).filter(m => m.tournamentId === match.tournamentId);
        const thirdPlaceMatch = tourMatches.find(m => m.stage === 'third_place' || m.id.includes('_third_place_'));
        if (loserId && thirdPlaceMatch && newMatches[thirdPlaceMatch.id]) {
          recordChildSnapshot(thirdPlaceMatch.id);
          let tpM = newMatches[thirdPlaceMatch.id];
          if (match.bracketPosition === 0) {
            tpM = { ...tpM, player1Id: loserId };
          } else {
            tpM = { ...tpM, player2Id: loserId };
          }
          if (tpM.player1Id && tpM.player2Id && tpM.status === 'pending') {
            const tour = state.tournaments[match.tournamentId];
            const { handicap: finalH } = getPhaseRules(tour?.settings, 'third_place');
            const p1Level = state.players[tpM.player1Id]?.level;
            const p2Level = state.players[tpM.player2Id]?.level;
            const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour?.settings, true, 'third_place');
            const maxH = Math.max(0, targetSets - 1);
            const { h1, h2 } = getMatchHandicap(
              p1Level,
              p2Level,
              finalH,
              maxH
            );
            tpM = {
              ...tpM,
              targetSets,
              score1: h1,
              score2: h2,
              handicapP1: h1 > 0 ? h1 : undefined,
              handicapP2: h2 > 0 ? h2 : undefined
            };
          }
          newMatches[thirdPlaceMatch.id] = tpM;
        }
      }

      // Progression du perdant vers le Losers Bracket (Double KO)
      if (match.loserMatchId && newMatches[match.loserMatchId]) {
        recordChildSnapshot(match.loserMatchId);
        const loserId = (winnerId === match.player1Id) ? match.player2Id : match.player1Id;
        let loserM = newMatches[match.loserMatchId];
        if (match.bracketPosition !== undefined && match.bracketType === 'winner' && match.stage !== 'semi') {
          if (match.bracketPosition % 2 === 0) {
            loserM = { ...loserM, player1Id: loserId || '' };
          } else {
            loserM = { ...loserM, player2Id: loserId || '' };
          }
        } else {
          if (!loserM.player1Id || loserM.player1Id === loserId) {
            loserM = { ...loserM, player1Id: loserId || '' };
          } else if (!loserM.player2Id || loserM.player2Id === loserId) {
            loserM = { ...loserM, player2Id: loserId || '' };
          }
        }

        if (loserM.player1Id && loserM.player2Id && loserM.status === 'pending') {
          const tour = match.tournamentId ? state.tournaments[match.tournamentId] : null;
          const { handicap: finalH } = getPhaseRules(tour?.settings, loserM.stage);
          const p1Level = state.players[loserM.player1Id]?.level;
          const p2Level = state.players[loserM.player2Id]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour?.settings, true, loserM.stage);
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(p1Level, p2Level, finalH, maxH);
          loserM = {
            ...loserM,
            targetSets,
            score1: h1,
            score2: h2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
        }
        newMatches[match.loserMatchId] = loserM;
      }

      const newTables = { ...state.tables };
      let freedTableId = match.tableId;

      // Free ANY table associated with this match or pointing to this matchId
      Object.keys(newTables).forEach(tId => {
        if (newTables[tId].currentMatchId === activeId || (freedTableId && tId === freedTableId)) {
          freedTableId = tId;
          newTables[tId] = { ...newTables[tId], status: 'free', currentMatchId: undefined };
        }
      });

      // Auto-assign tournament matches across ALL free tables
      const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } = dispatchTournamentMatches(
        newTables,
        newMatches,
        state.tournaments,
        match.tournamentId,
        state.players
      );

      // Direct explicit sync to Supabase for the finished match and table
      const finishedRecord = dispatchedMatches[activeId];
      if (finishedRecord) {
        supabase.from('tournoi2_matches').upsert({
          id: finishedRecord.id,
          table_id: null,
          player1_id: finishedRecord.player1Id || '',
          player2_id: finishedRecord.player2Id || '',
          score1: finishedRecord.score1,
          score2: finishedRecord.score2,
          status: 'finished',
          start_time: finishedRecord.startTime || Date.now(),
          end_time: finishedRecord.endTime || Date.now(),
          winner_id: finishedRecord.winnerId || null,
          tournament_id: finishedRecord.tournamentId || null,
          ...(clubColumnAvailable ? { club_id: finishedRecord.clubId || state.currentClub.id } : {})
        }).then(logSupabaseError(`finishMatch ${finishedRecord.id}`));
      }

      if (freedTableId && dispatchedTables[freedTableId]) {
        const tbl = dispatchedTables[freedTableId];
        supabase.from('tournoi2_tables').upsert({
          id: tbl.id,
          number: tbl.number,
          name: tbl.name,
          status: tbl.status,
          current_match_id: tbl.currentMatchId || null,
          x: tbl.x || null,
          y: tbl.y || null,
          ...(clubColumnAvailable ? { club_id: tbl.clubId || state.currentClub.id } : {})
        }).then(logSupabaseError(`finishMatch table ${tbl.id}`));
      }

      const nextAssigned = Object.values(dispatchedMatches).find(m => m.tableId === freedTableId && m.status !== 'finished');
      if (nextAssigned) {
        supabase.from('tournoi2_matches').upsert({
          id: nextAssigned.id,
          table_id: freedTableId,
          player1_id: nextAssigned.player1Id || '',
          player2_id: nextAssigned.player2Id || '',
          score1: nextAssigned.score1,
          score2: nextAssigned.score2,
          status: nextAssigned.status,
          start_time: nextAssigned.startTime || Date.now(),
          end_time: null,
          winner_id: null,
          tournament_id: nextAssigned.tournamentId || null,
          ...(clubColumnAvailable ? { club_id: nextAssigned.clubId || state.currentClub.id } : {})
        }).then(logSupabaseError(`finishMatch nextAssigned ${nextAssigned.id}`));
      }

      if (targetNextId && dispatchedMatches[targetNextId]) {
        const nextM = dispatchedMatches[targetNextId];
        supabase.from('tournoi2_matches').upsert({
          id: nextM.id,
          table_id: nextM.tableId || null,
          player1_id: nextM.player1Id || '',
          player2_id: nextM.player2Id || '',
          score1: nextM.score1,
          score2: nextM.score2,
          status: nextM.status,
          start_time: nextM.startTime || Date.now(),
          end_time: nextM.endTime || null,
          winner_id: nextM.winnerId || null,
          tournament_id: nextM.tournamentId || null,
          ...(clubColumnAvailable ? { club_id: nextM.clubId || state.currentClub.id } : {})
        }).then(logSupabaseError(`finishMatch bracketAdvance ${nextM.id}`));
      }

      const updatedPlayers = computeAllPlayersStats(state.players, dispatchedMatches, dispatchedTournaments);

      lastFinishSnapshot = {
        clubId: state.currentClub.id,
        matchId: activeId,
        previousMatch: { ...match },
        previousTableId: effectivePrevTableId,
        previousTable: effectivePrevTableId && state.tables[effectivePrevTableId]
          ? { ...state.tables[effectivePrevTableId] }
          : undefined,
        affectedChildMatches
      };

      return {
        matches: dispatchedMatches,
        tables: dispatchedTables,
        players: updatedPlayers,
        canUndoLastFinish: true,
        ...(dispatchedTournaments !== state.tournaments ? { tournaments: dispatchedTournaments } : {}),
        activeMatchId: state.activeMatchId === activeId ? null : state.activeMatchId
      };
    });
  },

  freeTable: (tableId: string) => {
    set((state) => {
      const table = state.tables[tableId];
      if (!table) return state;

      const newTables = {
        ...state.tables,
        [tableId]: { ...table, status: 'free' as const, currentMatchId: undefined }
      };

      const newMatches = { ...state.matches };
      // If table was pointing to a match, disconnect match from table
      Object.values(newMatches).forEach(m => {
        if (m.tableId === tableId && m.status !== 'finished') {
          newMatches[m.id] = { ...m, tableId: undefined, status: 'pending' };
        }
      });
      if (table.currentMatchId && newMatches[table.currentMatchId] && newMatches[table.currentMatchId].status !== 'finished') {
        newMatches[table.currentMatchId] = {
          ...newMatches[table.currentMatchId],
          tableId: undefined,
          status: 'pending'
        };
      }

      // Auto-dispatch pending matches to newly freed and existing free tables
      const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } = dispatchTournamentMatches(
        newTables,
        newMatches,
        state.tournaments,
        undefined,
        state.players
      );

      return {
        tables: dispatchedTables,
        matches: dispatchedMatches,
        ...(dispatchedTournaments !== state.tournaments ? { tournaments: dispatchedTournaments } : {}),
        activeMatchId: (state.activeMatchId === table.currentMatchId) ? null : state.activeMatchId
      };
    });
  },

  launchFinalStage: (tournamentId: string, hasThirdPlaceMatch?: boolean, customSettings?: Partial<TournamentSettings>) => {
    set((state) => {
      const tournament = state.tournaments[tournamentId];
      if (!tournament) return state;

      // 1. Calcul du classement des qualifications
      const qualifStatus = getTournamentQualificationStatus(tournament, state.matches, state.players);
      const participantsCount = tournament.participants.length;

      const maxAllowedQualifiers = tournament.format !== 'direct_ko' && participantsCount >= 3
        ? participantsCount - 1
        : participantsCount;

      let numQualifiers = qualifStatus.numQualifiers;
      if (numQualifiers < 2) numQualifiers = Math.min(2, maxAllowedQualifiers);
      numQualifiers = Math.min(numQualifiers, maxAllowedQualifiers);

      const qualifiers = qualifStatus.ranking.slice(0, numQualifiers).map(r => r.id);

      // Si pas assez de qualifiés, compléter avec les participants restants
      while (qualifiers.length < numQualifiers && qualifiers.length < maxAllowedQualifiers) {
        const nextP = tournament.participants.find(p => !qualifiers.includes(p));
        if (nextP) qualifiers.push(nextP);
        else break;
      }

      const shouldIncludeThirdPlace = hasThirdPlaceMatch !== undefined
        ? hasThirdPlaceMatch
        : Boolean(tournament.settings?.hasThirdPlaceMatch ?? true);

      // Nettoyer tous les anciens matchs de phase finale si relance
      const oldFinalMatchIds: string[] = [];
      Object.values(state.matches).forEach(m => {
        if ((m.tournamentId === tournamentId || tournament.matches.includes(m.id)) && isFinalStageMatch(m)) {
          oldFinalMatchIds.push(m.id);
        }
      });

      const qualifMatchIdsOnly = tournament.matches.filter(mId => !oldFinalMatchIds.includes(mId));

      const newMatches = { ...state.matches };
      oldFinalMatchIds.forEach(mId => {
        delete newMatches[mId];
      });

      if (oldFinalMatchIds.length > 0) {
        deleteMatchesByIdsInDB(oldFinalMatchIds, state.currentClub.id);
      }

      const mergedSettings: TournamentSettings = {
        ...(tournament.settings || {} as TournamentSettings),
        ...(customSettings || {}),
        hasThirdPlaceMatch: shouldIncludeThirdPlace,
        finalStageLaunched: true,
        seedByMerit: true
      };

      // Construction de l'arbre universel (2 à 128 joueurs) avec Byes (Blancs) automatiques
      const finalHandicap = getTournamentPhaseHandicap(mergedSettings, true);
      const { newMatches: bracketMatches, newMatchIds } = buildBracketMatches({
        tournamentId,
        clubId: state.currentClub.id,
        qualifiers,
        handicapAmateurSets: finalHandicap,
        finalNbSets: mergedSettings.finalNbSets,
        finalIsWinningSets: mergedSettings.finalIsWinningSets,
        hasThirdPlaceMatch: shouldIncludeThirdPlace,
        players: state.players,
        tournamentSettings: mergedSettings
      });

      Object.assign(newMatches, bracketMatches);

      // 1.5. Libérer IMPÉRATIVEMENT tous les matchs de qualification (cartésien / poules) de toute table
      qualifMatchIdsOnly.forEach(mId => {
        const m = newMatches[mId];
        if (m && m.tableId) {
          newMatches[mId] = {
            ...m,
            tableId: undefined,
            status: m.status === 'playing' ? 'finished' : m.status
          };
        }
      });

      // 2. Clear all tournament tables so they are immediately available for the bracket matches
      const clearedTables = { ...state.tables };
      const tournamentTableIds = tournament.settings?.tableIds?.length ? tournament.settings.tableIds : Object.keys(clearedTables);
      tournamentTableIds.forEach(tId => {
        if (clearedTables[tId]) {
          clearedTables[tId] = {
            ...clearedTables[tId],
            status: 'free',
            currentMatchId: undefined
          };
        }
      });

      const finalSettingsToSave: TournamentSettings = {
        ...mergedSettings,
        tableIds: tournamentTableIds
      };

      const updatedTournaments: Record<string, Tournament> = {
        ...state.tournaments,
        [tournamentId]: {
          ...tournament,
          matches: [...qualifMatchIdsOnly, ...newMatchIds],
          finalStageLaunched: true,
          settings: finalSettingsToSave
        }
      };

      // Persisted via sync.ts (with fresh settings.matchMeta) when state.tournaments updates
      // 3. Auto-assign free tables to ready final matches with dispatchTournamentMatches
      const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } = dispatchTournamentMatches(
        clearedTables,
        newMatches,
        updatedTournaments,
        tournamentId,
        state.players
      );

      // 4. Guarantee table assignment for first ready bracket match if any table is free
      const readyBracketMatch = newMatchIds
        .map(id => dispatchedMatches[id])
        .find(m => m && m.player1Id && m.player2Id && !m.tableId);
      if (readyBracketMatch) {
        const availableTable = tournamentTableIds.map(tId => dispatchedTables[tId]).find(t => t && t.status === 'free');
        if (availableTable) {
          dispatchedTables[availableTable.id] = {
            ...availableTable,
            status: 'occupied',
            currentMatchId: readyBracketMatch.id
          };
          dispatchedMatches[readyBracketMatch.id] = {
            ...readyBracketMatch,
            tableId: availableTable.id,
            status: 'pending'
          };
        }
      }

      const activeMatch = state.activeMatchId ? state.matches[state.activeMatchId] : null;
      const shouldClearActiveMatch = activeMatch && !isFinalStageMatch(activeMatch) && activeMatch.tournamentId === tournamentId;

      return {
        matches: dispatchedMatches,
        tables: dispatchedTables,
        tournaments: dispatchedTournaments,
        activeMatchId: shouldClearActiveMatch ? null : state.activeMatchId
      };
    });
  },

  reseedFinalStage: (tournamentId: string) => {
    set((state) => {
      const tournament = state.tournaments[tournamentId];
      if (!tournament) return state;

      const qualifStatus = getTournamentQualificationStatus(tournament, state.matches, state.players);
      const qualifiers = qualifStatus.ranking.map(r => r.id);
      if (qualifiers.length < 2) return state;

      const effectiveQualifiers = qualifiers.slice(0, qualifStatus.numQualifiers);

      // Nettoyer tous les anciens matchs de phase finale si relance
      const oldFinalMatchIds: string[] = [];
      Object.values(state.matches).forEach(m => {
        if ((m.tournamentId === tournamentId || tournament.matches.includes(m.id)) && isFinalStageMatch(m)) {
          oldFinalMatchIds.push(m.id);
        }
      });

      const qualifMatchIdsOnly = tournament.matches.filter(mId => !oldFinalMatchIds.includes(mId));

      const newMatches = { ...state.matches };
      oldFinalMatchIds.forEach(mId => {
        delete newMatches[mId];
      });

      if (oldFinalMatchIds.length > 0) {
        deleteMatchesByIdsInDB(oldFinalMatchIds, state.currentClub.id);
      }

      const finalHandicap = getTournamentPhaseHandicap(tournament.settings, true);
      const { newMatches: reseededMatches, newMatchIds } = buildBracketMatches({
        tournamentId,
        clubId: state.currentClub.id,
        qualifiers: effectiveQualifiers,
        handicapAmateurSets: finalHandicap,
        finalNbSets: tournament.settings?.finalNbSets,
        finalIsWinningSets: tournament.settings?.finalIsWinningSets,
        hasThirdPlaceMatch: tournament.settings?.hasThirdPlaceMatch ?? true,
        players: state.players,
        tournamentSettings: tournament.settings
      });

      Object.assign(newMatches, reseededMatches);

      // Libérer IMPÉRATIVEMENT tous les matchs de qualification de toute table
      qualifMatchIdsOnly.forEach(mId => {
        const m = newMatches[mId];
        if (m && m.tableId) {
          newMatches[mId] = {
            ...m,
            tableId: undefined,
            status: m.status === 'playing' ? 'finished' : m.status
          };
        }
      });

      const newTables = { ...state.tables };
      Object.values(newTables).forEach(t => {
        if (t.currentMatchId && (!newMatches[t.currentMatchId] || !isFinalStageMatch(newMatches[t.currentMatchId]))) {
          newTables[t.id] = { ...t, status: 'free', currentMatchId: undefined };
        }
      });

      const updatedTournaments: Record<string, Tournament> = {
        ...state.tournaments,
        [tournamentId]: {
          ...tournament,
          matches: [...qualifMatchIdsOnly, ...newMatchIds],
          finalStageLaunched: true,
          settings: tournament.settings ? {
            ...tournament.settings,
            seedByMerit: true
          } : undefined
        }
      };

      const { matches: dispatchedMatches, tables: dispatchedTables, tournaments: dispatchedTournaments } = dispatchTournamentMatches(
        newTables,
        newMatches,
        updatedTournaments,
        tournamentId,
        state.players
      );

      return {
        matches: dispatchedMatches,
        tables: dispatchedTables,
        tournaments: dispatchedTournaments
      };
    });
  },

  toggleThirdPlaceMatch: (tournamentId: string) => {
    set((state) => {
      const tournament = state.tournaments[tournamentId];
      if (!tournament || tournament.format === 'double_ko_bracket') return state;

      const newMatches = { ...state.matches };
      const currentThirdPlace = tournament.matches
        .map(id => newMatches[id])
        .find(m => m && (m.stage === 'third_place' || m.id.includes('_third_place_')));

      const shouldEnable = !currentThirdPlace;

      if (shouldEnable) {
        // Activer la Petite Finale
        const timestamp = Date.now();
        const thirdPlaceId = `m_third_place_${timestamp}`;

        const tourMatches = tournament.matches.map(id => newMatches[id]).filter(Boolean);
        const semi1 = tourMatches.find(m => (m.stage === 'semi' || m.id.includes('_semi_')) && (m.bracketPosition === 0 || m.id.includes('_semi_1_')));
        const semi2 = tourMatches.find(m => (m.stage === 'semi' || m.id.includes('_semi_')) && (m.bracketPosition === 1 || m.id.includes('_semi_2_')));
        const finalMatch = tourMatches.find(m => m.stage === 'final' || m.id.includes('_final_'));
        const thirdPlaceRound = finalMatch?.bracketRound ?? 2;

        let p1Id = '';
        let p2Id = '';
        if (semi1 && semi1.status === 'finished' && semi1.winnerId) {
          p1Id = semi1.winnerId === semi1.player1Id ? semi1.player2Id : semi1.player1Id;
        }
        if (semi2 && semi2.status === 'finished' && semi2.winnerId) {
          p2Id = semi2.winnerId === semi2.player1Id ? semi2.player2Id : semi2.player1Id;
        }

        const { handicap: finalH } = getPhaseRules(tournament.settings, 'third_place');
        const p1Level = state.players[p1Id]?.level;
        const p2Level = state.players[p2Id]?.level;
        const targetSets = resolveDuelTargetSets(p1Level, p2Level, tournament.settings, true, 'third_place');
        const duelMaxH = Math.max(0, targetSets - 1);
        const { h1, h2 } = (p1Id && p2Id)
          ? getMatchHandicap(p1Level, p2Level, finalH, duelMaxH)
          : { h1: 0, h2: 0 };

        newMatches[thirdPlaceId] = {
          id: thirdPlaceId,
          clubId: state.currentClub.id,
          player1Id: p1Id,
          player2Id: p2Id,
          targetSets,
          score1: h1,
          score2: h2,
          handicapP1: h1 > 0 ? h1 : undefined,
          handicapP2: h2 > 0 ? h2 : undefined,
          status: 'pending',
          startTime: timestamp,
          tournamentId,
          stage: 'third_place',
          bracketRound: thirdPlaceRound,
          bracketPosition: 1
        };

        const updatedTournament = {
          ...tournament,
          matches: [...tournament.matches, thirdPlaceId],
          settings: {
            ...(tournament.settings || {}),
            hasThirdPlaceMatch: true
          } as any
        };

        // Persisted via sync.ts (with fresh settings.matchMeta) when state.tournaments updates
        supabase.from('tournoi2_matches').upsert({
          id: thirdPlaceId,
          table_id: null,
          player1_id: p1Id || '',
          player2_id: p2Id || '',
          score1: h1,
          score2: h2,
          status: 'pending',
          start_time: timestamp,
          end_time: null,
          winner_id: null,
          tournament_id: tournamentId,
          ...(clubColumnAvailable ? { club_id: state.currentClub.id } : {})
        }).then(logSupabaseError(`toggleThirdPlaceMatch upsert ${thirdPlaceId}`));

        const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } = dispatchTournamentMatches(
          state.tables,
          newMatches,
          { ...state.tournaments, [tournamentId]: updatedTournament },
          tournamentId,
          state.players
        );

        return {
          matches: dispatchedMatches,
          tables: dispatchedTables,
          tournaments: dispatchedTournaments
        };
      } else {
        // Désactiver la Petite Finale
        const thirdPlaceId = currentThirdPlace.id;
        delete newMatches[thirdPlaceId];

        const updatedTournament = {
          ...tournament,
          matches: tournament.matches.filter(id => id !== thirdPlaceId),
          settings: {
            ...(tournament.settings || {}),
            hasThirdPlaceMatch: false
          } as any
        };

        // Persisted via sync.ts (with fresh settings.matchMeta) when state.tournaments updates
        deleteMatchByIdInDB(thirdPlaceId, state.currentClub.id);

        const newTables = { ...state.tables };
        Object.keys(newTables).forEach(tId => {
          if (newTables[tId].currentMatchId === thirdPlaceId) {
            newTables[tId] = { ...newTables[tId], status: 'free', currentMatchId: undefined };
          }
        });

        return {
          matches: newMatches,
          tables: newTables,
          tournaments: { ...state.tournaments, [tournamentId]: updatedTournament }
        };
      }
    });
  },

  updateTournamentSettings: (tournamentId: string, newSettings: Partial<TournamentSettings>) => {
    set((state) => {
      const tour = state.tournaments[tournamentId];
      if (!tour) return state;

      const mergedSettings: TournamentSettings = {
        ...(tour.settings || {} as TournamentSettings),
        ...newSettings
      };

      const newMatches = { ...state.matches };
      let matchesUpdated = false;

      // Met à jour les targetSets et handicaps des matchs en attente non commencés
      tour.matches.forEach(mId => {
        const m = newMatches[mId];
        if (m && m.status === 'pending' && m.player1Id && m.player2Id) {
          const isFinal = isFinalStageMatch(m);
          const matchStage = m.stage || (m.id.includes('_third_place_') ? 'third_place' : (m.id.includes('_final_') ? 'final' : (isFinal ? 'quarter' : 'qualif')));
          const { handicap: matchH } = getPhaseRules(mergedSettings, matchStage);
          const p1Level = state.players[m.player1Id]?.level;
          const p2Level = state.players[m.player2Id]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, mergedSettings, isFinal, matchStage);
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(p1Level, p2Level, matchH, maxH);
          newMatches[mId] = {
            ...m,
            targetSets,
            score1: h1,
            score2: h2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
          matchesUpdated = true;
          supabase.from('tournoi2_matches').update({
            score1: h1,
            score2: h2
          }).eq('id', mId).then(logSupabaseError(`updateTournamentSettings match ${mId}`));
        }
      });

      const updatedTournament = {
        ...tour,
        settings: mergedSettings
      };

      return {
        tournaments: {
          ...state.tournaments,
          [tournamentId]: updatedTournament
        },
        matches: matchesUpdated ? newMatches : state.matches
      };
    });
  },

  updateMatchSettings: (matchId: string, targetSets: number, handicapP1?: number, handicapP2?: number) => {
    set((state) => {
      const m = state.matches[matchId];
      if (!m) return state;

      const h1 = handicapP1 || 0;
      const h2 = handicapP2 || 0;
      const updatedMatch: Match = {
        ...m,
        targetSets,
        handicapP1: h1 > 0 ? h1 : undefined,
        handicapP2: h2 > 0 ? h2 : undefined,
        score1: m.status === 'pending' ? h1 : m.score1,
        score2: m.status === 'pending' ? h2 : m.score2
      };

      supabase.from('tournoi2_matches').update({
        score1: updatedMatch.score1,
        score2: updatedMatch.score2
      }).eq('id', matchId).then(logSupabaseError(`updateMatchSettings ${matchId}`));

      return {
        matches: {
          ...state.matches,
          [matchId]: updatedMatch
        }
      };
    });
  },

  updateTablePosition: (tableId, x, y) => {
    set((state) => {
      const table = state.tables[tableId];
      if (!table) return state;
      return {
        tables: {
          ...state.tables,
          [tableId]: { ...table, x, y }
        }
      };
    });
  },

  addTable: (name) => {
    set((state) => {
      const id = `t_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const existingNumbers = Object.values(state.tables).map(t => Number(t.number) || 0);
      const number = existingNumbers.length > 0 ? Math.max(...existingNumbers) + 1 : 1;
      const spawnX = 20 + Math.floor(Math.random() * 60);
      const spawnY = 20 + Math.floor(Math.random() * 60);
      return {
        tables: {
          ...state.tables,
          [id]: { id, clubId: state.currentClub.id, number, name: name || `Billard ${number}`, status: 'free', x: spawnX, y: spawnY }
        }
      };
    });
  },

  removeTable: (tableId) => {
    set((state) => {
      const newTables = { ...state.tables };
      delete newTables[tableId];
      return { tables: newTables };
    });
  },

  endTournament: (tournamentId) => {
    set((state) => {
      const tournament = state.tournaments[tournamentId];
      if (!tournament) return state;

      const newTournaments = {
        ...state.tournaments,
        [tournamentId]: { ...tournament, status: 'finished' as const }
      };

      const newTables = { ...state.tables };
      Object.values(newTables).forEach(t => {
        if (t.currentMatchId && state.matches[t.currentMatchId]?.tournamentId === tournamentId) {
          newTables[t.id] = { ...t, status: 'free', currentMatchId: undefined };
        }
      });

      return {
        tournaments: newTournaments,
        tables: newTables
      };
    });
  },

  deleteTournament: (tournamentId) => {
    set((state) => {
      const tournament = state.tournaments[tournamentId];
      const newTournaments = { ...state.tournaments };
      delete newTournaments[tournamentId];

      const newTables = { ...state.tables };
      Object.values(newTables).forEach(t => {
        if (t.currentMatchId && state.matches[t.currentMatchId]?.tournamentId === tournamentId) {
          newTables[t.id] = { ...t, status: 'free', currentMatchId: undefined };
        }
      });

      const newMatches = { ...state.matches };
      if (tournament && tournament.matches) {
        tournament.matches.forEach(mId => {
          delete newMatches[mId];
        });
      }

      const updatedPlayers = computeAllPlayersStats(state.players, newMatches, newTournaments);

      return {
        tournaments: newTournaments,
        tables: newTables,
        matches: newMatches,
        players: updatedPlayers
      };
    });
  },

  autoDispatchMatches: () => {
    set((state) => {
      const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } = dispatchTournamentMatches(
        state.tables,
        state.matches,
        state.tournaments,
        undefined,
        state.players
      );

      // Only update if changes occurred
      if (
        dispatchedTables !== state.tables ||
        dispatchedMatches !== state.matches ||
        dispatchedTournaments !== state.tournaments
      ) {
        return {
          tables: dispatchedTables,
          matches: dispatchedMatches,
          ...(dispatchedTournaments !== state.tournaments ? { tournaments: dispatchedTournaments } : {})
        };
      }
      return state;
    });
  },

  setTableLiveStream: (tableId, liveStreamUrl) => {
    set((state) => {
      const table = state.tables[tableId];

      // Persist in localStorage so it never gets lost on reload or realtime echo
      if (typeof window !== 'undefined') {
        try {
          const storageKey = `mb_live_streams_${state.currentClub.id}`;
          const existing = JSON.parse(localStorage.getItem(storageKey) || '{}');
          if (liveStreamUrl) {
            existing[tableId] = liveStreamUrl;
          } else {
            delete existing[tableId];
          }
          localStorage.setItem(storageKey, JSON.stringify(existing));
        } catch {}
      }

      // Also sync in active tournament settings JSONB so all smartphones receive the live link in real time
      const newTournaments = { ...state.tournaments };
      const activeTour = Object.values(newTournaments).slice().reverse().find(t => t.status === 'ongoing');
      if (activeTour) {
        const currentStreams = { ...((activeTour.settings as any)?.tableLiveStreams || {}) };
        if (liveStreamUrl) {
          currentStreams[tableId] = liveStreamUrl;
        } else {
          delete currentStreams[tableId];
        }
        const updatedSettings = {
          ...(activeTour.settings || {}),
          tableLiveStreams: currentStreams
        } as any;
        newTournaments[activeTour.id] = {
          ...activeTour,
          settings: updatedSettings
        };
      }

      if (!table) {
        return {
          tournaments: newTournaments
        };
      }

      return {
        tables: {
          ...state.tables,
          [tableId]: { ...table, liveStreamUrl }
        },
        tournaments: newTournaments
      };
    });
  },

  setMatchLiveStream: (matchId, liveStreamUrl) => {
    set((state) => {
      const match = state.matches[matchId];
      if (!match) return state;
      return {
        matches: {
          ...state.matches,
          [matchId]: { ...match, liveStreamUrl }
        }
      };
    });
  },

  recomputePlayerStats: () => {
    set((state) => {
      const updatedPlayers = computeAllPlayersStats(state.players, state.matches, state.tournaments);
      return { players: updatedPlayers };
    });
  },

  updateTournamentTables: (tournamentId, tableIds) => {
    set((state) => {
      const tournament = state.tournaments[tournamentId];
      if (!tournament) return state;

      const cleanTableIds = Array.from(new Set((tableIds || []).filter(id => Boolean(state.tables[id]))));
      const prevTableIds = tournament.settings?.tableIds || [];
      const removedTableIds = prevTableIds.filter(id => !cleanTableIds.includes(id));

      const newTables = { ...state.tables };
      const newMatches = { ...state.matches };

      // Libérer proprement toute table retirée dont le match assigné est encore 'pending' (sans supprimer le match)
      removedTableIds.forEach(tId => {
        const tbl = newTables[tId];
        if (tbl?.currentMatchId) {
          const curM = newMatches[tbl.currentMatchId];
          if (curM && curM.tournamentId === tournamentId && curM.status === 'pending') {
            newMatches[curM.id] = { ...curM, tableId: undefined };
            newTables[tId] = { ...tbl, status: 'free', currentMatchId: undefined };
          }
        }
        Object.values(newMatches).forEach(m => {
          if (m.tournamentId === tournamentId && m.tableId === tId && m.status === 'pending') {
            newMatches[m.id] = { ...m, tableId: undefined };
          }
        });
      });

      const updatedTournaments: Record<string, Tournament> = {
        ...state.tournaments,
        [tournamentId]: {
          ...tournament,
          settings: {
            ...(tournament.settings || ({} as TournamentSettings)),
            tableIds: cleanTableIds
          }
        }
      };

      if (state.isAdminActive) {
        const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } =
          dispatchTournamentMatches(newTables, newMatches, updatedTournaments, tournamentId, state.players);
        return {
          tables: dispatchedTables,
          matches: dispatchedMatches,
          tournaments: dispatchedTournaments
        };
      }

      return {
        tables: newTables,
        matches: newMatches,
        tournaments: updatedTournaments
      };
    });
  },

  forfeitMatch: (matchId, forfeitingPlayerId) => {
    set((state) => {
      const match = state.matches[matchId];
      if (!match || match.status === 'finished') return state;
      if (forfeitingPlayerId !== match.player1Id && forfeitingPlayerId !== match.player2Id) return state;

      const winnerId = forfeitingPlayerId === match.player1Id ? match.player2Id : match.player1Id;
      if (!winnerId) return state;

      const tour = match.tournamentId ? state.tournaments[match.tournamentId] : undefined;
      const rules = getMatchScoringRules(match, tour, state.players);
      const winScore = Math.max(1, match.targetSets || rules.maxSets || 1);
      const score1 = winnerId === match.player1Id ? winScore : 0;
      const score2 = winnerId === match.player2Id ? winScore : 0;

      const effectivePrevTableId =
        match.tableId || Object.values(state.tables).find(t => t.currentMatchId === matchId)?.id;
      const affectedChildMatches: Record<string, Match> = {};
      const recordChildSnapshot = (childId?: string) => {
        if (childId && state.matches[childId] && !affectedChildMatches[childId]) {
          affectedChildMatches[childId] = { ...state.matches[childId] };
        }
      };

      const finishedMatch: Match = {
        ...match,
        score1,
        score2,
        status: 'finished',
        endTime: Date.now(),
        winnerId,
        forfeitPlayerId: forfeitingPlayerId,
        tableId: undefined
      };

      const newMatches: Record<string, Match> = {
        ...state.matches,
        [matchId]: finishedMatch
      };

      // Avancement du vainqueur (simple KO & Double KO)
      let targetNextId = match.nextMatchId;
      if (
        !targetNextId &&
        match.tournamentId &&
        !match.bracketType &&
        state.tournaments[match.tournamentId]?.format !== 'double_ko_bracket'
      ) {
        const tourMatches = Object.values(newMatches).filter(m => m.tournamentId === match.tournamentId);
        if (match.stage === 'quarter') {
          const semiPos = (match.bracketPosition !== undefined && match.bracketPosition >= 2) ? 1 : 0;
          const semiMatch = tourMatches.find(m => (m.stage === 'semi' || m.id.includes('_semi_')) && m.bracketPosition === semiPos);
          if (semiMatch) targetNextId = semiMatch.id;
        } else if (match.stage === 'semi') {
          const finalMatch = tourMatches.find(m => (m.stage === 'final' || m.id.includes('_final_')) && !m.id.includes('_third_place_'));
          if (finalMatch) targetNextId = finalMatch.id;
        }
      }

      if (targetNextId && newMatches[targetNextId]) {
        recordChildSnapshot(targetNextId);
        let nextM = newMatches[targetNextId];
        if (match.bracketPosition !== undefined) {
          if (match.bracketPosition % 2 === 0) {
            nextM = { ...nextM, player1Id: winnerId };
          } else {
            nextM = { ...nextM, player2Id: winnerId };
          }
        } else {
          if (!nextM.player1Id) {
            nextM = { ...nextM, player1Id: winnerId };
          } else if (!nextM.player2Id) {
            nextM = { ...nextM, player2Id: winnerId };
          }
        }

        if (nextM.player1Id && nextM.player2Id && nextM.status === 'pending') {
          const nextStage = nextM.stage || (nextM.id.includes('_final_') ? 'final' : undefined);
          const { handicap: finalH } = getPhaseRules(tour?.settings, nextStage);
          const p1Level = state.players[nextM.player1Id]?.level;
          const p2Level = state.players[nextM.player2Id]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour?.settings, true, nextStage);
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(p1Level, p2Level, finalH, maxH);
          nextM = {
            ...nextM,
            targetSets,
            score1: h1,
            score2: h2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
        }
        newMatches[targetNextId] = nextM;
      }

      // Petite Finale en élimination directe
      if (
        match.stage === 'semi' &&
        match.tournamentId &&
        !match.bracketType &&
        state.tournaments[match.tournamentId]?.format !== 'double_ko_bracket'
      ) {
        const tourMatches = Object.values(newMatches).filter(m => m.tournamentId === match.tournamentId);
        const thirdPlaceMatch = tourMatches.find(m => m.stage === 'third_place' || m.id.includes('_third_place_'));
        if (thirdPlaceMatch && newMatches[thirdPlaceMatch.id]) {
          recordChildSnapshot(thirdPlaceMatch.id);
          let tpM = newMatches[thirdPlaceMatch.id];
          if (match.bracketPosition === 0) {
            tpM = { ...tpM, player1Id: forfeitingPlayerId };
          } else {
            tpM = { ...tpM, player2Id: forfeitingPlayerId };
          }
          if (tpM.player1Id && tpM.player2Id && tpM.status === 'pending') {
            const { handicap: finalH } = getPhaseRules(tour?.settings, 'third_place');
            const p1Level = state.players[tpM.player1Id]?.level;
            const p2Level = state.players[tpM.player2Id]?.level;
            const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour?.settings, true, 'third_place');
            const maxH = Math.max(0, targetSets - 1);
            const { h1, h2 } = getMatchHandicap(p1Level, p2Level, finalH, maxH);
            tpM = {
              ...tpM,
              targetSets,
              score1: h1,
              score2: h2,
              handicapP1: h1 > 0 ? h1 : undefined,
              handicapP2: h2 > 0 ? h2 : undefined
            };
          }
          newMatches[thirdPlaceMatch.id] = tpM;
        }
      }

      // Losers Bracket (Double KO)
      if (match.loserMatchId && newMatches[match.loserMatchId]) {
        recordChildSnapshot(match.loserMatchId);
        let loserM = newMatches[match.loserMatchId];
        if (match.bracketPosition !== undefined && match.bracketType === 'winner' && match.stage !== 'semi') {
          if (match.bracketPosition % 2 === 0) {
            loserM = { ...loserM, player1Id: forfeitingPlayerId };
          } else {
            loserM = { ...loserM, player2Id: forfeitingPlayerId };
          }
        } else {
          if (!loserM.player1Id || loserM.player1Id === forfeitingPlayerId) {
            loserM = { ...loserM, player1Id: forfeitingPlayerId };
          } else if (!loserM.player2Id || loserM.player2Id === forfeitingPlayerId) {
            loserM = { ...loserM, player2Id: forfeitingPlayerId };
          }
        }

        if (loserM.player1Id && loserM.player2Id && loserM.status === 'pending') {
          const { handicap: finalH } = getPhaseRules(tour?.settings, loserM.stage);
          const p1Level = state.players[loserM.player1Id]?.level;
          const p2Level = state.players[loserM.player2Id]?.level;
          const targetSets = resolveDuelTargetSets(p1Level, p2Level, tour?.settings, true, loserM.stage);
          const maxH = Math.max(0, targetSets - 1);
          const { h1, h2 } = getMatchHandicap(p1Level, p2Level, finalH, maxH);
          loserM = {
            ...loserM,
            targetSets,
            score1: h1,
            score2: h2,
            handicapP1: h1 > 0 ? h1 : undefined,
            handicapP2: h2 > 0 ? h2 : undefined
          };
        }
        newMatches[match.loserMatchId] = loserM;
      }

      // Libérer le billard associé
      const newTables = { ...state.tables };
      Object.keys(newTables).forEach(tId => {
        if (newTables[tId].currentMatchId === matchId || (effectivePrevTableId && tId === effectivePrevTableId)) {
          newTables[tId] = { ...newTables[tId], status: 'free', currentMatchId: undefined };
        }
      });

      const { tables: dispatchedTables, matches: dispatchedMatches, tournaments: dispatchedTournaments } =
        dispatchTournamentMatches(newTables, newMatches, state.tournaments, match.tournamentId, state.players);

      const updatedPlayers = computeAllPlayersStats(state.players, dispatchedMatches, dispatchedTournaments);

      lastFinishSnapshot = {
        clubId: state.currentClub.id,
        matchId,
        previousMatch: { ...match },
        previousTableId: effectivePrevTableId,
        previousTable: effectivePrevTableId && state.tables[effectivePrevTableId]
          ? { ...state.tables[effectivePrevTableId] }
          : undefined,
        affectedChildMatches
      };

      return {
        matches: dispatchedMatches,
        tables: dispatchedTables,
        players: updatedPlayers,
        canUndoLastFinish: true,
        ...(dispatchedTournaments !== state.tournaments ? { tournaments: dispatchedTournaments } : {}),
        activeMatchId: state.activeMatchId === matchId ? null : state.activeMatchId
      };
    });
  },

  undoLastFinishedMatch: () => {
    const state = get();
    const snapshot = lastFinishSnapshot;
    if (!snapshot || snapshot.clubId !== state.currentClub.id) {
      if (state.canUndoLastFinish) set({ canUndoLastFinish: false });
      return { ok: false, message: 'Aucune validation récente à annuler.' };
    }

    const currentMatch = state.matches[snapshot.matchId];
    if (!currentMatch) {
      lastFinishSnapshot = null;
      set({ canUndoLastFinish: false });
      return { ok: false, message: 'Le match à annuler est introuvable.' };
    }

    // Vérifier qu'aucun match enfant affecté n'a déjà démarré ou reçu un score réel
    for (const childId of Object.keys(snapshot.affectedChildMatches)) {
      const curChild = state.matches[childId];
      if (!curChild) continue;
      const baseH1 = curChild.handicapP1 || 0;
      const baseH2 = curChild.handicapP2 || 0;
      const hasScoreBeyondHandicap = curChild.score1 > baseH1 || curChild.score2 > baseH2;
      if (curChild.status === 'finished' || curChild.status === 'playing' || hasScoreBeyondHandicap) {
        return {
          ok: false,
          message: 'Impossible d\'annuler : un match du tour suivant a déjà commencé ou été scoré.'
        };
      }
    }

    let restoredToTable = false;
    set((s) => {
      const nextMatches: Record<string, Match> = { ...s.matches };
      const nextTables: Record<string, Table> = { ...s.tables };

      // 1. Restaurer les slots des matchs enfants affectés (et libérer une table si l'enfant venait d'être assigné)
      Object.entries(snapshot.affectedChildMatches).forEach(([childId, prevChild]) => {
        const curChild = nextMatches[childId];
        if (curChild?.tableId && nextTables[curChild.tableId]?.currentMatchId === childId) {
          nextTables[curChild.tableId] = {
            ...nextTables[curChild.tableId],
            status: 'free',
            currentMatchId: undefined
          };
        }
        nextMatches[childId] = { ...prevChild };
      });

      // 2. Restaurer le match : 'playing' sur sa table si libre, sinon 'pending' sans table
      const prevTId = snapshot.previousTableId;
      const canReoccupyPrevTable = Boolean(prevTId && nextTables[prevTId] && nextTables[prevTId].status === 'free');
      restoredToTable = canReoccupyPrevTable;

      nextMatches[snapshot.matchId] = {
        ...snapshot.previousMatch,
        status: canReoccupyPrevTable ? 'playing' : 'pending',
        tableId: canReoccupyPrevTable ? prevTId : undefined,
        endTime: undefined,
        winnerId: undefined,
        forfeitPlayerId: undefined
      };

      if (canReoccupyPrevTable && prevTId) {
        nextTables[prevTId] = {
          ...nextTables[prevTId],
          status: 'occupied',
          currentMatchId: snapshot.matchId
        };
      }

      const updatedPlayers = computeAllPlayersStats(s.players, nextMatches, s.tournaments);
      lastFinishSnapshot = null;

      return {
        matches: nextMatches,
        tables: nextTables,
        players: updatedPlayers,
        canUndoLastFinish: false
      };
    });

    return {
      ok: true,
      message: restoredToTable
        ? 'Dernière validation annulée et match replacé sur son billard.'
        : 'Dernière validation annulée (match remis en file car le billard est occupé).'
    };
  },

  createFriendlyMatch: (player1Id, player2Id, targetSets, tableId, liveStreamUrl) => {
    const state = get();
    if (!player1Id || !player2Id || player1Id === player2Id) return null;
    if (!state.players[player1Id] || !state.players[player2Id]) return null;

    const cleanTarget = Math.max(1, Math.round(targetSets || 3));
    const matchId = `m_friendly_${cleanTarget}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const trimmedStream = liveStreamUrl?.trim() || undefined;

    set((s) => {
      const requestedTable = tableId ? s.tables[tableId] : undefined;
      const effectiveTableId = requestedTable && requestedTable.status === 'free' ? requestedTable.id : undefined;
      const resolvedStream = trimmedStream || (effectiveTableId ? s.tables[effectiveTableId]?.liveStreamUrl : undefined);

      const newMatch: Match = {
        id: matchId,
        clubId: s.currentClub.id,
        tableId: effectiveTableId,
        player1Id,
        player2Id,
        targetSets: cleanTarget,
        score1: 0,
        score2: 0,
        status: 'playing',
        startTime: Date.now(),
        isFriendly: true,
        ...(resolvedStream ? { liveStreamUrl: resolvedStream } : {})
      };

      return {
        matches: {
          ...s.matches,
          [matchId]: newMatch
        },
        ...(effectiveTableId && s.tables[effectiveTableId]
          ? {
              tables: {
                ...s.tables,
                [effectiveTableId]: {
                  ...s.tables[effectiveTableId],
                  status: 'occupied' as const,
                  currentMatchId: matchId
                }
              }
            }
          : {}),
        activeMatchId: matchId
      };
    });

    return matchId;
  },

  exportClubBackup: () => {
    const state = get();
    const payload = {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      club: state.currentClub,
      players: state.players,
      tables: state.tables,
      tournaments: state.tournaments,
      matches: state.matches
    };
    return JSON.stringify(payload, null, 2);
  },

  importClubBackup: (jsonStr) => {
    let parsed: any;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      return { ok: false, message: 'Fichier JSON invalide ou corrompu.' };
    }

    const isPlainRecord = (val: unknown): val is Record<string, any> =>
      Boolean(val && typeof val === 'object' && !Array.isArray(val));

    if (
      !isPlainRecord(parsed) ||
      !isPlainRecord(parsed.players) ||
      !isPlainRecord(parsed.tables) ||
      !isPlainRecord(parsed.tournaments) ||
      !isPlainRecord(parsed.matches)
    ) {
      return {
        ok: false,
        message: 'Structure de sauvegarde invalide (players, tables, tournaments et matches requis).'
      };
    }

    const targetClubId = get().currentClub.id;
    const importedPlayers: Record<string, Player> = {};
    for (const [id, rawP] of Object.entries(parsed.players)) {
      if (!isPlainRecord(rawP) || typeof rawP.name !== 'string') {
        return { ok: false, message: `Données joueur invalides (${id}).` };
      }
      const pId = typeof rawP.id === 'string' && rawP.id ? rawP.id : id;
      importedPlayers[pId] = {
        ...(rawP as Player),
        id: pId,
        clubId: targetClubId,
        stats: rawP.stats || createDefaultPlayerStats()
      };
    }

    const importedTables: Record<string, Table> = {};
    for (const [id, rawT] of Object.entries(parsed.tables)) {
      if (!isPlainRecord(rawT) || typeof rawT.number !== 'number') {
        return { ok: false, message: `Données billard invalides (${id}).` };
      }
      const tId = typeof rawT.id === 'string' && rawT.id ? rawT.id : id;
      importedTables[tId] = {
        ...(rawT as Table),
        id: tId,
        clubId: targetClubId,
        status: rawT.status === 'occupied' ? 'occupied' : 'free'
      };
    }

    const importedTournaments: Record<string, Tournament> = {};
    for (const [id, rawTour] of Object.entries(parsed.tournaments)) {
      if (!isPlainRecord(rawTour) || typeof rawTour.name !== 'string') {
        return { ok: false, message: `Données tournoi invalides (${id}).` };
      }
      const tourId = typeof rawTour.id === 'string' && rawTour.id ? rawTour.id : id;
      importedTournaments[tourId] = {
        ...(rawTour as Tournament),
        id: tourId,
        clubId: targetClubId,
        participants: Array.isArray(rawTour.participants) ? rawTour.participants : [],
        matches: Array.isArray(rawTour.matches) ? rawTour.matches : []
      };
    }

    const importedMatches: Record<string, Match> = {};
    for (const [id, rawM] of Object.entries(parsed.matches)) {
      if (
        !isPlainRecord(rawM) ||
        (rawM.status !== 'pending' && rawM.status !== 'playing' && rawM.status !== 'finished')
      ) {
        return { ok: false, message: `Données match invalides (${id}).` };
      }
      const mId = typeof rawM.id === 'string' && rawM.id ? rawM.id : id;
      importedMatches[mId] = {
        ...(rawM as Match),
        id: mId,
        clubId: targetClubId,
        score1: Number(rawM.score1) || 0,
        score2: Number(rawM.score2) || 0,
        startTime: Number(rawM.startTime) || Date.now()
      };
    }

    const computedPlayers = computeAllPlayersStats(importedPlayers, importedMatches, importedTournaments);
    lastFinishSnapshot = null;

    set((state) => ({
      currentClub: {
        ...state.currentClub,
        name: typeof parsed.club?.name === 'string' && parsed.club.name.trim() ? parsed.club.name.trim() : state.currentClub.name,
        logoUrl: typeof parsed.club?.logoUrl === 'string' && parsed.club.logoUrl ? parsed.club.logoUrl : state.currentClub.logoUrl
      },
      players: computedPlayers,
      tables: importedTables,
      tournaments: importedTournaments,
      matches: importedMatches,
      activeMatchId: null,
      canUndoLastFinish: false
    }));

    return {
      ok: true,
      message: `Sauvegarde restaurée (${Object.keys(computedPlayers).length} joueurs, ${Object.keys(importedTables).length} billards, ${Object.keys(importedTournaments).length} tournois, ${Object.keys(importedMatches).length} matchs).`
    };
  }
}));

