import React, { useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import {
  ScanLine,
  Loader2,
  AlertCircle,
  Play,
  Edit3,
  ChevronDown,
  ChevronUp,
  X,
  Zap,
  Search,
  Check,
  Video
} from 'lucide-react';
import { Scanner } from '@yudiel/react-qr-scanner';
import { fetchFreshMatchForLaunch } from '../sync';
import { getClubLogoUrl, defaultClubLogo } from '../utils/logo';
import { getPlayerAvatar } from '../utils/avatar';
import { Match, Table } from '../types';

export interface FriendlyMatchModalProps {
  onClose: () => void;
}

const FRIENDLY_DISTANCES = [3, 5, 7, 9] as const;

export const FriendlyMatchModal: React.FC<FriendlyMatchModalProps> = ({ onClose }) => {
  const { players, tables, currentUser, createFriendlyMatch } = useStore();

  const sortedPlayers = useMemo(() => {
    return Object.values(players)
      .filter((p) => Boolean(p && p.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  }, [players]);

  const freeTables = useMemo(() => {
    return Object.values(tables)
      .filter((t) => t && t.status === 'free')
      .sort((a, b) => a.number - b.number);
  }, [tables]);

  const initialP1 = currentUser && players[currentUser] ? currentUser : '';
  const [player1Id, setPlayer1Id] = useState<string>(initialP1);
  const [player2Id, setPlayer2Id] = useState<string>('');
  const [activeSlot, setActiveSlot] = useState<'p1' | 'p2'>(initialP1 ? 'p2' : 'p1');
  const [search, setSearch] = useState('');
  const [targetSets, setTargetSets] = useState<number>(5);
  const [tableId, setTableId] = useState<string>('');
  const [liveStreamUrl, setLiveStreamUrl] = useState<string>('');
  const [showVideoInput, setShowVideoInput] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sortedPlayers;
    return sortedPlayers.filter((p) => p.name.toLowerCase().includes(q));
  }, [sortedPlayers, search]);

  const handleSelectPlayer = (id: string) => {
    setErrorMsg(null);
    if (activeSlot === 'p1') {
      if (id === player2Id) return;
      setPlayer1Id(id);
      if (!player2Id) {
        setActiveSlot('p2');
        setSearch('');
      }
    } else {
      if (id === player1Id) return;
      setPlayer2Id(id);
      setSearch('');
    }
  };

  const canStart = Boolean(player1Id && player2Id && player1Id !== player2Id);

  const handleStart = () => {
    if (!canStart) {
      setErrorMsg('Sélectionnez deux joueurs différents pour lancer le match.');
      return;
    }
    const createdId = createFriendlyMatch(
      player1Id,
      player2Id,
      targetSets,
      tableId || undefined,
      liveStreamUrl.trim() || undefined
    );
    if (!createdId) {
      setErrorMsg('Impossible de créer le match libre pour le moment.');
      return;
    }
    onClose();
  };

  const p1 = player1Id ? players[player1Id] : undefined;
  const p2 = player2Id ? players[player2Id] : undefined;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 5000,
        background: 'rgba(0, 8, 6, 0.8)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0.85rem'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="glass-card stats-modal-pop"
        style={{
          width: '100%',
          maxWidth: '440px',
          maxHeight: '92dvh',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.95rem',
          padding: '1.15rem',
          position: 'relative',
          color: '#FFFFFF'
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Zap size={20} color="#FBBF24" />
            <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 900, color: '#FFFFFF' }}>
              Match Libre / Défi Club
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            style={{
              background: 'rgba(255,255,255,0.1)',
              border: '1px solid rgba(255,255,255,0.22)',
              color: '#FFFFFF',
              width: '30px',
              height: '30px',
              borderRadius: '50%',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer'
            }}
          >
            <X size={15} />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: '0.78rem', color: '#CCFBF1' }}>
          Défiez un membre hors tournoi — le score et les statistiques seront enregistrés dans le club.
        </p>

        {/* Player 1 & Player 2 Slot Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.55rem' }}>
          <button
            type="button"
            onClick={() => setActiveSlot('p1')}
            style={{
              textAlign: 'left',
              padding: '0.6rem 0.7rem',
              borderRadius: '12px',
              background: activeSlot === 'p1' ? 'rgba(251, 191, 36, 0.18)' : 'rgba(0, 0, 0, 0.28)',
              border: `1.5px solid ${activeSlot === 'p1' ? '#FBBF24' : 'rgba(45, 212, 191, 0.3)'}`,
              color: '#FFFFFF',
              cursor: 'pointer',
              fontFamily: 'inherit',
              minWidth: 0
            }}
          >
            <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#FBBF24', marginBottom: '2px' }}>
              JOUEUR 1 {activeSlot === 'p1' ? '• actif' : ''}
            </div>
            <div style={{
              fontSize: '0.88rem',
              fontWeight: 800,
              color: p1 ? '#FFFFFF' : '#CCFBF1',
              opacity: p1 ? 1 : 0.7,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}>
              {p1 ? p1.name : 'Choisir…'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveSlot('p2')}
            style={{
              textAlign: 'left',
              padding: '0.6rem 0.7rem',
              borderRadius: '12px',
              background: activeSlot === 'p2' ? 'rgba(16, 185, 129, 0.22)' : 'rgba(0, 0, 0, 0.28)',
              border: `1.5px solid ${activeSlot === 'p2' ? '#34D399' : 'rgba(45, 212, 191, 0.3)'}`,
              color: '#FFFFFF',
              cursor: 'pointer',
              fontFamily: 'inherit',
              minWidth: 0
            }}
          >
            <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#34D399', marginBottom: '2px' }}>
              JOUEUR 2 {activeSlot === 'p2' ? '• actif' : ''}
            </div>
            <div style={{
              fontSize: '0.88rem',
              fontWeight: 800,
              color: p2 ? '#FFFFFF' : '#CCFBF1',
              opacity: p2 ? 1 : 0.7,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}>
              {p2 ? p2.name : 'Choisir…'}
            </div>
          </button>
        </div>

        {/* Quick Search + Club Players Picker */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search size={15} color="#CCFBF1" style={{ position: 'absolute', left: '11px', pointerEvents: 'none' }} />
            <input
              type="text"
              className="input-field"
              placeholder={activeSlot === 'p1' ? 'Chercher Joueur 1…' : 'Chercher Joueur 2…'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ padding: '0.6rem 0.8rem 0.6rem 34px', fontSize: '0.85rem' }}
            />
          </div>

          {sortedPlayers.length < 2 ? (
            <div style={{ fontSize: '0.8rem', color: '#FDE68A', textAlign: 'center', padding: '0.6rem' }}>
              Il faut au moins 2 joueurs inscrits dans le club pour lancer un défi.
            </div>
          ) : (
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '0.35rem',
              maxHeight: '165px',
              overflowY: 'auto',
              paddingRight: '2px'
            }}>
              {filteredPlayers.map((pl) => {
                const isP1 = pl.id === player1Id;
                const isP2 = pl.id === player2Id;
                const isBlocked = (activeSlot === 'p1' && isP2) || (activeSlot === 'p2' && isP1);
                const isCurrentSlot = (activeSlot === 'p1' && isP1) || (activeSlot === 'p2' && isP2);
                const isPrestige = pl.level === 'Prestige' || pl.level === 'Confirmé';

                return (
                  <button
                    key={pl.id}
                    type="button"
                    disabled={isBlocked}
                    onClick={() => handleSelectPlayer(pl.id)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.6rem',
                      padding: '0.45rem 0.65rem',
                      borderRadius: '10px',
                      background: isCurrentSlot
                        ? 'rgba(16, 185, 129, 0.28)'
                        : 'rgba(0, 0, 0, 0.25)',
                      border: `1px solid ${isCurrentSlot ? '#34D399' : 'rgba(255,255,255,0.08)'}`,
                      color: '#FFFFFF',
                      opacity: isBlocked ? 0.42 : 1,
                      cursor: isBlocked ? 'not-allowed' : 'pointer',
                      fontFamily: 'inherit',
                      textAlign: 'left'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: 0 }}>
                      <img
                        src={getPlayerAvatar(pl)}
                        alt={pl.name}
                        style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '50%',
                          objectFit: 'cover',
                          flexShrink: 0,
                          border: `1.5px solid ${isPrestige ? '#ffd700' : 'var(--accent-primary)'}`
                        }}
                      />
                      <span style={{
                        fontSize: '0.84rem',
                        fontWeight: 700,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}>
                        {pl.name}
                      </span>
                    </div>
                    <span style={{ fontSize: '0.7rem', fontWeight: 800, color: isP1 ? '#FBBF24' : isP2 ? '#34D399' : '#CCFBF1', flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                      {isP1 ? <><Check size={12} /> J1</> : isP2 ? <><Check size={12} /> J2</> : (isPrestige ? '👑' : '🎯')}
                    </span>
                  </button>
                );
              })}
              {filteredPlayers.length === 0 && (
                <div style={{ fontSize: '0.78rem', color: '#CCFBF1', textAlign: 'center', padding: '0.6rem' }}>
                  Aucun joueur trouvé.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Distance (1-tap chips: 3, 5, 7, 9 winning sets) */}
        <div>
          <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#CCFBF1', marginBottom: '0.4rem' }}>
            Distance (manches gagnantes)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.45rem' }}>
            {FRIENDLY_DISTANCES.map((dist) => {
              const selected = targetSets === dist;
              return (
                <button
                  key={dist}
                  type="button"
                  onClick={() => setTargetSets(dist)}
                  style={{
                    padding: '0.55rem 0.3rem',
                    borderRadius: '10px',
                    border: `1.5px solid ${selected ? '#FBBF24' : 'rgba(45, 212, 191, 0.3)'}`,
                    background: selected ? 'linear-gradient(135deg, #FBBF24, #10B981)' : 'rgba(0, 0, 0, 0.28)',
                    color: selected ? '#041311' : '#FFFFFF',
                    fontWeight: 900,
                    fontSize: '0.9rem',
                    cursor: 'pointer',
                    fontFamily: 'inherit'
                  }}
                >
                  {dist}
                </button>
              );
            })}
          </div>
        </div>

        {/* Optional Free Table Selector */}
        <div>
          <label
            htmlFor="friendly-table-select"
            style={{ display: 'block', fontSize: '0.75rem', fontWeight: 800, color: '#CCFBF1', marginBottom: '0.35rem' }}
          >
            Billard (optionnel)
          </label>
          <select
            id="friendly-table-select"
            className="input-field"
            value={tableId}
            onChange={(e) => setTableId(e.target.value)}
            style={{ padding: '0.6rem 0.8rem', fontSize: '0.84rem' }}
          >
            <option value="" style={{ background: '#072e29', color: '#FFFFFF' }}>Aucun / Table libre hors suivi</option>
            {freeTables.map((t) => (
              <option key={t.id} value={t.id} style={{ background: '#072e29', color: '#FFFFFF' }}>
                {t.name || `Billard ${t.number}`} (Libre)
              </option>
            ))}
          </select>
        </div>

        {/* Optional Live Stream URL */}
        <div>
          <button
            type="button"
            onClick={() => setShowVideoInput((v) => !v)}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#CCFBF1',
              fontSize: '0.76rem',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              cursor: 'pointer',
              padding: 0
            }}
          >
            <Video size={14} color="#34D399" />
            Lien vidéo live (optionnel)
            {showVideoInput ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          {showVideoInput && (
            <input
              type="url"
              className="input-field"
              placeholder="URL Facebook Live, YouTube ou caméra WebRTC…"
              value={liveStreamUrl}
              onChange={(e) => setLiveStreamUrl(e.target.value)}
              style={{ marginTop: '0.45rem', padding: '0.6rem 0.8rem', fontSize: '0.82rem' }}
            />
          )}
        </div>

        {errorMsg && (
          <div style={{
            fontSize: '0.8rem',
            fontWeight: 700,
            color: '#fca5a5',
            background: 'rgba(239, 68, 68, 0.16)',
            border: '1px solid rgba(239, 68, 68, 0.45)',
            borderRadius: '10px',
            padding: '0.55rem 0.75rem'
          }}>
            {errorMsg}
          </div>
        )}

        {/* Submit */}
        <button
          type="button"
          className="btn btn-neon"
          disabled={!canStart}
          onClick={handleStart}
          style={{ width: '100%', justifyContent: 'center', padding: '0.85rem 1rem', fontSize: '0.95rem' }}
        >
          🎱 Démarrer le match ({targetSets} manches)
        </button>
      </div>
    </div>
  );
};

const ScanView: React.FC = () => {
  const { startTournamentMatch, currentClub, setClub, tables, matches, players, tournaments, currentUser } = useStore();
  const [qrData, setQrData] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);
  const [showFriendlyModal, setShowFriendlyModal] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; message: string } | null>(null);
  const lastScanRef = useRef<{ value: string; at: number }>({ value: '', at: 0 });

  // Active & ready table matches so players can launch in 1 tap without camera or JSON
  const tableMatches = useMemo(() => {
    const items: Array<{ table: Table; match: Match; isMine: boolean }> = [];
    const seenMatchIds = new Set<string>();

    Object.values(tables)
      .sort((a, b) => a.number - b.number)
      .forEach((table) => {
        const direct = table.currentMatchId ? matches[table.currentMatchId] : undefined;
        const candidate =
          direct && direct.status !== 'finished'
            ? direct
            : Object.values(matches).find(
                (m) => m.tableId === table.id && m.status !== 'finished'
              );
        if (!candidate || seenMatchIds.has(candidate.id)) return;
        if (candidate.tournamentId && tournaments[candidate.tournamentId]?.status === 'finished') return;
        if (!candidate.player1Id || !candidate.player2Id || !players[candidate.player1Id] || !players[candidate.player2Id]) {
          return;
        }
        seenMatchIds.add(candidate.id);
        const isMine = Boolean(currentUser && (candidate.player1Id === currentUser || candidate.player2Id === currentUser));
        items.push({ table, match: candidate, isMine });
      });

    // Prioritize currentUser's matches first, then pending (ready to start), then table number
    items.sort((a, b) => {
      if (a.isMine !== b.isMine) return a.isMine ? -1 : 1;
      if (a.match.status !== b.match.status) return a.match.status === 'pending' ? -1 : 1;
      return a.table.number - b.table.number;
    });

    return items;
  }, [tables, matches, players, tournaments, currentUser]);

  const launchMatchById = async (matchId?: string, tableId?: string) => {
    if (isProcessing) return;
    setIsProcessing(true);
    setFeedback(null);
    try {
      const match = await fetchFreshMatchForLaunch(matchId || undefined, tableId || undefined);

      if (!match) {
        setFeedback({
          type: 'error',
          message: "Match introuvable. Vérifiez qu'un match est bien assigné sur ce billard."
        });
        return;
      }

      if (match.status === 'finished') {
        setFeedback({ type: 'info', message: 'Ce match est déjà terminé.' });
        return;
      }

      if (match.status === 'playing') {
        useStore.setState({ activeMatchId: match.id });
        return;
      }

      const effectiveTableId =
        match.tableId ||
        tableId ||
        Object.values(useStore.getState().tables).find((t) => t.currentMatchId === match.id)?.id;

      if (!effectiveTableId) {
        setFeedback({
          type: 'info',
          message: "Ce match n'a pas encore de billard assigné. Patientez qu'une table se libère."
        });
        return;
      }

      startTournamentMatch(match.id, true);
      useStore.setState({ activeMatchId: match.id });
    } catch (e) {
      console.error('Erreur ouverture match:', e);
      setFeedback({ type: 'error', message: 'Erreur lors de la synchronisation du match.' });
    } finally {
      setIsProcessing(false);
    }
  };

  const processScan = async (rawData: string, fromCamera = false) => {
    const trimmed = rawData.trim();
    if (!trimmed || isProcessing) return;

    if (fromCamera) {
      const now = Date.now();
      if (lastScanRef.current.value === trimmed && now - lastScanRef.current.at < 3000) {
        return;
      }
      lastScanRef.current = { value: trimmed, at: now };
    }

    let matchId = '';
    let tableId = '';
    let clubId = '';

    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      try {
        const parsedUrl = new URL(trimmed);
        matchId = parsedUrl.searchParams.get('match') || '';
        tableId = parsedUrl.searchParams.get('table') || '';
        clubId = parsedUrl.searchParams.get('club') || '';
      } catch {
        const mMatch = trimmed.match(/[?&]match=([^&]+)/);
        const tMatch = trimmed.match(/[?&]table=([^&]+)/);
        const cMatch = trimmed.match(/[?&]club=([^&]+)/);
        if (mMatch) matchId = decodeURIComponent(mMatch[1]);
        if (tMatch) tableId = decodeURIComponent(tMatch[1]);
        if (cMatch) clubId = decodeURIComponent(cMatch[1]);
      }
    } else if (trimmed.startsWith('{')) {
      try {
        const data = JSON.parse(trimmed);
        matchId = data.matchId || '';
        tableId = data.tableId || '';
        clubId = data.clubId || '';
      } catch {
        setFeedback({ type: 'error', message: 'QR Code non reconnu : format invalide.' });
        return;
      }
    } else {
      // Allow pasting a table ID or match ID directly
      if (tables[trimmed]) {
        tableId = trimmed;
      } else if (matches[trimmed]) {
        matchId = trimmed;
      } else {
        setFeedback({ type: 'error', message: 'QR Code ou lien non reconnu.' });
        return;
      }
    }

    if (clubId && clubId !== useStore.getState().currentClub.id) {
      setClub({ id: clubId });
    }

    if (!matchId && !tableId) {
      setFeedback({ type: 'error', message: 'QR Code non reconnu : aucun match ou billard trouvé.' });
      return;
    }

    await launchMatchById(matchId || undefined, tableId || undefined);
  };

  const handleCameraError = (err: unknown) => {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const lower = rawMsg.toLowerCase();
    let message = "Impossible d'accéder à la caméra. Sélectionnez directement votre billard ci-dessous.";
    if (lower.includes('permission') || lower.includes('notallowed')) {
      message = "Accès caméra refusé. Autorisez l'appareil photo ou sélectionnez votre billard ci-dessous.";
    } else if (lower.includes('secure') || lower.includes('https')) {
      message = 'La caméra nécessite HTTPS. Sélectionnez directement votre billard ci-dessous.';
    }
    setFeedback({ type: 'error', message });
    setIsScanning(false);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%', gap: '1.1rem', paddingTop: '0.25rem' }}>
      <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <div style={{
          background: '#ffffff',
          padding: '6px 14px',
          borderRadius: '16px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
          marginBottom: '0.75rem'
        }}>
          <img
            src={getClubLogoUrl(currentClub.logoUrl)}
            alt={currentClub.name}
            style={{ height: '54px', objectFit: 'contain' }}
            onError={(e) => { e.currentTarget.src = defaultClubLogo; }}
          />
        </div>
        <h1 className="text-gradient" style={{ fontSize: '1.8rem', margin: 0, fontWeight: 900 }}>
          {currentClub.name.toUpperCase()}
        </h1>
        <p style={{ color: 'var(--text-muted)', marginTop: '0.3rem', fontSize: '0.86rem' }}>
          Scannez le QR code du billard, choisissez votre table ou lancez un défi
        </p>
      </div>

      {/* Prominent Friendly Match / Club Challenge CTA */}
      <button
        type="button"
        className="btn btn-neon"
        onClick={() => setShowFriendlyModal(true)}
        style={{ width: '100%', justifyContent: 'center', padding: '0.85rem 1.1rem', fontSize: '0.96rem' }}
      >
        <Zap size={18} /> ⚡ Match Libre / Défi
      </button>

      {/* Inline Feedback Banner (replaces blocking alert()) */}
      {feedback && (
        <div
          role="alert"
          style={{
            background: feedback.type === 'error' ? 'rgba(239, 68, 68, 0.16)' : 'rgba(251, 191, 36, 0.16)',
            border: `1px solid ${feedback.type === 'error' ? 'rgba(239, 68, 68, 0.5)' : 'rgba(251, 191, 36, 0.5)'}`,
            borderRadius: '12px',
            padding: '0.75rem 0.9rem',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '0.6rem',
            fontSize: '0.84rem',
            fontWeight: 700,
            color: 'var(--text-primary)'
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'flex-start', gap: '8px' }}>
            <AlertCircle size={18} style={{ flexShrink: 0, marginTop: '1px', color: feedback.type === 'error' ? '#EF4444' : '#FBBF24' }} />
            <span>{feedback.message}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fermer le message"
            style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: '2px', display: 'inline-flex' }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* QR Scanner Area */}
      {!isScanning ? (
        <button
          type="button"
          className="glass-card"
          onClick={() => {
            setFeedback(null);
            setIsScanning(true);
          }}
          style={{
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '0.85rem',
            padding: '1.35rem',
            cursor: 'pointer',
            fontFamily: 'inherit'
          }}
        >
          <div style={{
            width: '86px',
            height: '86px',
            borderRadius: '20px',
            border: '2px dashed var(--accent-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--accent-primary)'
          }}>
            <ScanLine size={38} />
          </div>
          <span className="btn btn-outline" style={{ width: '100%', justifyContent: 'center' }}>
            Ouvrir l&apos;appareil photo
          </span>
        </button>
      ) : (
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem', padding: '1rem' }}>
          <div style={{ width: '100%', borderRadius: '16px', overflow: 'hidden', position: 'relative' }}>
            <Scanner
              onScan={(result) => {
                if (result && result.length > 0) {
                  const rawValue = result[0].rawValue;
                  setQrData(rawValue);
                  processScan(rawValue, true);
                }
              }}
              onError={handleCameraError}
              formats={['qr_code']}
            />
            {isProcessing && (
              <div style={{
                position: 'absolute',
                inset: 0,
                background: 'rgba(0,0,0,0.72)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.7rem',
                color: 'var(--accent-primary)',
                fontWeight: 800
              }}>
                <Loader2 size={34} className="animate-spin" />
                <span>Chargement du match…</span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setIsScanning(false)}
            disabled={isProcessing}
            style={{ justifyContent: 'center' }}
          >
            Fermer l&apos;appareil photo
          </button>
        </div>
      )}

      {/* 1-Tap Clickable List of Ready / Live Tables */}
      <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', padding: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
          <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 800, color: '#FFFFFF' }}>
            🎱 Billards en attente / en cours
          </h3>
          <span style={{
            fontSize: '0.72rem',
            fontWeight: 800,
            color: '#FBBF24',
            background: 'rgba(251, 191, 36, 0.16)',
            padding: '2px 8px',
            borderRadius: '999px'
          }}>
            {tableMatches.length}
          </span>
        </div>

        {tableMatches.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.82rem', color: '#CCFBF1', opacity: 0.85 }}>
            Aucun match actuellement assigné sur les billards.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
            {tableMatches.map(({ table, match, isMine }) => {
              const isPending = match.status === 'pending';
              return (
                <button
                  key={match.id}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => launchMatchById(match.id, table.id)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    background: isMine ? 'rgba(16, 185, 129, 0.25)' : 'rgba(0, 0, 0, 0.28)',
                    border: `1.5px solid ${isMine ? '#34D399' : isPending ? 'rgba(251, 191, 36, 0.45)' : 'rgba(45, 212, 191, 0.3)'}`,
                    borderRadius: '12px',
                    padding: '0.7rem 0.85rem',
                    color: '#FFFFFF',
                    cursor: isProcessing ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.35rem',
                    fontFamily: 'inherit'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                    <span style={{ fontWeight: 800, fontSize: '0.8rem', color: isPending ? '#FBBF24' : '#34D399' }}>
                      {table.name || `Billard ${table.number}`}
                      {match.isFriendly && ' • ⚡ Libre'}
                      {isMine && ' • MON MATCH'}
                    </span>
                    <span style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      color: isPending ? '#041311' : '#CCFBF1',
                      background: isPending ? '#FBBF24' : 'rgba(255, 255, 255, 0.12)',
                      padding: '2px 8px',
                      borderRadius: '999px'
                    }}>
                      {isProcessing ? <Loader2 size={12} className="animate-spin" /> : isPending ? <Play size={11} /> : <Edit3 size={11} />}
                      {isPending ? 'Démarrer' : `${match.score1} - ${match.score2}`}
                    </span>
                  </div>
                  <div style={{
                    fontSize: '0.86rem',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    minWidth: 0
                  }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {players[match.player1Id]?.name}
                    </span>
                    <span style={{ color: '#CCFBF1', opacity: 0.7, fontSize: '0.75rem', flexShrink: 0 }}>vs</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {players[match.player2Id]?.name}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Collapsible manual URL/code entry */}
        <button
          type="button"
          onClick={() => setShowManualInput(v => !v)}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#CCFBF1',
            fontSize: '0.78rem',
            fontWeight: 700,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '4px',
            cursor: 'pointer',
            paddingTop: '0.25rem'
          }}
        >
          {showManualInput ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          Saisie manuelle (lien ou code)
        </button>

        {showManualInput && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <input
              type="text"
              className="input-field"
              placeholder="Collez un lien de match ou un code…"
              value={qrData}
              onChange={(e) => setQrData(e.target.value)}
              disabled={isProcessing}
            />
            <button
              type="button"
              className="btn btn-neon"
              onClick={() => processScan(qrData, false)}
              disabled={isProcessing || !qrData.trim()}
              style={{ justifyContent: 'center', padding: '0.7rem 1rem' }}
            >
              {isProcessing ? <Loader2 size={18} className="animate-spin" /> : 'Ouvrir ce match'}
            </button>
          </div>
        )}
      </div>

      {showFriendlyModal && <FriendlyMatchModal onClose={() => setShowFriendlyModal(false)} />}
    </div>
  );
};

export default ScanView;
