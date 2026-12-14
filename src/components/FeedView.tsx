import React, { useState } from 'react';
import { useStore } from '../store';
import { Activity, Clock, Trophy, Lock, Award, Radio, ExternalLink, Play, Edit3, Users, ChevronDown, ChevronUp, Loader2, Video, X, Share2, Check, Zap } from 'lucide-react';
import TournamentBracketView from './TournamentBracketView';
import LeaderboardView from './LeaderboardView';
import MatchTimerBadge from './MatchTimerBadge';
import { PlayerStatsModal } from './PlayerStatsDashboard';
import { FriendlyMatchModal } from './ScanView';
import { getTournamentQualificationStatus } from '../utils/qualifiers';
import { isByeMatch, isFinalStageMatch, isRealFinishedMatch } from '../utils/bracket';
import { computeTournamentScheduleContext, getMatchStakeInfo, sortTournamentMatchesForScheduling } from '../utils/matchScheduler';
import { fetchFreshMatchForLaunch } from '../sync';
import { Match, Table } from '../types';
import { formatShortDateTime, formatRelativeTime } from '../utils/timeFormat';
import { getClubLogoUrl, defaultClubLogo } from '../utils/logo';
import { getMatchScoringRules, resolveMatchDurationMinutes } from '../utils/rules';
import { extractExternalVideoFromStreamUrl, extractVdoRoomFromStreamUrl, extractWebRtcCamFromStreamUrl, formatEmbedVideoUrl } from '../utils/video';
import WebRtcCameraPlayer from './WebRtcCameraPlayer';

const resolveOverlayHref = (rawStreamUrl?: string): string | undefined => {
  if (!rawStreamUrl) return undefined;
  const idx = rawStreamUrl.indexOf('?overlay=');
  if (idx !== -1 && typeof window !== 'undefined') {
    const cleanPath = window.location.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '');
    const base = (window.location.hostname === 'localhost' && __LAN_URL__) ? __LAN_URL__.replace(/\/+$/, '') : `${window.location.origin}${cleanPath}`;
    return `${base}/${rawStreamUrl.slice(idx)}`;
  }
  return rawStreamUrl;
};

const FeedView: React.FC = () => {
  const { matches, players, tables, tournaments, currentClub, currentUser, startTournamentMatch } = useStore();
  const [subTab, setSubTab] = useState<'live' | 'bracket' | 'leaderboard'>('live');
  const [launchingMatchId, setLaunchingMatchId] = useState<string | null>(null);
  const [showAllQueue, setShowAllQueue] = useState(false);
  const [expandedVideos, setExpandedVideos] = useState<Record<string, boolean>>({});
  const [feedNotice, setFeedNotice] = useState<string | null>(null);
  const [statsPlayerId, setStatsPlayerId] = useState<string | null>(null);
  const [showFriendlyModal, setShowFriendlyModal] = useState(false);
  const [copiedMatchId, setCopiedMatchId] = useState<string | null>(null);

  const handleShareLiveMatch = async (m: Match) => {
    if (typeof window === 'undefined') return;
    const cleanPath = window.location.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '');
    const base = (window.location.hostname === 'localhost' && __LAN_URL__)
      ? __LAN_URL__.replace(/\/+$/, '')
      : `${window.location.origin}${cleanPath}`;
    const shareUrl = `${base}/?match=${encodeURIComponent(m.id)}&club=${encodeURIComponent(currentClub.id)}`;
    const p1Name = players[m.player1Id]?.name || 'Joueur 1';
    const p2Name = players[m.player2Id]?.name || 'Joueur 2';
    const shareText = `🎱 Match en direct : ${p1Name} (${m.score1}) vs ${p2Name} (${m.score2}) — Suivez le score en live !`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${currentClub.name} — Match en direct`,
          text: shareText,
          url: shareUrl
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }

    const payload = `${shareText}\n${shareUrl}`;
    try {
      await navigator.clipboard.writeText(payload);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = payload;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      document.body.removeChild(ta);
    }
    setCopiedMatchId(m.id);
    setTimeout(() => {
      setCopiedMatchId((prev) => (prev === m.id ? null : prev));
    }, 2400);
  };

  const isMe = (playerId?: string) => Boolean(currentUser && playerId && playerId === currentUser);
  const isMyMatch = (m: Match) => isMe(m.player1Id) || isMe(m.player2Id);

  const toggleVideo = (matchId: string) => {
    setExpandedVideos((prev) => ({ ...prev, [matchId]: !prev[matchId] }));
  };

  const allTournaments = Object.values(tournaments);
  const activeTournament = allTournaments.slice().reverse().find(t => t.status === 'ongoing') || null;
  const isFinalStageActive = Boolean(activeTournament?.finalStageLaunched || activeTournament?.settings?.finalStageLaunched);

  const qualifStatus = getTournamentQualificationStatus(activeTournament, matches, players);
  const { hasSureQualifiers } = qualifStatus;

  const allMatches = Object.values(matches).sort((a, b) => (b.endTime || b.startTime || 0) - (a.endTime || a.startTime || 0));
  const liveMatches = allMatches.filter(
    m =>
      m.status === 'playing' &&
      (!m.tournamentId || tournaments[m.tournamentId]?.status === 'ongoing') &&
      Boolean(m.player1Id && m.player2Id && players[m.player1Id] && players[m.player2Id])
  );
  const finishedMatches = allMatches.filter(m => isRealFinishedMatch(m, players)).slice(0, 8);

  const activeTourMatches = activeTournament
    ? activeTournament.matches
        .map(id => matches[id])
        .filter((m): m is Match => Boolean(m) && !isByeMatch(m))
        .filter(m => !(m.status === 'finished' && !isRealFinishedMatch(m, players)))
    : [];
  const finishedTourMatches = activeTourMatches.filter(m => isRealFinishedMatch(m, players));
  const latestActivityTs = finishedTourMatches.reduce((maxTs, m) => Math.max(maxTs, m.endTime || m.startTime || 0), 0)
    || liveMatches.reduce((maxTs, m) => Math.max(maxTs, m.startTime || 0), 0);

  const scheduleContext = activeTournament
    ? computeTournamentScheduleContext(activeTournament, matches, players, tables)
    : null;

  // Assigned table matches waiting to start ('pending' on a billard) so players can start/score without Admin PC
  const readyTableMatches: Array<{ table: Table; match: Match }> = [];
  const assignedPendingIds = new Set<string>();
  const busyLivePlayerIds = new Set<string>();
  liveMatches.forEach(m => {
    if (m.player1Id) busyLivePlayerIds.add(m.player1Id);
    if (m.player2Id) busyLivePlayerIds.add(m.player2Id);
  });

  Object.values(tables)
    .sort((a, b) => a.number - b.number)
    .forEach(table => {
      if (activeTournament?.settings?.tableIds?.length && !activeTournament.settings.tableIds.includes(table.id)) {
        return;
      }
      const directMatch = table.currentMatchId ? matches[table.currentMatchId] : undefined;
      const candidate =
        (directMatch && directMatch.status !== 'finished')
          ? directMatch
          : Object.values(matches).find(
              m => m.tableId === table.id && m.status === 'pending' && (!activeTournament || m.tournamentId === activeTournament.id)
            );
      if (!candidate || candidate.status !== 'pending') return;
      if (!candidate.player1Id || !candidate.player2Id || !players[candidate.player1Id] || !players[candidate.player2Id]) return;
      if (isFinalStageActive && candidate.tournamentId === activeTournament?.id && !isFinalStageMatch(candidate)) return;
      if (assignedPendingIds.has(candidate.id)) return;
      if (busyLivePlayerIds.has(candidate.player1Id) || busyLivePlayerIds.has(candidate.player2Id)) return;

      assignedPendingIds.add(candidate.id);
      readyTableMatches.push({ table, match: candidate });
    });

  const waitingQueueMatches: Match[] = activeTournament && scheduleContext
    ? sortTournamentMatchesForScheduling(
        activeTourMatches.filter(m => {
          if (m.status !== 'pending') return false;
          if (!m.player1Id || !m.player2Id || !players[m.player1Id] || !players[m.player2Id]) return false;
          if (isFinalStageActive && !isFinalStageMatch(m)) return false;
          if (assignedPendingIds.has(m.id) || m.tableId) return false;
          return true;
        }),
        scheduleContext
      )
    : [];

  const handleStartOrResumeMatch = async (match: Match, tableId?: string) => {
    if (launchingMatchId) return;
    setLaunchingMatchId(match.id);
    setFeedNotice(null);
    try {
      const freshMatch = await fetchFreshMatchForLaunch(match.id, tableId);
      const target = freshMatch || match;
      if (target.status === 'finished') {
        setFeedNotice('Ce match vient déjà d’être terminé.');
        return;
      }
      if (target.status === 'pending') {
        const effTableId = target.tableId || tableId || Object.values(useStore.getState().tables).find(t => t.currentMatchId === target.id)?.id;
        if (!effTableId) {
          setFeedNotice("Aucun billard n'est encore assigné à ce match.");
          return;
        }
        startTournamentMatch(target.id, true);
      } else {
        useStore.setState({ activeMatchId: target.id });
      }
    } catch {
      setFeedNotice('Impossible de synchroniser ce match pour le moment.');
    } finally {
      setLaunchingMatchId(null);
    }
  };

  const renderPlayerName = (playerId: string, align: 'left' | 'right', highlightWin?: boolean) => {
    const p = players[playerId];
    const me = isMe(playerId);
    return (
      <button
        type="button"
        onClick={() => p && setStatsPlayerId(p.id)}
        style={{
          background: 'transparent',
          border: 'none',
          padding: 0,
          margin: 0,
          color: me ? '#34D399' : (highlightWin === false ? 'var(--text-muted)' : '#FFFFFF'),
          fontWeight: me || highlightWin ? 800 : 600,
          fontSize: 'inherit',
          fontFamily: 'inherit',
          cursor: 'pointer',
          textAlign: align,
          maxWidth: '100%',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          justifyContent: align === 'right' ? 'flex-end' : 'flex-start'
        }}
        title={`Voir les stats de ${p?.name || ''}`}
      >
        {align === 'right' && me && (
          <span style={{ fontSize: '0.62rem', background: 'rgba(16, 185, 129, 0.28)', color: '#34D399', border: '1px solid rgba(52, 211, 153, 0.5)', padding: '0 4px', borderRadius: '4px', fontWeight: 900, flexShrink: 0 }}>
            Moi
          </span>
        )}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {p?.name}
        </span>
        {align === 'left' && me && (
          <span style={{ fontSize: '0.62rem', background: 'rgba(16, 185, 129, 0.28)', color: '#34D399', border: '1px solid rgba(52, 211, 153, 0.5)', padding: '0 4px', borderRadius: '4px', fontWeight: 900, flexShrink: 0 }}>
            Moi
          </span>
        )}
      </button>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', width: '100%' }}>
      {/* Club Header Banner */}
      <div
        className="mcb-dark-panel"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.7rem',
          background: 'rgba(5, 22, 20, 0.88)',
          border: '1px solid var(--border-color)',
          padding: '0.75rem 1rem',
          borderRadius: '14px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.3)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', minWidth: 0 }}>
          <div style={{
            background: '#fff',
            padding: '3px 8px',
            borderRadius: '10px',
            boxShadow: '0 2px 10px rgba(0,0,0,0.3)',
            display: 'flex',
            alignItems: 'center',
            flexShrink: 0
          }}>
            <img src={getClubLogoUrl(currentClub.logoUrl)} alt={currentClub.name} style={{ height: '34px', objectFit: 'contain' }} onError={(e) => { e.currentTarget.src = defaultClubLogo; }} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 900, fontSize: '1.1rem', color: 'var(--accent-primary)', letterSpacing: '-0.3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {currentClub.name}
            </div>
            <div style={{ fontSize: '0.74rem', color: '#CCFBF1' }}>
              Direct live &amp; Résultats en temps réel
            </div>
          </div>
        </div>

        {activeTournament && (
          <span style={{
            background: 'rgba(16, 185, 129, 0.18)',
            color: '#FBBF24',
            padding: '4px 10px',
            borderRadius: '12px',
            fontSize: '0.74rem',
            fontWeight: 800,
            border: '1px solid rgba(52, 211, 153, 0.4)',
            maxWidth: '100%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}>
            {activeTournament.name}
          </span>
        )}
      </div>

      {/* View Switcher: Live vs Bracket vs Leaderboard */}
      <div
        className="mcb-dark-panel"
        style={{
          display: 'flex',
          gap: '0.4rem',
          background: 'rgba(5, 22, 20, 0.85)',
          padding: '4px',
          borderRadius: '12px',
          border: '1px solid var(--border-color)'
        }}
      >
        <button
          type="button"
          onClick={() => {
            setFeedNotice(null);
            setSubTab('live');
          }}
          style={{
            flex: 1,
            background: subTab === 'live' ? 'var(--accent-primary)' : 'transparent',
            color: subTab === 'live' ? '#041311' : '#CCFBF1',
            fontWeight: 800,
            border: 'none',
            padding: '0.58rem 0.4rem',
            borderRadius: '8px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.35rem',
            fontSize: '0.8rem',
            transition: 'all 0.2s'
          }}
        >
          <Activity size={15} /> Live
        </button>
        <button
          type="button"
          aria-disabled={!hasSureQualifiers}
          onClick={() => {
            if (!hasSureQualifiers) {
              setFeedNotice("L'arbre des phases finales est verrouillé : aucun joueur n'est encore mathématiquement qualifié.");
              return;
            }
            setFeedNotice(null);
            setSubTab('bracket');
          }}
          style={{
            flex: 1,
            background: subTab === 'bracket' ? 'var(--accent-primary)' : 'transparent',
            color: subTab === 'bracket' ? '#041311' : (hasSureQualifiers ? '#CCFBF1' : 'rgba(204, 251, 241, 0.45)'),
            fontWeight: 800,
            border: 'none',
            padding: '0.58rem 0.4rem',
            borderRadius: '8px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.35rem',
            fontSize: '0.8rem',
            opacity: hasSureQualifiers ? 1 : 0.72,
            transition: 'all 0.2s'
          }}
          title={hasSureQualifiers ? 'Voir les phases finales' : 'Verrouillé : aucun qualifié mathématiquement certain'}
        >
          {hasSureQualifiers ? <Trophy size={15} /> : <Lock size={15} />}
          Finales
        </button>
        <button
          type="button"
          onClick={() => {
            setFeedNotice(null);
            setSubTab('leaderboard');
          }}
          style={{
            flex: 1,
            background: subTab === 'leaderboard' ? 'var(--accent-primary)' : 'transparent',
            color: subTab === 'leaderboard' ? '#041311' : '#CCFBF1',
            fontWeight: 800,
            border: 'none',
            padding: '0.58rem 0.4rem',
            borderRadius: '8px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.35rem',
            fontSize: '0.8rem',
            transition: 'all 0.2s'
          }}
        >
          <Award size={15} /> Classement
        </button>
      </div>

      {/* Inline explanation / notice banner */}
      {feedNotice && (
        <div
          role="status"
          style={{
            background: 'rgba(251, 191, 36, 0.16)',
            border: '1px solid rgba(251, 191, 36, 0.45)',
            borderRadius: '12px',
            padding: '0.7rem 0.9rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            fontSize: '0.82rem',
            fontWeight: 700,
            color: 'var(--text-primary)'
          }}
        >
          <span>{feedNotice}</span>
          <button
            type="button"
            onClick={() => setFeedNotice(null)}
            aria-label="Fermer"
            style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: '2px', display: 'inline-flex' }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {subTab === 'bracket' ? (
        <div style={{ overflowX: 'auto', paddingBottom: '1rem' }}>
          <TournamentBracketView />
        </div>
      ) : subTab === 'leaderboard' ? (
        <div style={{ paddingBottom: '1rem' }}>
          <LeaderboardView compact={true} />
        </div>
      ) : (
        <>
          {/* Résumé en direct du tournoi & dernière activité */}
          {activeTournament && (
            <div
              className="glass-card"
              style={{
                padding: '0.9rem 1.05rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                <span style={{ fontWeight: 800, fontSize: '0.9rem', color: '#fff' }}>
                  Avancement : {finishedTourMatches.length} / {activeTourMatches.length} matchs
                </span>
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--accent-primary)', background: 'rgba(251, 191, 36, 0.15)', padding: '2px 8px', borderRadius: '10px' }}>
                  {isFinalStageActive ? '🏆 Phase finale' : `${qualifStatus.numQualifiers} qualifiés`}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem', fontSize: '0.78rem', color: '#CCFBF1' }}>
                <span>
                  {latestActivityTs > 0
                    ? `${finishedTourMatches.length > 0 ? 'Dernier match validé' : 'Dernier match lancé'} : ${formatShortDateTime(latestActivityTs)} (${formatRelativeTime(latestActivityTs)})`
                    : 'Aucune activité enregistrée pour le moment'}
                </span>
                {liveMatches.length === 0 && readyTableMatches.length > 0 && (
                  <span style={{ color: '#fbbf24', fontWeight: 700 }}>
                    En attente de lancement sur {readyTableMatches.length} billard{readyTableMatches.length > 1 ? 's' : ''}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Matchs appelés sur les billards (démarrables sans PC gérant) */}
          {readyTableMatches.length > 0 && (
            <div>
              <h2 style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.8rem', fontSize: '1.25rem' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <Play size={20} color="#fbbf24" />
                  À démarrer sur les billards
                </span>
                <span style={{ fontSize: '0.75rem', background: 'rgba(251, 191, 36, 0.16)', color: '#D97706', padding: '2px 8px', borderRadius: '10px', fontWeight: 800, border: '1px solid rgba(251, 191, 36, 0.4)' }}>
                  {readyTableMatches.length} prêt{readyTableMatches.length > 1 ? 's' : ''}
                </span>
              </h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                {readyTableMatches.map(({ table, match }) => {
                  const matchTour = match.tournamentId ? tournaments[match.tournamentId] : activeTournament;
                  const { formatLabel } = getMatchScoringRules(match, matchTour, players);
                  const stakeInfo = scheduleContext && match.tournamentId === activeTournament?.id
                    ? getMatchStakeInfo(match, scheduleContext)
                    : null;
                  const isBusy = launchingMatchId === match.id;
                  const mine = isMyMatch(match);

                  return (
                    <div
                      key={match.id}
                      className="glass-card"
                      style={{
                        position: 'relative',
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.8rem',
                        border: mine ? '2px solid #34D399' : '1px solid rgba(251, 191, 36, 0.45)'
                      }}
                    >
                      <div style={{ position: 'absolute', top: 0, left: 0, width: '4px', height: '100%', background: mine ? '#34D399' : '#fbbf24' }} />

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem', fontSize: '0.8rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 800, color: '#fbbf24' }}>
                            {table.name || `Billard ${table.number}`}
                          </span>
                          {mine && (
                            <span style={{ background: 'rgba(16, 185, 129, 0.25)', color: '#34D399', border: '1px solid rgba(52, 211, 153, 0.5)', padding: '1px 7px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: 900 }}>
                              Mon match
                            </span>
                          )}
                          {match.poolName && (
                            <span style={{ background: 'rgba(251, 191, 36, 0.14)', color: 'var(--accent-primary)', padding: '2px 7px', borderRadius: '6px', fontSize: '0.72rem', fontWeight: 700 }}>
                              {match.poolName}
                            </span>
                          )}
                          {stakeInfo && (
                            <span style={{ background: stakeInfo.badgeBg, color: stakeInfo.badgeColor, border: `1px solid ${stakeInfo.badgeBorder}`, padding: '2px 7px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: 700 }}>
                              {stakeInfo.label}
                            </span>
                          )}
                        </div>
                        {formatLabel && (
                          <span style={{ background: 'rgba(255,255,255,0.1)', color: '#CCFBF1', padding: '2px 7px', borderRadius: '6px', fontSize: '0.72rem' }}>
                            {formatLabel}
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px', fontSize: '0.96rem' }}>
                          {renderPlayerName(match.player1Id, 'right', true)}
                          {Boolean(match.handicapP1 && match.handicapP1 > 0) && (
                            <span style={{ fontSize: '0.72rem', color: 'var(--accent-primary)', fontWeight: 800, flexShrink: 0 }}>+{match.handicapP1}</span>
                          )}
                        </div>
                        <div style={{ padding: '0 0.5rem', fontSize: '1.05rem', fontWeight: 900, color: '#fbbf24', flexShrink: 0 }}>
                          VS
                        </div>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: '4px', fontSize: '0.96rem' }}>
                          {renderPlayerName(match.player2Id, 'left', true)}
                          {Boolean(match.handicapP2 && match.handicapP2 > 0) && (
                            <span style={{ fontSize: '0.72rem', color: 'var(--accent-primary)', fontWeight: 800, flexShrink: 0 }}>+{match.handicapP2}</span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        className="btn btn-neon"
                        disabled={Boolean(launchingMatchId)}
                        onClick={() => handleStartOrResumeMatch(match, table.id)}
                        style={{
                          width: '100%',
                          justifyContent: 'center',
                          padding: '0.72rem 1rem',
                          fontWeight: 800,
                          fontSize: '0.9rem'
                        }}
                      >
                        {isBusy ? <Loader2 size={17} className="animate-spin" /> : <Play size={17} />}
                        {isBusy ? 'Synchronisation…' : 'Démarrer & Saisir le score'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.85rem' }}>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0, fontSize: '1.25rem' }}>
                <Activity size={22} color="var(--accent-primary)" />
                Live au Club
              </h2>
              <button
                type="button"
                className="btn btn-outline btn-inline"
                onClick={() => setShowFriendlyModal(true)}
                style={{ padding: '5px 10px', fontSize: '0.76rem', fontWeight: 800, gap: '4px', borderRadius: '10px' }}
              >
                <Zap size={13} /> Défi Libre
              </button>
            </div>

            {liveMatches.length === 0 ? (
              <div className="glass-card" style={{ textAlign: 'center', padding: '1.35rem', color: '#CCFBF1' }}>
                {readyTableMatches.length > 0
                  ? 'Aucun match encore démarré — utilisez « Démarrer & Saisir le score » ci-dessus sur le billard concerné.'
                  : 'Aucun match en cours'}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                {liveMatches.map(m => {
                  const tableObj = m.tableId ? tables[m.tableId] : undefined;
                  const matchTour = m.tournamentId ? tournaments[m.tournamentId] : activeTournament;
                  const { formatLabel } = getMatchScoringRules(m, matchTour, players);
                  const rawStreamUrl = m.liveStreamUrl || tableObj?.liveStreamUrl;
                  const extVideo = extractExternalVideoFromStreamUrl(rawStreamUrl);
                  const webrtcCam = extractWebRtcCamFromStreamUrl(rawStreamUrl);
                  const vdoRoom = extractVdoRoomFromStreamUrl(rawStreamUrl);
                  const hasLiveVideo = Boolean(extVideo || webrtcCam || vdoRoom);
                  const isVideoOpen = Boolean(expandedVideos[m.id]);
                  const overlayHref = resolveOverlayHref(rawStreamUrl);
                  const isBusy = launchingMatchId === m.id;
                  const mine = isMyMatch(m);

                  return (
                    <div
                      key={m.id}
                      className="glass-card"
                      style={{
                        position: 'relative',
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.8rem',
                        border: mine ? '2px solid #34D399' : undefined
                      }}
                    >
                      <div style={{ position: 'absolute', top: 0, left: 0, width: '4px', height: '100%', background: mine ? '#34D399' : 'var(--accent-primary)', boxShadow: 'var(--shadow-neon)' }} />

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem', fontSize: '0.8rem', color: '#CCFBF1' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700, color: '#fff' }}>
                            {tableObj ? (tableObj.name || `Table ${tableObj.number}`) : 'Live'}
                          </span>
                          {mine && (
                            <span style={{ background: 'rgba(16, 185, 129, 0.25)', color: '#34D399', border: '1px solid rgba(52, 211, 153, 0.5)', padding: '1px 7px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: 900 }}>
                              Mon match
                            </span>
                          )}
                          {m.isFriendly && (
                            <span style={{ background: 'rgba(56, 189, 248, 0.2)', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.45)', padding: '1px 7px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: 800 }}>
                              ⚡ Libre
                            </span>
                          )}
                          {m.forfeitPlayerId && (
                            <span style={{ background: 'rgba(239, 68, 68, 0.22)', color: '#fca5a5', border: '1px solid rgba(239, 68, 68, 0.45)', padding: '1px 6px', borderRadius: '6px', fontSize: '0.68rem', fontWeight: 900 }}>
                              WO
                            </span>
                          )}
                          {formatLabel && (
                            <span style={{ background: 'rgba(255,255,255,0.1)', padding: '2px 7px', borderRadius: '6px', fontSize: '0.72rem' }}>
                              {formatLabel}
                            </span>
                          )}
                          <MatchTimerBadge
                            startTime={m.startTime}
                            durationMinutes={m.durationMinutes ?? resolveMatchDurationMinutes(m, matchTour)}
                            status={m.status}
                            size="sm"
                            showElapsedWhenUnlimited={true}
                          />
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          {overlayHref && (
                            <a
                              href={overlayHref}
                              target="_blank"
                              rel="noreferrer"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                background: 'rgba(255, 34, 68, 0.22)',
                                border: '1px solid rgba(255, 34, 68, 0.5)',
                                color: '#fca5a5',
                                padding: '2px 8px',
                                borderRadius: '8px',
                                fontSize: '0.72rem',
                                fontWeight: 800,
                                textDecoration: 'none'
                              }}
                            >
                              <Radio size={12} /> TV <ExternalLink size={11} />
                            </a>
                          )}
                          <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--accent-primary)', fontWeight: 700 }}>
                            <div style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--accent-primary)', animation: 'pulse 2s infinite' }} />
                            En direct
                          </span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px', fontSize: '0.96rem' }}>
                          {renderPlayerName(m.player1Id, 'right', true)}
                          {Boolean(m.handicapP1 && m.handicapP1 > 0) && (
                            <span style={{ fontSize: '0.7rem', color: 'var(--accent-primary)', fontWeight: 800, flexShrink: 0 }}>+{m.handicapP1}</span>
                          )}
                        </div>
                        <div style={{ padding: '0 0.65rem', fontSize: '1.5rem', fontWeight: 900, flexShrink: 0 }} className="text-gradient">
                          {m.score1} - {m.score2}
                        </div>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: '4px', fontSize: '0.96rem' }}>
                          {renderPlayerName(m.player2Id, 'left', true)}
                          {Boolean(m.handicapP2 && m.handicapP2 > 0) && (
                            <span style={{ fontSize: '0.7rem', color: 'var(--accent-primary)', fontWeight: 800, flexShrink: 0 }}>+{m.handicapP2}</span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={Boolean(launchingMatchId)}
                          onClick={() => handleStartOrResumeMatch(m, m.tableId)}
                          style={{
                            flex: 1,
                            minWidth: '150px',
                            justifyContent: 'center',
                            padding: '0.55rem 0.8rem',
                            fontSize: '0.82rem',
                            fontWeight: 700
                          }}
                        >
                          {isBusy ? <Loader2 size={15} className="animate-spin" /> : <Edit3 size={15} />}
                          {isBusy ? 'Chargement…' : 'Saisir / Terminer'}
                        </button>

                        {/* Click-to-play Live Video toggle (avoids loading all iframes/WebRTC at once) */}
                        {hasLiveVideo && (
                          <button
                            type="button"
                            className="btn btn-surface btn-inline"
                            onClick={() => toggleVideo(m.id)}
                            style={{
                              padding: '0.55rem 0.8rem',
                              fontSize: '0.8rem',
                              fontWeight: 800,
                              borderRadius: '12px',
                              borderColor: isVideoOpen ? 'rgba(239, 68, 68, 0.5)' : 'rgba(52, 211, 153, 0.5)',
                              color: isVideoOpen ? '#fca5a5' : '#34D399'
                            }}
                          >
                            <Video size={15} />
                            {isVideoOpen ? 'Masquer' : 'Regarder le direct'}
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-surface btn-inline"
                          onClick={() => handleShareLiveMatch(m)}
                          style={{
                            padding: '0.55rem 0.75rem',
                            fontSize: '0.78rem',
                            fontWeight: 800,
                            borderRadius: '12px',
                            gap: '4px'
                          }}
                          title="Partager ce match sur Facebook ou WhatsApp"
                        >
                          {copiedMatchId === m.id ? <Check size={14} color="#34D399" /> : <Share2 size={14} />}
                          {copiedMatchId === m.id ? 'Copié' : 'Partager'}
                        </button>
                      </div>

                      {hasLiveVideo && isVideoOpen && (
                        <div style={{ position: 'relative', width: '100%', paddingTop: '56.25%', background: '#000', borderRadius: '10px', overflow: 'hidden', border: '1px solid rgba(255,255,255,0.12)' }}>
                          {extVideo ? (
                            <iframe
                              src={formatEmbedVideoUrl(extVideo)}
                              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                              allowFullScreen
                              referrerPolicy="strict-origin-when-cross-origin"
                              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none' }}
                              title={`Live ${players[m.player1Id]?.name} vs ${players[m.player2Id]?.name}`}
                            />
                          ) : webrtcCam ? (
                            <WebRtcCameraPlayer
                              clubId={currentClub.id}
                              cameraId={webrtcCam}
                              muted={true}
                              fill={true}
                              title={`Caméra ${tableObj ? (tableObj.name || `Table ${tableObj.number}`) : 'Live'}`}
                            />
                          ) : vdoRoom ? (
                            <iframe
                              src={`https://vdo.ninja/?view=${encodeURIComponent(vdoRoom)}&cleanoutput&autoplay&muted`}
                              allow="autoplay; camera; microphone; fullscreen; picture-in-picture"
                              allowFullScreen
                              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none' }}
                              title={`Caméra ${tableObj ? (tableObj.name || `Table ${tableObj.number}`) : 'Live'}`}
                            />
                          ) : null}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* File d'attente des matchs restants */}
          {activeTournament && waitingQueueMatches.length > 0 && scheduleContext && (
            <div>
              <h2 style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.8rem', fontSize: '1.25rem' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <Users size={20} color="var(--accent-secondary)" />
                  Prochains matchs
                </span>
                <span style={{ fontSize: '0.75rem', background: 'rgba(16, 185, 129, 0.14)', color: 'var(--accent-secondary)', padding: '2px 8px', borderRadius: '10px', fontWeight: 700, border: '1px solid rgba(16, 185, 129, 0.35)' }}>
                  {waitingQueueMatches.length} en attente
                </span>
              </h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {(showAllQueue ? waitingQueueMatches : waitingQueueMatches.slice(0, 5)).map((m, idx) => {
                  const stakeInfo = getMatchStakeInfo(m, scheduleContext);
                  const mine = isMyMatch(m);
                  return (
                    <div
                      key={m.id}
                      className="mcb-surface-card"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.35rem',
                        padding: '0.75rem 0.9rem',
                        background: 'var(--bg-surface)',
                        borderRadius: '12px',
                        border: mine ? '1.5px solid #34D399' : '1px solid rgba(45, 212, 191, 0.25)'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#CCFBF1' }}>
                          #{idx + 1}{m.poolName ? ` • ${m.poolName}` : ''}{mine ? ' • Mon match' : ''}
                        </span>
                        <span style={{ fontSize: '0.68rem', fontWeight: 700, background: stakeInfo.badgeBg, color: stakeInfo.badgeColor, border: `1px solid ${stakeInfo.badgeBorder}`, padding: '1px 6px', borderRadius: '5px' }}>
                          {stakeInfo.label}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', fontSize: '0.9rem' }}>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px' }}>
                          {renderPlayerName(m.player1Id, 'right', true)}
                          {Boolean(m.handicapP1 && m.handicapP1 > 0) && (
                            <span style={{ fontSize: '0.72rem', color: 'var(--accent-primary)', fontWeight: 800, flexShrink: 0 }}>+{m.handicapP1}</span>
                          )}
                        </div>
                        <span style={{ padding: '0 0.45rem', fontSize: '0.75rem', fontWeight: 800, color: '#CCFBF1', flexShrink: 0 }}>vs</span>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: '4px' }}>
                          {renderPlayerName(m.player2Id, 'left', true)}
                          {Boolean(m.handicapP2 && m.handicapP2 > 0) && (
                            <span style={{ fontSize: '0.72rem', color: 'var(--accent-primary)', fontWeight: 800, flexShrink: 0 }}>+{m.handicapP2}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {waitingQueueMatches.length > 5 && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setShowAllQueue(v => !v)}
                    style={{ justifyContent: 'center', fontSize: '0.82rem', padding: '0.55rem' }}
                  >
                    {showAllQueue ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    {showAllQueue ? 'Réduire la file' : `Afficher toute la file (${waitingQueueMatches.length})`}
                  </button>
                )}
              </div>
            </div>
          )}

          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem', fontSize: '1.25rem' }}>
              <Clock size={22} color="var(--text-muted)" />
              Derniers Résultats
            </h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {finishedMatches.length === 0 ? (
                <p style={{ color: 'var(--text-muted)', textAlign: 'center', fontSize: '0.9rem' }}>Aucun résultat récent</p>
              ) : (
                finishedMatches.map(m => {
                  const p1Win = m.winnerId === m.player1Id;
                  const p2Win = m.winnerId === m.player2Id;
                  const timeLabel = formatShortDateTime(m.endTime || m.startTime);
                  const mine = isMyMatch(m);
                  return (
                    <div
                      key={m.id}
                      className="mcb-surface-card"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.3rem',
                        padding: '0.8rem 0.95rem',
                        background: 'var(--bg-surface)',
                        borderRadius: '12px',
                        border: mine ? '1.5px solid #34D399' : '1px solid rgba(45, 212, 191, 0.2)'
                      }}
                    >
                      {(timeLabel || m.isFriendly || m.forfeitPlayerId) && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '0.7rem', color: '#CCFBF1', fontWeight: 600 }}>
                          {timeLabel && <span>Terminé : {timeLabel}</span>}
                          {m.isFriendly && (
                            <span style={{ background: 'rgba(56, 189, 248, 0.2)', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.45)', padding: '0 6px', borderRadius: '5px', fontSize: '0.66rem', fontWeight: 800 }}>
                              ⚡ Libre
                            </span>
                          )}
                          {m.forfeitPlayerId && (
                            <span style={{ background: 'rgba(239, 68, 68, 0.22)', color: '#fca5a5', border: '1px solid rgba(239, 68, 68, 0.45)', padding: '0 6px', borderRadius: '5px', fontSize: '0.66rem', fontWeight: 900 }}>
                              WO
                            </span>
                          )}
                        </div>
                      )}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', fontSize: '0.92rem' }}>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'flex-end' }}>
                          {renderPlayerName(m.player1Id, 'right', p1Win)}
                        </div>
                        <span style={{ padding: '0 0.6rem', fontWeight: 900, color: '#FBBF24', flexShrink: 0 }}>
                          {m.score1} - {m.score2}
                        </span>
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'flex-start' }}>
                          {renderPlayerName(m.player2Id, 'left', p2Win)}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}

      {statsPlayerId && (
        <PlayerStatsModal playerId={statsPlayerId} onClose={() => setStatsPlayerId(null)} />
      )}
      {showFriendlyModal && (
        <FriendlyMatchModal onClose={() => setShowFriendlyModal(false)} />
      )}
    </div>
  );
};

export default FeedView;
