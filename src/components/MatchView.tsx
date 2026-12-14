import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../store';
import { ArrowLeft, ArrowUpDown, Check, CheckCircle2, Flag, Minus, Plus, Radio, Share2 } from 'lucide-react';
import { getMatchScoringRules, resolveMatchDurationMinutes } from '../utils/rules';
import { isFinalStageMatch } from '../utils/bracket';
import MatchTimerBadge from './MatchTimerBadge';
import { formatEmbedVideoUrl, extractExternalVideoFromStreamUrl, extractVdoRoomFromStreamUrl, extractWebRtcCamFromStreamUrl } from '../utils/video';
import BilliardBreakCelebration from './BilliardBreakCelebration';
import WebRtcCameraPlayer from './WebRtcCameraPlayer';
import { APP_VERSION } from '../version';

const getStageBadge = (stage?: string): string | null => {
  if (!stage || stage === 'qualif') return null;
  switch (stage) {
    case 'final': return '🏆 FINALE';
    case 'third_place': return '🥉 PETITE FINALE';
    case 'semi': return '⚔️ DEMI-FINALE';
    case 'quarter': return '🎯 1/4 DE FINALE';
    case 'round_of_16': return '🎯 1/8 DE FINALE';
    case 'round_of_32': return '🎯 1/16 DE FINALE';
    case 'round_of_64': return '🎯 1/32 DE FINALE';
    case 'round_of_128': return '🎯 1/64 DE FINALE';
    case 'winners': return '⚡ WINNERS';
    case 'losers': return '🔁 REPÊCHAGE';
    default: return stage.toUpperCase();
  }
};

const MatchView: React.FC = () => {
  const {
    players,
    matches,
    activeMatchId,
    currentUser,
    updateScore,
    finishMatch,
    tables,
    tournaments,
    currentClub
  } = useStore();

  const match = activeMatchId ? matches[activeMatchId] : undefined;
  const p1 = match?.player1Id ?? '';
  const p2 = match?.player2Id ?? '';
  const score1 = match?.score1 ?? 0;
  const score2 = match?.score2 ?? 0;

  // All hooks MUST be called unconditionally before any early return (Rules of Hooks)
  const [showVideo, setShowVideo] = useState(false);
  const [swapped, setSwapped] = useState<boolean>(() => Boolean(currentUser && p2 && currentUser === p2));
  const [animScore1, setAnimScore1] = useState(false);
  const [animScore2, setAnimScore2] = useState(false);
  const [showCelebration, setShowCelebration] = useState(false);
  const [showFinishModal, setShowFinishModal] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  const prevScore1 = useRef(score1);
  const prevScore2 = useRef(score2);

  const tournament = match?.tournamentId ? tournaments[match.tournamentId] : null;
  const scoringRules = match
    ? getMatchScoringRules(match, tournament, players)
    : { maxSets: 1, isWinningSets: true, minScore1: 0, minScore2: 0, formatLabel: '' };
  const { maxSets: maxScore, isWinningSets, minScore1, minScore2, formatLabel } = scoringRules;

  const isFinished = match?.status === 'finished';
  const canFinish = Boolean(
    match &&
      !isFinished &&
      (isWinningSets
        ? (score1 >= maxScore || score2 >= maxScore)
        : ((score1 + score2) >= maxScore))
  );

  // Sync initial side orientation if currentUser matches p2 when match changes
  useEffect(() => {
    setSwapped(Boolean(currentUser && p2 && currentUser === p2));
    setShowFinishModal(false);
  }, [activeMatchId, currentUser, p2]);

  useEffect(() => {
    if (score1 !== prevScore1.current) {
      prevScore1.current = score1;
      setAnimScore1(true);
      const timer = setTimeout(() => setAnimScore1(false), 450);
      return () => clearTimeout(timer);
    }
  }, [score1]);

  useEffect(() => {
    if (score2 !== prevScore2.current) {
      prevScore2.current = score2;
      setAnimScore2(true);
      const timer = setTimeout(() => setAnimScore2(false), 450);
      return () => clearTimeout(timer);
    }
  }, [score2]);

  useEffect(() => {
    if (canFinish) {
      setShowCelebration(true);
      const timer = setTimeout(() => setShowCelebration(false), 4000);
      return () => clearTimeout(timer);
    }
    setShowCelebration(false);
  }, [canFinish]);

  // Keep smartphone screen awake while scoring at the billiards table (Screen Wake Lock API)
  useEffect(() => {
    if (!match || isFinished) return;
    type WakeLockSentinelLike = { release: () => Promise<void> };
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } })
      : null;
    if (!nav?.wakeLock) return;

    let wakeLockSentinel: WakeLockSentinelLike | null = null;
    let disposed = false;

    const acquire = async () => {
      if (disposed || document.visibilityState !== 'visible') return;
      try {
        wakeLockSentinel = await nav.wakeLock!.request('screen');
      } catch {
        // Silently ignore if denied or unsupported in current context
      }
    };

    acquire();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (wakeLockSentinel) {
        wakeLockSentinel.release().catch(() => {});
        wakeLockSentinel = null;
      }
    };
  }, [match?.id, isFinished]);

  const handleExitScoring = () => {
    useStore.setState({ activeMatchId: null });
  };

  if (!activeMatchId) return null;

  if (!match) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        padding: '2rem',
        textAlign: 'center',
        gap: '1rem'
      }}>
        <div className="glass-card" style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '1rem', alignItems: 'center' }}>
          <h2 style={{ margin: 0 }}>Match introuvable</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
            Ce match a été supprimé ou n&apos;est plus disponible.
          </p>
          <button type="button" className="btn btn-neon" onClick={handleExitScoring}>
            <ArrowLeft size={18} /> Retour au Live
          </button>
        </div>
      </div>
    );
  }

  const table = match.tableId ? tables[match.tableId] : null;
  const rawStreamUrl = match.liveStreamUrl || table?.liveStreamUrl;
  const extVideo = extractExternalVideoFromStreamUrl(rawStreamUrl);
  const webrtcCam = extractWebRtcCamFromStreamUrl(rawStreamUrl);
  const vdoRoom = extractVdoRoomFromStreamUrl(rawStreamUrl);
  const hasLiveVideo = Boolean(extVideo || webrtcCam || vdoRoom);

  const streamUrl = (() => {
    if (!rawStreamUrl) return undefined;
    const idx = rawStreamUrl.indexOf('?overlay=');
    if (idx !== -1 && typeof window !== 'undefined') {
      const cleanPath = window.location.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '');
      const base = (window.location.hostname === 'localhost' && __LAN_URL__) ? __LAN_URL__.replace(/\/+$/, '') : `${window.location.origin}${cleanPath}`;
      return `${base}/${rawStreamUrl.slice(idx)}`;
    }
    return rawStreamUrl;
  })();

  const canIncrement = !isFinished && (
    isWinningSets
      ? (score1 < maxScore && score2 < maxScore)
      : ((score1 + score2) < maxScore)
  );
  const canDecP1 = !isFinished && score1 > minScore1;
  const canDecP2 = !isFinished && score2 > minScore2;

  const handleScore = (playerId: string, delta: number) => {
    if (isFinished) return;
    if (delta > 0 && !canIncrement) return;
    if (delta < 0) {
      if (playerId === p1 && !canDecP1) return;
      if (playerId === p2 && !canDecP2) return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(15);
    }
    updateScore(playerId, delta);
  };

  const isZeroZero = score1 === 0 && score2 === 0;
  const isFinalTie = Boolean(isFinalStageMatch(match) && score1 === score2);
  const finishBlockReason = isZeroZero
    ? 'Impossible de valider un match à 0 - 0 : saisissez au moins une manche jouée.'
    : isFinalTie
    ? 'En phase finale, un match ne peut pas se terminer sur une égalité : un vainqueur est requis.'
    : null;

  const handleConfirmFinish = () => {
    if (finishBlockReason) return;
    setShowFinishModal(false);
    finishMatch();
  };

  const handleShareMatch = async () => {
    if (typeof window === 'undefined') return;
    const cleanPath = window.location.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '');
    const base = (window.location.hostname === 'localhost' && __LAN_URL__)
      ? __LAN_URL__.replace(/\/+$/, '')
      : `${window.location.origin}${cleanPath}`;
    const shareUrl = `${base}/?match=${encodeURIComponent(match.id)}&club=${encodeURIComponent(currentClub.id)}`;
    const shareText = `🎱 Match en direct : ${p1Data.name} (${score1}) vs ${p2Data.name} (${score2}) — Suivez le score en live !`;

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
    setShareCopied(true);
    setTimeout(() => setShareCopied(false), 2400);
  };

  const stageLabel = getStageBadge(match.stage);

  // Build top & bottom player slots according to swap state
  const p1Data = {
    id: p1,
    name: players[p1]?.name || 'Joueur 1',
    level: players[p1]?.level,
    score: score1,
    handicap: match.handicapP1,
    anim: animScore1,
    canDec: canDecP1,
    isMe: Boolean(currentUser && currentUser === p1)
  };
  const p2Data = {
    id: p2,
    name: players[p2]?.name || 'Joueur 2',
    level: players[p2]?.level,
    score: score2,
    handicap: match.handicapP2,
    anim: animScore2,
    canDec: canDecP2,
    isMe: Boolean(currentUser && currentUser === p2)
  };

  const topPlayer = swapped ? p1Data : p2Data;
  const bottomPlayer = swapped ? p2Data : p1Data;

  const winnerPreview =
    score1 > score2 ? p1Data.name : score2 > score1 ? p2Data.name : null;

  const roundBtnStyle = (disabled: boolean, size: number): React.CSSProperties => ({
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: '50%',
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.35 : 1,
    transition: 'transform 0.15s ease, opacity 0.15s ease'
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto', position: 'relative' }}>
      <BilliardBreakCelebration active={showCelebration} />

      {/* Top Bar */}
      <div style={{
        padding: 'calc(0.85rem + env(safe-area-inset-top, 0px)) 1rem 0.85rem',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '0.5rem',
        borderBottom: '1px solid var(--border-color)',
        flexShrink: 0,
        flexWrap: 'wrap'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleExitScoring}
            className="btn btn-outline btn-inline"
            style={{
              padding: '5px 9px',
              fontSize: '0.78rem',
              gap: '4px',
              borderRadius: '10px'
            }}
            title="Quitter le scoring sans terminer le match"
          >
            <ArrowLeft size={15} /> Retour
          </button>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <div style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: isFinished ? '#10B981' : 'var(--accent-primary)',
              boxShadow: 'var(--shadow-neon)'
            }} />
            <span style={{ fontWeight: 800, letterSpacing: '0.6px', fontSize: '0.78rem' }}>
              {isFinished ? 'TERMINÉ' : 'EN DIRECT'}
            </span>
          </div>

          {match.isFriendly && (
            <span style={{
              background: 'rgba(56, 189, 248, 0.18)',
              color: '#38bdf8',
              padding: '2px 8px',
              borderRadius: '12px',
              fontSize: '0.72rem',
              fontWeight: 800,
              border: '1px solid rgba(56, 189, 248, 0.45)'
            }}>
              ⚡ MATCH LIBRE
            </span>
          )}

          {stageLabel && (
            <span style={{
              background: 'rgba(255, 215, 0, 0.2)',
              color: '#FBBF24',
              padding: '2px 8px',
              borderRadius: '12px',
              fontSize: '0.72rem',
              fontWeight: 800,
              border: '1px solid rgba(255, 215, 0, 0.4)'
            }}>
              {stageLabel}
            </span>
          )}

          {(Boolean(match.handicapP1) || Boolean(match.handicapP2)) && (
            <span style={{
              background: 'rgba(16, 185, 129, 0.18)',
              color: '#10B981',
              padding: '2px 8px',
              borderRadius: '12px',
              fontSize: '0.72rem',
              fontWeight: 800,
              border: '1px solid rgba(16, 185, 129, 0.4)'
            }}>
              Handicap actif
            </span>
          )}

          {streamUrl && (
            <a
              href={streamUrl}
              target="_blank"
              rel="noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: '#ff2244',
                color: '#fff',
                padding: '2px 8px',
                borderRadius: '12px',
                fontSize: '0.72rem',
                fontWeight: 800,
                textDecoration: 'none',
                boxShadow: '0 0 10px rgba(255, 34, 68, 0.4)'
              }}
            >
              <Radio size={12} /> Live
            </a>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginLeft: 'auto', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <MatchTimerBadge
            startTime={match.startTime}
            durationMinutes={match.durationMinutes ?? resolveMatchDurationMinutes(match, tournament)}
            status={match.status}
            size="sm"
            showElapsedWhenUnlimited={true}
          />
          {table && (
            <div
              className="mcb-table-pill"
              style={{
                background: 'var(--bg-surface)',
                padding: '0.25rem 0.65rem',
                borderRadius: '20px',
                fontSize: '0.78rem',
                fontWeight: 700
              }}
            >
              {table.name || (table.number ? `Table ${table.number}` : 'Billard')}
            </div>
          )}
          <button
            type="button"
            onClick={handleShareMatch}
            className="btn btn-outline btn-inline"
            style={{
              padding: '4px 8px',
              fontSize: '0.74rem',
              gap: '4px',
              borderRadius: '9px'
            }}
            title="Partager le lien du match en direct (WhatsApp / Facebook)"
          >
            {shareCopied ? <Check size={13} /> : <Share2 size={13} />}
            {shareCopied ? 'Copié' : 'Partager'}
          </button>
          <span style={{
            fontSize: '0.65rem',
            color: '#FBBF24',
            background: 'rgba(245, 158, 11, 0.14)',
            padding: '2px 6px',
            borderRadius: '6px',
            border: '1px solid rgba(251, 191, 36, 0.35)',
            fontWeight: 800
          }}>
            {APP_VERSION}
          </span>
        </div>
      </div>

      {/* Remote finished banner */}
      {isFinished && (
        <div style={{
          background: 'rgba(16, 185, 129, 0.18)',
          borderBottom: '1px solid rgba(16, 185, 129, 0.45)',
          padding: '0.75rem 1rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
          fontSize: '0.86rem',
          fontWeight: 800,
          color: '#10B981',
          flexShrink: 0
        }}>
          <CheckCircle2 size={18} />
          Match terminé ({score1} - {score2}){match.forfeitPlayerId ? ' • WO' : ''}{winnerPreview ? ` • Vainqueur : ${winnerPreview}` : ''}
        </div>
      )}

      {/* Live Video Player (collapsed by default so scoring controls stay immediately visible) */}
      {hasLiveVideo && (
        <div
          className="mcb-dark-panel"
          style={{
            width: '100%',
            background: '#050814',
            borderBottom: '1.5px solid rgba(16, 185, 129, 0.35)',
            display: 'flex',
            flexDirection: 'column',
            flexShrink: 0
          }}
        >
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0.45rem 1rem',
            background: 'rgba(255, 255, 255, 0.04)',
            fontSize: '0.74rem'
          }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: '#ff4466', fontWeight: 800 }}>
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#ff4466', animation: 'pulse 1.5s infinite' }} />
              DIRECT VIDÉO
            </span>
            <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => setShowVideo(v => !v)}
                style={{
                  background: showVideo ? 'rgba(255,255,255,0.08)' : 'rgba(16, 185, 129, 0.2)',
                  border: `1px solid ${showVideo ? 'rgba(255,255,255,0.25)' : 'rgba(52, 211, 153, 0.5)'}`,
                  color: '#fff',
                  padding: '3px 9px',
                  borderRadius: '6px',
                  fontSize: '0.72rem',
                  cursor: 'pointer',
                  fontWeight: 700
                }}
              >
                {showVideo ? 'Masquer vidéo 🔼' : 'Afficher vidéo 🔽'}
              </button>
              {streamUrl && (
                <a
                  href={streamUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    color: 'var(--accent-primary)',
                    textDecoration: 'none',
                    fontSize: '0.72rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    fontWeight: 700
                  }}
                  title="Ouvrir le direct plein écran avec bandeau TV"
                >
                  ⤢ Plein écran
                </a>
              )}
            </div>
          </div>

          {showVideo && (
            <div style={{ position: 'relative', width: '100%', paddingTop: '56.25%', background: '#000', overflow: 'hidden' }}>
              {extVideo ? (
                <iframe
                  src={formatEmbedVideoUrl(extVideo)}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', border: 'none' }}
                  title="Direct Vidéo du Match"
                />
              ) : webrtcCam ? (
                <WebRtcCameraPlayer
                  clubId={currentClub.id}
                  cameraId={webrtcCam}
                  muted={true}
                  fill={true}
                  title="Direct Vidéo Smartphone"
                />
              ) : vdoRoom ? (
                <iframe
                  src={`https://vdo.ninja/?view=${encodeURIComponent(vdoRoom)}&cleanoutput&autoplay&muted`}
                  allow="autoplay; camera; microphone; fullscreen; picture-in-picture"
                  allowFullScreen
                  style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', border: 'none' }}
                  title="Direct Vidéo Smartphone"
                />
              ) : null}
            </div>
          )}
        </div>
      )}

      {/* Top Player Zone */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', position: 'relative', minHeight: '170px', padding: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap', justifyContent: 'center', marginBottom: '0.5rem' }}>
          <span style={{ color: topPlayer.isMe ? 'var(--accent-primary)' : 'var(--text-primary)', fontWeight: 800, fontSize: '1.1rem' }}>
            {topPlayer.name}
          </span>
          {topPlayer.isMe && (
            <span style={{ fontSize: '0.68rem', background: 'rgba(16, 185, 129, 0.2)', color: '#10B981', padding: '1px 6px', borderRadius: '6px', fontWeight: 800, border: '1px solid rgba(16, 185, 129, 0.45)' }}>
              Moi
            </span>
          )}
          {Boolean(match.tournamentId) && (
            (topPlayer.level === 'Prestige' || topPlayer.level === 'Confirmé') ? (
              <span style={{ fontSize: '0.68rem', background: 'rgba(255, 215, 0, 0.2)', color: '#D97706', padding: '1px 6px', borderRadius: '4px', fontWeight: 800, border: '1px solid rgba(255, 215, 0, 0.45)' }}>
                👑 Prestige
              </span>
            ) : (
              <span style={{ fontSize: '0.68rem', background: 'rgba(148, 163, 184, 0.16)', color: 'var(--text-muted)', padding: '1px 6px', borderRadius: '4px', fontWeight: 600 }}>
                Amateur
              </span>
            )
          )}
          {Boolean(topPlayer.handicap && topPlayer.handicap > 0) && (
            <span style={{ fontSize: '0.68rem', background: 'rgba(16, 185, 129, 0.18)', color: '#10B981', padding: '1px 6px', borderRadius: '4px', fontWeight: 800, border: '1px solid rgba(16, 185, 129, 0.45)' }}>
              +{topPlayer.handicap} Handicap
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '1.75rem' }}>
          <button
            type="button"
            className="btn-surface"
            disabled={!topPlayer.canDec}
            aria-label={`Retirer un point à ${topPlayer.name}`}
            onClick={() => handleScore(topPlayer.id, -1)}
            style={roundBtnStyle(!topPlayer.canDec, 56)}
          >
            <Minus size={26} />
          </button>

          <span
            className={topPlayer.anim ? 'animate-score-bump' : ''}
            style={{
              fontSize: '5.5rem',
              fontWeight: 900,
              color: 'var(--text-primary)',
              lineHeight: 1,
              width: '105px',
              textAlign: 'center',
              display: 'inline-block',
              transition: 'transform 0.15s ease'
            }}
          >
            {topPlayer.score}
          </span>

          <button
            type="button"
            className="btn-surface"
            disabled={!canIncrement}
            aria-label={`Ajouter un point à ${topPlayer.name}`}
            onClick={() => handleScore(topPlayer.id, 1)}
            style={roundBtnStyle(!canIncrement, 56)}
          >
            <Plus size={26} />
          </button>
        </div>
      </div>

      {/* Divider + Swap P1/P2 Button */}
      <div style={{ height: '2px', background: 'var(--border-color)', margin: '0.25rem 1.5rem', position: 'relative', flexShrink: 0 }}>
        <div
          className="mcb-vs-badge"
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            padding: '0.25rem 0.65rem',
            borderRadius: '999px',
            border: '1px solid var(--border-color)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '0.75rem',
            fontWeight: 800
          }}
        >
          <span>{formatLabel || 'VS'}</span>
          <button
            type="button"
            onClick={() => setSwapped(s => !s)}
            title="Inverser les côtés (P1 / P2)"
            aria-label="Inverser les côtés"
            style={{
              background: 'rgba(251, 191, 36, 0.16)',
              border: '1px solid rgba(251, 191, 36, 0.45)',
              color: '#FBBF24',
              borderRadius: '999px',
              padding: '2px 7px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px',
              fontSize: '0.7rem',
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            <ArrowUpDown size={12} /> Inverser
          </button>
        </div>
      </div>

      {/* Bottom Player Zone */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', position: 'relative', minHeight: '175px', padding: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.75rem' }}>
          <button
            type="button"
            className="btn-surface"
            disabled={!bottomPlayer.canDec}
            aria-label={`Retirer un point à ${bottomPlayer.name}`}
            onClick={() => handleScore(bottomPlayer.id, -1)}
            style={roundBtnStyle(!bottomPlayer.canDec, 60)}
          >
            <Minus size={28} />
          </button>

          <span
            className={`text-gradient ${bottomPlayer.anim ? 'animate-score-bump' : ''}`}
            style={{
              fontSize: '6.2rem',
              fontWeight: 900,
              lineHeight: 1,
              width: '115px',
              textAlign: 'center',
              display: 'inline-block'
            }}
          >
            {bottomPlayer.score}
          </span>

          <button
            type="button"
            className="btn-surface"
            disabled={!canIncrement}
            aria-label={`Ajouter un point à ${bottomPlayer.name}`}
            onClick={() => handleScore(bottomPlayer.id, 1)}
            style={roundBtnStyle(!canIncrement, 60)}
          >
            <Plus size={28} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap', justifyContent: 'center', marginTop: '0.6rem' }}>
          <span style={{ color: 'var(--accent-primary)', fontWeight: 800, fontSize: '1.15rem' }}>
            {bottomPlayer.name}
          </span>
          {bottomPlayer.isMe && (
            <span style={{ fontSize: '0.68rem', background: 'rgba(16, 185, 129, 0.2)', color: '#10B981', padding: '1px 6px', borderRadius: '6px', fontWeight: 800, border: '1px solid rgba(16, 185, 129, 0.45)' }}>
              Moi
            </span>
          )}
          {Boolean(match.tournamentId) && (
            (bottomPlayer.level === 'Prestige' || bottomPlayer.level === 'Confirmé') ? (
              <span style={{ fontSize: '0.68rem', background: 'rgba(255, 215, 0, 0.2)', color: '#D97706', padding: '1px 6px', borderRadius: '4px', fontWeight: 800, border: '1px solid rgba(255, 215, 0, 0.45)' }}>
                👑 Prestige
              </span>
            ) : (
              <span style={{ fontSize: '0.68rem', background: 'rgba(148, 163, 184, 0.16)', color: 'var(--text-muted)', padding: '1px 6px', borderRadius: '4px', fontWeight: 600 }}>
                Amateur
              </span>
            )
          )}
          {Boolean(bottomPlayer.handicap && bottomPlayer.handicap > 0) && (
            <span style={{ fontSize: '0.68rem', background: 'rgba(16, 185, 129, 0.18)', color: '#10B981', padding: '1px 6px', borderRadius: '4px', fontWeight: 800, border: '1px solid rgba(16, 185, 129, 0.45)' }}>
              +{bottomPlayer.handicap} Handicap
            </span>
          )}
        </div>
      </div>

      {/* Bottom Action Button */}
      <div style={{ padding: '1rem 1.25rem', paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))', flexShrink: 0, marginTop: 'auto' }}>
        {isFinished ? (
          <button type="button" className="btn btn-neon" onClick={handleExitScoring}>
            <ArrowLeft size={18} /> Retour au Live
          </button>
        ) : (
          <button
            type="button"
            className={`btn ${canFinish ? 'btn-neon' : 'btn-outline'}`}
            onClick={() => setShowFinishModal(true)}
            style={{ width: '100%', justifyContent: 'center' }}
          >
            <Flag size={20} /> {canFinish ? 'Terminer le match' : `Valider la fin du match (${score1} - ${score2})`}
          </button>
        )}
      </div>

      {/* In-app Finish Confirmation Modal (always confirms, even when canFinish is true) */}
      {showFinishModal && !isFinished && (
        <div
          onClick={() => setShowFinishModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 4000,
            background: 'rgba(0, 8, 6, 0.78)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.25rem'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="glass-card stats-modal-pop"
            style={{
              width: '100%',
              maxWidth: '380px',
              display: 'flex',
              flexDirection: 'column',
              gap: '1rem',
              textAlign: 'center'
            }}
          >
            <h3 style={{ margin: 0, color: '#FFFFFF', fontSize: '1.15rem', fontWeight: 900 }}>
              {finishBlockReason
                ? 'Validation impossible'
                : canFinish
                ? 'Confirmer le score final ?'
                : 'Terminer le match avant la fin ?'}
            </h3>

            {finishBlockReason ? (
              <p style={{
                margin: 0,
                fontSize: '0.84rem',
                color: '#fca5a5',
                background: 'rgba(239, 68, 68, 0.16)',
                border: '1px solid rgba(239, 68, 68, 0.45)',
                borderRadius: '10px',
                padding: '0.6rem 0.75rem',
                fontWeight: 700
              }}>
                {finishBlockReason}
              </p>
            ) : !canFinish && (
              <p style={{ margin: 0, fontSize: '0.82rem', color: '#FDE68A', fontWeight: 600 }}>
                Le score prévu ({formatLabel || `${maxScore} manches`}) n&apos;est pas encore atteint.
              </p>
            )}

            <div style={{
              background: 'rgba(0, 0, 0, 0.3)',
              borderRadius: '14px',
              padding: '0.9rem',
              border: '1px solid rgba(45, 212, 191, 0.35)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.5rem'
            }}>
              <span style={{ flex: 1, fontWeight: 800, fontSize: '0.92rem', textAlign: 'right', minWidth: 0, overflowWrap: 'anywhere' }}>
                {p1Data.name}
              </span>
              <span className="text-gradient" style={{ fontSize: '1.8rem', fontWeight: 900, padding: '0 0.5rem' }}>
                {score1} - {score2}
              </span>
              <span style={{ flex: 1, fontWeight: 800, fontSize: '0.92rem', textAlign: 'left', minWidth: 0, overflowWrap: 'anywhere' }}>
                {p2Data.name}
              </span>
            </div>

            {winnerPreview && (
              <div style={{ fontSize: '0.85rem', fontWeight: 800, color: '#34D399' }}>
                🏆 Vainqueur : {winnerPreview}
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.65rem', marginTop: '0.25rem' }}>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setShowFinishModal(false)}
                style={{ flex: 1, padding: '0.75rem' }}
              >
                Annuler
              </button>
              <button
                type="button"
                className="btn btn-neon"
                disabled={Boolean(finishBlockReason)}
                onClick={handleConfirmFinish}
                style={{ flex: 1, padding: '0.75rem' }}
              >
                Valider
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MatchView;
