import React, { useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { ScanLine, Loader2, AlertCircle, Play, Edit3, ChevronDown, ChevronUp, X } from 'lucide-react';
import { Scanner } from '@yudiel/react-qr-scanner';
import { fetchFreshMatchForLaunch } from '../sync';
import { getClubLogoUrl, defaultClubLogo } from '../utils/logo';
import { Match, Table } from '../types';

const ScanView: React.FC = () => {
  const { startTournamentMatch, currentClub, setClub, tables, matches, players, tournaments, currentUser } = useStore();
  const [qrData, setQrData] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);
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

      if (match.status === 'finished') {
        setFeedback({ type: 'info', message: 'Ce match est déjà terminé.' });
        return;
      }

      if (match.status === 'playing') {
        useStore.setState({ activeMatchId: match.id });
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
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%', gap: '1.25rem', paddingTop: '0.25rem' }}>
      <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <div style={{
          background: '#ffffff',
          padding: '6px 14px',
          borderRadius: '16px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
          marginBottom: '0.8rem'
        }}>
          <img
            src={getClubLogoUrl(currentClub.logoUrl)}
            alt={currentClub.name}
            style={{ height: '56px', objectFit: 'contain' }}
            onError={(e) => { e.currentTarget.src = defaultClubLogo; }}
          />
        </div>
        <h1 className="text-gradient" style={{ fontSize: '1.85rem', margin: 0, fontWeight: 900 }}>
          {currentClub.name.toUpperCase()}
        </h1>
        <p style={{ color: 'var(--text-muted)', marginTop: '0.35rem', fontSize: '0.88rem' }}>
          Scannez le QR code du billard ou choisissez votre table
        </p>
      </div>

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
            gap: '0.9rem',
            padding: '1.5rem',
            cursor: 'pointer',
            fontFamily: 'inherit'
          }}
        >
          <div style={{
            width: '96px',
            height: '96px',
            borderRadius: '22px',
            border: '2px dashed var(--accent-primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--accent-primary)'
          }}>
            <ScanLine size={42} />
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

      {/* 1-Tap Clickable List of Ready / Live Tables (replaces raw JSON fallback) */}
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
    </div>
  );
};

export default ScanView;
