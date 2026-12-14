import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, '..', '.test-dist', 'utils');
const require = createRequire(import.meta.url);

const { isPlayerPrestige, getMatchHandicap } = require(path.join(distDir, 'handicap.js'));
const {
  getMaxAllowedQualifHandicap,
  getMaxAllowedFinalHandicap,
  resolveDuelTargetSets,
  clampMatchScores
} = require(path.join(distDir, 'rules.js'));
const {
  buildBracketMatches,
  isRealFinishedMatch,
  isByeMatch
} = require(path.join(distDir, 'bracket.js'));
const { buildDoubleKOBracketMatches } = require(path.join(distDir, 'doubleBracket.js'));
const { getTournamentQualificationStatus } = require(path.join(distDir, 'qualifiers.js'));
const { computeAllPlayersStats, createDefaultPlayerStats } = require(path.join(distDir, 'playerStats.js'));
const {
  getPlayerHistory,
  getH2H,
  getCurrentStreak,
  getBestWinStreak,
  getBadges
} = require(path.join(distDir, 'matchInsights.js'));

function makePlayer(id, name, level = 'Amateur') {
  return {
    id,
    clubId: 'bc41',
    name,
    level,
    stats: createDefaultPlayerStats()
  };
}

function makePlayersMap(count, prestigeIndices = []) {
  const players = {};
  const ids = [];
  for (let i = 1; i <= count; i++) {
    const id = `p${i}`;
    ids.push(id);
    players[id] = makePlayer(id, `Joueur ${i}`, prestigeIndices.includes(i) ? 'Prestige' : 'Amateur');
  }
  return { players, ids };
}

// ---------------------------------------------------------------------------
// 1. Handicaps & Prestige / Confirmé
// ---------------------------------------------------------------------------
test('handicap.ts : Confirmé est traité comme Prestige et plafonné correctement', () => {
  assert.equal(isPlayerPrestige('Prestige'), true);
  assert.equal(isPlayerPrestige('Confirmé'), true);
  assert.equal(isPlayerPrestige('Amateur'), false);

  assert.deepEqual(getMatchHandicap('Amateur', 'Prestige', 2), { h1: 2, h2: 0 });
  assert.deepEqual(getMatchHandicap('Confirmé', 'Amateur', 2), { h1: 0, h2: 2 });
  assert.deepEqual(getMatchHandicap('Prestige', 'Confirmé', 2), { h1: 0, h2: 0 });
  assert.deepEqual(getMatchHandicap('Amateur', 'Prestige', 3, 1), { h1: 1, h2: 0 });
});

test('rules.ts : resolveDuelTargetSets reconnaît Confirmé comme Prestige', () => {
  const settings = {
    tableIds: ['t1'],
    qualifNbSets: 2,
    qualifNbSetsAmateur: 2,
    qualifNbSetsPrestige: 4,
    qualifNbSetsMixed: 3,
    qualifIsWinningSets: true,
    qualifNbQualifiers: 4,
    finalNbSets: 4,
    finalNbSetsAmateur: 3,
    finalNbSetsPrestige: 5,
    finalNbSetsMixed: 4,
    finalIsWinningSets: true,
    seedByMerit: true
  };

  assert.equal(resolveDuelTargetSets('Confirmé', 'Prestige', settings, false), 4);
  assert.equal(resolveDuelTargetSets('Confirmé', 'Amateur', settings, false), 3);
  assert.equal(resolveDuelTargetSets('Confirmé', 'Confirmé', settings, true), 5);
  assert.equal(resolveDuelTargetSets('Amateur', 'Amateur', settings, true), 3);
});

test('rules.ts : handicap plafonné en manches fixes pour ne jamais démarrer terminé', () => {
  assert.equal(getMaxAllowedQualifHandicap(1, false), 0);
  assert.equal(getMaxAllowedQualifHandicap(2, false), 1);
  assert.equal(getMaxAllowedQualifHandicap(3, false), 2);
  assert.equal(getMaxAllowedQualifHandicap(5, false), 3);
  assert.equal(getMaxAllowedFinalHandicap(2, false), 1);
  assert.equal(getMaxAllowedFinalHandicap(3, true), 2);
});

test('rules.ts : clampMatchScores gère manches gagnantes et matchs nuls en manches fixes', () => {
  const winningRules = { maxSets: 3, isWinningSets: true, minScore1: 0, minScore2: 0, formatLabel: '3G' };
  const resWin = clampMatchScores(5, 1, 2, 1, winningRules, 'p1', 'p2');
  assert.equal(resWin.score1, 3);
  assert.equal(resWin.score2, 1);
  assert.equal(resWin.isFinished, true);
  assert.equal(resWin.winnerId, 'p1');

  const fixedRules = { maxSets: 2, isWinningSets: false, minScore1: 0, minScore2: 0, formatLabel: '2F' };
  const resDraw = clampMatchScores(1, 1, 1, 0, fixedRules, 'p1', 'p2');
  assert.equal(resDraw.score1, 1);
  assert.equal(resDraw.score2, 1);
  assert.equal(resDraw.isFinished, true);
  assert.equal(resDraw.winnerId, undefined);
});

// ---------------------------------------------------------------------------
// 2. Bracket Simple KO & isRealFinishedMatch
// ---------------------------------------------------------------------------
test('bracket.ts : isRealFinishedMatch exclut 0-0, Byes et joueurs manquants', () => {
  const players = { p1: makePlayer('p1', 'Alice'), p2: makePlayer('p2', 'Bob') };

  assert.equal(isRealFinishedMatch({
    id: 'm1', player1Id: 'p1', player2Id: 'p2', score1: 0, score2: 0, status: 'finished', startTime: 1
  }, players), false);

  assert.equal(isRealFinishedMatch({
    id: 'm2', player1Id: 'p1', player2Id: 'BYE', score1: 1, score2: 0, status: 'finished', startTime: 1
  }, players), false);

  assert.equal(isByeMatch({
    id: 'm2', player1Id: 'p1', player2Id: 'BYE', score1: 1, score2: 0, status: 'finished', startTime: 1
  }), true);

  assert.equal(isRealFinishedMatch({
    id: 'm3', player1Id: 'p1', player2Id: 'p2', score1: 2, score2: 1, status: 'finished', startTime: 1
  }, players), true);
});

test('bracket.ts : arbre 6 joueurs propage automatiquement les 2 Byes vers les demis', () => {
  const { players, ids } = makePlayersMap(6, [1, 2]);
  const { newMatches } = buildBracketMatches({
    tournamentId: 't1',
    clubId: 'bc41',
    qualifiers: ids,
    handicapAmateurSets: 1,
    finalNbSets: 3,
    finalIsWinningSets: true,
    hasThirdPlaceMatch: true,
    players
  });

  const quarters = Object.values(newMatches).filter(m => m.stage === 'quarter');
  const semis = Object.values(newMatches).filter(m => m.stage === 'semi');
  const byeQuarters = quarters.filter(q => q.status === 'finished');

  assert.equal(quarters.length, 4);
  assert.equal(byeQuarters.length, 2);
  assert.equal(semis.length, 2);
  // Les deux têtes de série exemptées sont déjà placées en demi-finale
  assert.equal(semis.filter(s => Boolean(s.player1Id || s.player2Id)).length, 2);
});

// ---------------------------------------------------------------------------
// 3. Moteur Double KO (5, 6, 8 joueurs) sans blocage ni collision
// ---------------------------------------------------------------------------
function simulateDoubleKOToCompletion(participantCount, prestigeIndices = []) {
  const { players, ids } = makePlayersMap(participantCount, prestigeIndices);
  const { newMatches } = buildDoubleKOBracketMatches({
    tournamentId: `dko_${participantCount}`,
    clubId: 'bc41',
    participants: ids,
    finalNbSets: 2,
    finalIsWinningSets: false,
    handicapAmateurSets: 3,
    players
  });

  // Vérifier qu'aucun match en manches fixes ne démarre avec un handicap >= targetSets
  Object.values(newMatches).forEach(m => {
    if (m.status === 'pending' && m.player1Id && m.player2Id && m.targetSets) {
      assert.ok((m.handicapP1 || 0) < m.targetSets, `Handicap P1 trop grand sur ${m.id}`);
      assert.ok((m.handicapP2 || 0) < m.targetSets, `Handicap P2 trop grand sur ${m.id}`);
    }
  });

  // Simuler l'exécution de tous les matchs jusqu'à la Grande Finale
  let safety = 0;
  while (safety++ < 100) {
    const playable = Object.values(newMatches).find(
      m => m.status === 'pending' && m.player1Id && m.player2Id
    );
    if (!playable) break;

    const winnerId = playable.player1Id;
    const loserId = playable.player2Id;
    playable.score1 = 2;
    playable.score2 = 0;
    playable.status = 'finished';
    playable.winnerId = winnerId;

    if (playable.nextMatchId && newMatches[playable.nextMatchId]) {
      const nextM = newMatches[playable.nextMatchId];
      if (playable.bracketPosition !== undefined) {
        if (playable.bracketPosition % 2 === 0) {
          assert.ok(!nextM.player1Id || nextM.player1Id === winnerId, `Collision P1 sur ${nextM.id}`);
          nextM.player1Id = winnerId;
        } else {
          assert.ok(!nextM.player2Id || nextM.player2Id === winnerId, `Collision P2 sur ${nextM.id}`);
          nextM.player2Id = winnerId;
        }
      }
    }

    if (playable.loserMatchId && newMatches[playable.loserMatchId]) {
      const loserM = newMatches[playable.loserMatchId];
      if (playable.bracketPosition !== undefined && playable.bracketType === 'winner' && playable.stage !== 'semi') {
        if (playable.bracketPosition % 2 === 0) {
          loserM.player1Id = loserId;
        } else {
          loserM.player2Id = loserId;
        }
      } else {
        if (!loserM.player1Id || loserM.player1Id === loserId) {
          loserM.player1Id = loserId;
        } else if (!loserM.player2Id || loserM.player2Id === loserId) {
          loserM.player2Id = loserId;
        }
      }
    }
  }

  const grandFinal = Object.values(newMatches).find(m => m.bracketType === 'grand_final');
  const stuckPending = Object.values(newMatches).filter(
    m => m.status === 'pending' && Boolean(m.player1Id) !== Boolean(m.player2Id)
  );
  return { newMatches, grandFinal, stuckPending };
}

test('doubleBracket.ts : Double KO 5 joueurs propage les Byes LB jusqu\'à la Grande Finale sans blocage', () => {
  const { grandFinal, stuckPending } = simulateDoubleKOToCompletion(5, [1, 2]);
  assert.ok(grandFinal, 'Grande Finale présente');
  assert.equal(grandFinal.status, 'finished', 'La Grande Finale doit pouvoir être jouée et terminée');
  assert.ok(grandFinal.player1Id && grandFinal.player2Id, 'Grande Finale avec 2 joueurs distincts');
  assert.notEqual(grandFinal.player1Id, grandFinal.player2Id);
  assert.equal(stuckPending.length, 0, 'Aucun match bloqué avec 1 seul joueur en attente');
});

test('doubleBracket.ts : Double KO 6 joueurs atteint la Grande Finale sans collision ni blocage', () => {
  const { grandFinal, stuckPending } = simulateDoubleKOToCompletion(6, [1]);
  assert.ok(grandFinal);
  assert.equal(grandFinal.status, 'finished');
  assert.notEqual(grandFinal.player1Id, grandFinal.player2Id);
  assert.equal(stuckPending.length, 0);
});

test('doubleBracket.ts : Double KO 8 joueurs complet (WB, LB, Finale LB, Grande Finale)', () => {
  const { newMatches, grandFinal, stuckPending } = simulateDoubleKOToCompletion(8, [1, 2, 3, 4]);
  const lbFinal = Object.values(newMatches).find(m => m.bracketType === 'loser' && m.stage === 'third_place');
  assert.ok(lbFinal, 'Finale LB présente');
  assert.equal(lbFinal.status, 'finished');
  assert.ok(grandFinal);
  assert.equal(grandFinal.status, 'finished');
  assert.equal(grandFinal.player2Id, lbFinal.winnerId, 'Le vainqueur Finale LB affronte le vainqueur WB en GF');
  assert.equal(stuckPending.length, 0);
});

// ---------------------------------------------------------------------------
// 4. Qualifications & Multi-Poules
// ---------------------------------------------------------------------------
test('qualifiers.ts : classement poule unique et détection isSure / isEliminated', () => {
  const { players, ids } = makePlayersMap(4);
  const matches = {
    m1: { id: 'm1', tournamentId: 't1', stage: 'qualif', player1Id: 'p1', player2Id: 'p2', score1: 2, score2: 0, status: 'finished', winnerId: 'p1', startTime: 1 },
    m2: { id: 'm2', tournamentId: 't1', stage: 'qualif', player1Id: 'p1', player2Id: 'p3', score1: 2, score2: 0, status: 'finished', winnerId: 'p1', startTime: 2 },
    m3: { id: 'm3', tournamentId: 't1', stage: 'qualif', player1Id: 'p1', player2Id: 'p4', score1: 2, score2: 1, status: 'finished', winnerId: 'p1', startTime: 3 },
    m4: { id: 'm4', tournamentId: 't1', stage: 'qualif', player1Id: 'p2', player2Id: 'p3', score1: 2, score2: 0, status: 'finished', winnerId: 'p2', startTime: 4 },
    m5: { id: 'm5', tournamentId: 't1', stage: 'qualif', player1Id: 'p2', player2Id: 'p4', score1: 2, score2: 1, status: 'finished', winnerId: 'p2', startTime: 5 },
    m6: { id: 'm6', tournamentId: 't1', stage: 'qualif', player1Id: 'p3', player2Id: 'p4', score1: 2, score2: 0, status: 'finished', winnerId: 'p3', startTime: 6 }
  };
  const tour = {
    id: 't1',
    name: 'Test Poule',
    format: 'robin',
    status: 'ongoing',
    participants: ids,
    matches: Object.keys(matches),
    settings: {
      tableIds: ['t1'],
      qualifNbSets: 2,
      qualifIsWinningSets: true,
      qualifNbQualifiers: 2,
      qualifNbPoules: 1,
      finalNbSets: 3,
      finalIsWinningSets: true,
      seedByMerit: true
    }
  };

  const status = getTournamentQualificationStatus(tour, matches, players);
  assert.equal(status.isQualifAllDone, true);
  assert.deepEqual(status.ranking.map(r => r.id), ['p1', 'p2', 'p3', 'p4']);
  assert.equal(status.ranking[0].isSure, true);
  assert.equal(status.ranking[1].isSure, true);
  assert.equal(status.ranking[2].isSure, false);
  assert.equal(status.ranking[3].isSure, false);
});

test('qualifiers.ts : multi-poules (2 poules, 4 qualifiés) ignore les matchs 0-0', () => {
  const { players, ids } = makePlayersMap(6);
  const matches = {
    a1: { id: 'a1', tournamentId: 't2', stage: 'qualif', poolName: 'Poule A', poolIndex: 0, player1Id: 'p1', player2Id: 'p2', score1: 2, score2: 0, status: 'finished', winnerId: 'p1', startTime: 1 },
    a2: { id: 'a2', tournamentId: 't2', stage: 'qualif', poolName: 'Poule A', poolIndex: 0, player1Id: 'p1', player2Id: 'p3', score1: 2, score2: 1, status: 'finished', winnerId: 'p1', startTime: 2 },
    a3: { id: 'a3', tournamentId: 't2', stage: 'qualif', poolName: 'Poule A', poolIndex: 0, player1Id: 'p2', player2Id: 'p3', score1: 0, score2: 0, status: 'finished', startTime: 3 },
    b1: { id: 'b1', tournamentId: 't2', stage: 'qualif', poolName: 'Poule B', poolIndex: 1, player1Id: 'p4', player2Id: 'p5', score1: 2, score2: 0, status: 'finished', winnerId: 'p4', startTime: 4 },
    b2: { id: 'b2', tournamentId: 't2', stage: 'qualif', poolName: 'Poule B', poolIndex: 1, player1Id: 'p4', player2Id: 'p6', score1: 2, score2: 0, status: 'finished', winnerId: 'p4', startTime: 5 },
    b3: { id: 'b3', tournamentId: 't2', stage: 'qualif', poolName: 'Poule B', poolIndex: 1, player1Id: 'p5', player2Id: 'p6', score1: 2, score2: 1, status: 'finished', winnerId: 'p5', startTime: 6 }
  };
  const tour = {
    id: 't2',
    name: 'Multi-Poules',
    format: 'robin',
    status: 'ongoing',
    participants: ids,
    matches: Object.keys(matches),
    settings: {
      tableIds: ['t1', 't2'],
      qualifNbSets: 2,
      qualifIsWinningSets: true,
      qualifNbQualifiers: 4,
      qualifNbPoules: 2,
      poolsDistribution: {
        'Poule A': ['p1', 'p2', 'p3'],
        'Poule B': ['p4', 'p5', 'p6']
      },
      finalNbSets: 3,
      finalIsWinningSets: true,
      seedByMerit: true
    }
  };

  const status = getTournamentQualificationStatus(tour, matches, players);
  assert.equal(status.isMultiPool, true);
  // a3 est 0-0 donc la Poule A n'est pas considérée terminée
  assert.equal(status.isQualifAllDone, false);
  // Les vainqueurs de chaque poule sont en tête (intercalés)
  const top2 = new Set([status.ranking[0].id, status.ranking[1].id]);
  assert.equal(top2.has('p1'), true);
  assert.equal(top2.has('p4'), true);
});

// ---------------------------------------------------------------------------
// 5. Cohérence playerStats.ts & matchInsights.ts (y compris matchs nuls & BYEs)
// ---------------------------------------------------------------------------
test('playerStats.ts : calcul victoires, bonus Prestige, podium et exclusion BYE', () => {
  const players = {
    p1: makePlayer('p1', 'Alice', 'Amateur'),
    p2: makePlayer('p2', 'Bob', 'Prestige'),
    p3: makePlayer('p3', 'Charlie', 'Amateur')
  };
  const matches = {
    m_bye: { id: 'm_bye', tournamentId: 't1', stage: 'semi', player1Id: 'p1', player2Id: 'BYE', score1: 1, score2: 0, status: 'finished', winnerId: 'p1', startTime: 1 },
    m_final: { id: 'm_final_1', tournamentId: 't1', stage: 'final', player1Id: 'p1', player2Id: 'p2', score1: 3, score2: 1, status: 'finished', winnerId: 'p1', startTime: 2, endTime: 20 },
    m_tp: { id: 'm_third_place_1', tournamentId: 't1', stage: 'third_place', player1Id: 'p3', player2Id: 'p2', score1: 2, score2: 1, status: 'finished', winnerId: 'p3', startTime: 3, endTime: 30 }
  };
  const tournaments = {
    t1: { id: 't1', name: 'Open', format: 'direct_ko', status: 'finished', participants: ['p1', 'p2', 'p3'], matches: Object.keys(matches) }
  };

  const computed = computeAllPlayersStats(players, matches, tournaments);
  // p1 : 1 match réel (BYE exclu), 1 victoire vs Prestige (+1 bonus), 1er du tournoi (+5 pts), diff +2
  assert.equal(computed.p1.stats.matchesPlayed, 1);
  assert.equal(computed.p1.stats.wins, 1);
  assert.equal(computed.p1.stats.prestigeWins, 1);
  assert.equal(computed.p1.stats.tournamentsWon, 1);
  // Points = 1*3 (win) + 1 (prestige) + 1 (played) + 5 (1st) + 2 (setDiff) = 12
  assert.equal(computed.p1.stats.points, 12);
  assert.equal(computed.p2.stats.tournamentsSecond, 1);
  assert.equal(computed.p3.stats.tournamentsThird, 1);
});

test('playerStats.ts & matchInsights.ts : un match nul (1-1) n\'est jamais compté comme défaite', () => {
  const players = {
    p1: makePlayer('p1', 'Alice', 'Amateur'),
    p2: makePlayer('p2', 'Bob', 'Amateur')
  };
  const matches = {
    m1: { id: 'm1', player1Id: 'p1', player2Id: 'p2', score1: 2, score2: 0, status: 'finished', winnerId: 'p1', startTime: 10, endTime: 20 },
    m2: { id: 'm2', player1Id: 'p1', player2Id: 'p2', score1: 1, score2: 1, status: 'finished', startTime: 30, endTime: 40 }
  };

  const computed = computeAllPlayersStats(players, matches, {});
  assert.equal(computed.p1.stats.matchesPlayed, 2);
  assert.equal(computed.p1.stats.wins, 1);
  assert.equal(computed.p1.stats.losses, 0);
  assert.equal(computed.p1.stats.draws, 1);
  assert.deepEqual(computed.p1.stats.recentForm, ['W', 'D']);

  const history = getPlayerHistory('p1', matches, players);
  assert.equal(history.length, 2);
  assert.equal(history[1].won, false);
  assert.equal(history[1].draw, true);

  const h2h = getH2H(history);
  assert.equal(h2h.length, 1);
  assert.equal(h2h[0].wins, 1);
  assert.equal(h2h[0].losses, 0);
  assert.equal(h2h[0].draws, 1);

  // Le nul coupe la série en cours
  assert.deepEqual(getCurrentStreak(history), { type: null, length: 0 });
  assert.equal(getBestWinStreak(history), 1);
});

test('matchInsights.ts : cohérence séries et badges (En feu x3, Sans faute, Finale)', () => {
  const players = {
    p1: makePlayer('p1', 'Alice', 'Amateur'),
    p2: makePlayer('p2', 'Bob', 'Prestige')
  };
  const matches = {
    m1: { id: 'm1', player1Id: 'p1', player2Id: 'p2', score1: 2, score2: 0, status: 'finished', winnerId: 'p1', startTime: 1, endTime: 10 },
    m2: { id: 'm2', player1Id: 'p1', player2Id: 'p2', score1: 2, score2: 1, status: 'finished', winnerId: 'p1', startTime: 2, endTime: 20 },
    m3: { id: 'm3', stage: 'final', tournamentId: 't1', player1Id: 'p1', player2Id: 'p2', score1: 3, score2: 1, status: 'finished', winnerId: 'p1', startTime: 3, endTime: 30 }
  };
  const tournaments = {
    t1: { id: 't1', name: 'Final', format: 'direct_ko', status: 'finished', participants: ['p1', 'p2'], matches: ['m3'] }
  };

  const computed = computeAllPlayersStats(players, matches, tournaments);
  const history = getPlayerHistory('p1', matches, computed);
  assert.deepEqual(getCurrentStreak(history), { type: 'W', length: 3 });
  assert.equal(getBestWinStreak(history), 3);

  const badgeIds = getBadges(history, computed.p1).map(b => b.id);
  assert.ok(badgeIds.includes('hot'));
  assert.ok(badgeIds.includes('perfect'));
  assert.ok(badgeIds.includes('finalwin'));
  assert.ok(badgeIds.includes('giantkiller'));
});
