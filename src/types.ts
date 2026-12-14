export type PlayerLevel = 'Amateur' | 'Prestige' | 'Confirmé';

export type Club = {
  id: string; // ex: 'bc41', 'bc-romorantin'
  name: string; // ex: 'Billard Club 41'
  logoUrl?: string;
};

export type PlayerStats = {
  matchesPlayed: number;
  wins: number;
  losses?: number;
  draws?: number;
  winRate: number;
  setsWon?: number;
  setsLost?: number;
  setDiff?: number;
  tournamentsPlayed?: number;
  tournamentsWon?: number; // 1ère place (+5 pts)
  tournamentsSecond?: number; // 2ème place (+3 pts)
  tournamentsThird?: number; // 3ème place (+2 pts)
  prestigeWins?: number; // Victoires contre un joueur Prestige (+1 pt bonus)
  points?: number; // Points de classement général du club
  nemesisId?: string; // Player they lose the most to
  nemesisLosses?: number;
  nemesisLossRate?: number;
  bestFriendId?: string; // Player they play the most with
  bestFriendMatches?: number;
  recentForm?: ('W' | 'L' | 'D')[];
  clubName?: string;
  clubLogoUrl?: string;
};

export type Player = {
  id: string;
  clubId?: string;
  name: string;
  level: PlayerLevel;
  avatarUrl?: string;
  clubName?: string;
  clubLogoUrl?: string;
  stats: PlayerStats;
};

export type Table = {
  id: string;
  clubId?: string;
  number: number;
  name?: string;
  status: 'free' | 'occupied';
  currentMatchId?: string;
  x?: number;
  y?: number;
  liveStreamUrl?: string;
};

export type MatchStage =
  | 'qualif'
  | 'round_of_128'
  | 'round_of_64'
  | 'round_of_32'
  | 'round_of_16'
  | 'quarter'
  | 'semi'
  | 'final'
  | 'third_place';

export type Match = {
  id: string;
  clubId?: string;
  tableId?: string;
  player1Id: string;
  player2Id: string;
  score1: number;
  score2: number;
  status: 'pending' | 'playing' | 'finished';
  startTime: number;
  endTime?: number;
  winnerId?: string;
  tournamentId?: string;
  stage?: MatchStage;
  bracketRound?: number;
  bracketPosition?: number;
  nextMatchId?: string;
  loserMatchId?: string;
  bracketType?: 'winner' | 'loser' | 'grand_final';
  targetSets?: number; // Nombre de manches spécifiques allouées à ce duel
  durationMinutes?: number; // Temps imparti pour ce match (en minutes, 0 ou undefined = illimité)
  handicapP1?: number;
  handicapP2?: number;
  poolName?: string; // Ex: 'Poule A', 'Poule B'
  poolIndex?: number; // Ex: 0, 1
  liveStreamUrl?: string;
  isFriendly?: boolean; // Match libre / défi club hors tournoi
  forfeitPlayerId?: string; // ID du joueur déclaré forfait (WO)
};

export type MatchMetadata = {
  stage?: MatchStage;
  bracketRound?: number;
  bracketPosition?: number;
  nextMatchId?: string;
  loserMatchId?: string;
  bracketType?: 'winner' | 'loser' | 'grand_final';
  targetSets?: number;
  durationMinutes?: number;
  handicapP1?: number;
  handicapP2?: number;
  poolName?: string;
  poolIndex?: number;
  liveStreamUrl?: string;
  isFriendly?: boolean;
  forfeitPlayerId?: string;
};

export type TournamentFormat = 'cartesien' | 'robin' | 'double_ko' | 'double_ko_bracket' | 'direct_ko';

export type TournamentSettings = {
  tableIds: string[]; // IDs des billards physiquement alloués au tournoi
  qualifNbSets: number;
  qualifNbSetsAmateur?: number; // Manches Amateur vs Amateur en qualif
  qualifNbSetsPrestige?: number; // Manches Prestige vs Prestige en qualif
  qualifNbSetsMixed?: number; // Manches Amateur vs Prestige en qualif
  qualifIsWinningSets: boolean; // true = "première à X", false = "jouer X manches fixes"
  qualifNbQualifiers: number; // sortants par poule / qualifiés
  qualifNbPoules?: number; // Nombre de poules (ex: 1, 2, 3, 4...). Par défaut 1
  poolsDistribution?: Record<string, string[]>; // { 'Poule A': [p1, p2...], 'Poule B': [...] }
  qualifHandicapAmateurSets?: number; // 0 = aucun, 1 = +1 manche d'avance pour Amateur vs Prestige en qualif
  finalNbSets: number;
  finalNbSetsAmateur?: number; // Manches Amateur vs Amateur en phase finale
  finalNbSetsPrestige?: number; // Manches Prestige vs Prestige en phase finale
  finalNbSetsMixed?: number; // Manches Amateur vs Prestige en phase finale
  finalIsWinningSets: boolean;
  finalHandicapAmateurSets?: number; // 0 = aucun, 1 = +1 manche d'avance pour Amateur vs Prestige en phase finale
  seedByMerit: boolean; // Tirage au mérite
  finalStageLaunched?: boolean;
  handicapAmateurSets?: number; // Rétrocompatibilité globale
  hasThirdPlaceMatch?: boolean; // Petite finale pour la 3ème place

  // Temps imparti par match (en minutes, 0 ou undefined = sans limite)
  matchDurationMinutes?: number;
  qualifMatchDurationMinutes?: number;
  finalMatchDurationMinutes?: number;
  grandFinalMatchDurationMinutes?: number;
  thirdPlaceMatchDurationMinutes?: number;

  // Configuration spécifique Grande Finale
  grandFinalCustom?: boolean;
  grandFinalIsWinningSets?: boolean;
  grandFinalNbSets?: number;
  grandFinalNbSetsAmateur?: number;
  grandFinalNbSetsPrestige?: number;
  grandFinalNbSetsMixed?: number;
  grandFinalHandicapAmateurSets?: number;

  // Configuration spécifique Petite Finale (3ème place)
  thirdPlaceCustom?: boolean;
  thirdPlaceIsWinningSets?: boolean;
  thirdPlaceNbSets?: number;
  thirdPlaceNbSetsAmateur?: number;
  thirdPlaceNbSetsPrestige?: number;
  thirdPlaceNbSetsMixed?: number;
  thirdPlaceHandicapAmateurSets?: number;

  // Métadonnées compactes des matchs stockées dans le JSONB settings (compatible schéma SQL minimal)
  matchMeta?: Record<string, MatchMetadata>;
  // Liens live par billard persistés en JSONB
  tableLiveStreams?: Record<string, string>;
};

export type Tournament = {
  id: string;
  clubId?: string;
  name: string;
  format: TournamentFormat;
  status: 'upcoming' | 'ongoing' | 'finished';
  participants: string[]; // Player IDs
  settings?: TournamentSettings;
  matches: string[]; // Match IDs
  finalStageLaunched?: boolean;
};
