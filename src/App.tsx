import { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { useStore } from './store';
import ScanView from './components/ScanView';
import MatchView from './components/MatchView';
import ProfileView from './components/ProfileView';
import FeedView from './components/FeedView';
import { NeonBackdrop, NeonToggleButton } from './components/NeonBackdrop';
import { QrCode, User, Activity, Settings, Sun, Moon, WifiOff, Play, Loader2, X } from 'lucide-react';
import { initSync, fetchFreshMatchForLaunch } from './sync';
import { APP_VERSION } from './version';
import { useTheme } from './utils/theme';

const AdminView = lazy(() => import('./components/AdminView'));
const StreamOverlayView = lazy(() => import('./components/StreamOverlayView'));
const SmartphoneCameraSenderView = lazy(() => import('./components/SmartphoneCameraSenderView'));

export type Tab = 'scan' | 'feed' | 'profile';

const detectDesktopViewport = () =>
  typeof window !== 'undefined' && window.innerWidth > 900 && window.innerHeight > 540;

const LazyFallback = () => (
  <div style={{
    width: '100vw',
    height: '100dvh',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.75rem',
    color: 'var(--accent-primary)',
    background: 'var(--bg-color)'
  }}>
    <Loader2 size={32} className="animate-spin" />
    <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>Chargement…</span>
  </div>
);

function App() {
  const urlParams = new URLSearchParams(window.location.search);
  const cameraParam = urlParams.get('camera');
  const tvParam = urlParams.get('tv');
  const overlayTableParam = urlParams.get('overlay') || urlParams.get('stream');
  const matchParam = urlParams.get('match');
  const tableParam = urlParams.get('table');
  const clubParam = urlParams.get('club');

  const [isDesktop, setIsDesktop] = useState<boolean>(detectDesktopViewport);
  const [appMode, setAppMode] = useState<'player' | 'admin'>(() => {
    if (matchParam || tableParam) return 'player';
    return detectDesktopViewport() ? 'admin' : 'player';
  });
  const [activeTab, setActiveTab] = useState<Tab>('scan');
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [urlNotice, setUrlNotice] = useState<{ type: 'loading' | 'info' | 'error'; text: string } | null>(
    matchParam || tableParam ? { type: 'loading', text: 'Synchronisation du match…' } : null
  );

  const {
    activeMatchId,
    currentUser,
    players,
    matches,
    tables,
    tournaments,
    startTournamentMatch,
    setAdminActive
  } = useStore();
  const [theme, , toggleTheme] = useTheme();
  const notifiedCallIdsRef = useRef<Set<string>>(new Set());

  // Track viewport size without unexpectedly flipping a landscape phone into Admin mode
  useEffect(() => {
    const onResize = () => setIsDesktop(detectDesktopViewport());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Track online/offline status for club Wi-Fi resilience
  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Inform store whether this device is actively running Admin mode (guards autoDispatch)
  useEffect(() => {
    const active = !cameraParam && !overlayTableParam && !tvParam && appMode === 'admin';
    setAdminActive(active);
    return () => setAdminActive(false);
  }, [appMode, cameraParam, overlayTableParam, tvParam, setAdminActive]);

  // Initial sync + deep-link launch
  useEffect(() => {
    if (clubParam) {
      useStore.getState().setClub({ id: clubParam });
    }

    // Always initialize Realtime sync (including on deep-links)
    initSync();

    if (matchParam || tableParam) {
      setAppMode('player');

      const openMatchFromUrl = async () => {
        try {
          const match = await fetchFreshMatchForLaunch(matchParam || undefined, tableParam || undefined);
          if (!match) {
            setUrlNotice({
              type: 'error',
              text: 'Match introuvable ou aucun match assigné sur ce billard.'
            });
            return;
          }
          if (match.status === 'finished') {
            setUrlNotice({
              type: 'info',
              text: 'Ce match est déjà terminé. Consultez les résultats dans Live.'
            });
            setActiveTab('feed');
            return;
          }
          if (match.status === 'pending') {
            useStore.getState().startTournamentMatch(match.id, true);
          }
          useStore.setState({ activeMatchId: match.id });
          setUrlNotice(null);
        } catch (e) {
          console.warn('Erreur chargement match URL:', e);
          setUrlNotice({
            type: 'error',
            text: 'Impossible de charger le match pour le moment.'
          });
        }
      };

      openMatchFromUrl();
    }
  }, []);

  // Detect if the identified player ("C'est moi") currently has a match called or live on a table
  const myTableCall = useMemo(() => {
    if (!currentUser || !players[currentUser]) return null;
    const allTables = Object.values(tables);
    const candidates = Object.values(matches).filter((m) => {
      if (!m || m.status === 'finished') return false;
      if (m.player1Id !== currentUser && m.player2Id !== currentUser) return false;
      if (m.tournamentId && tournaments[m.tournamentId]?.status === 'finished') return false;
      const assignedTable =
        (m.tableId && tables[m.tableId]) || allTables.find((t) => t.currentMatchId === m.id);
      return Boolean(assignedTable);
    });
    if (candidates.length === 0) return null;
    // Prefer pending (newly called) or playing
    candidates.sort((a, b) => (a.status === 'pending' ? -1 : 1) - (b.status === 'pending' ? -1 : 1));
    const match = candidates[0];
    const table =
      (match.tableId && tables[match.tableId]) || allTables.find((t) => t.currentMatchId === match.id) || null;
    const opponentId = match.player1Id === currentUser ? match.player2Id : match.player1Id;
    return {
      match,
      table,
      opponentName: players[opponentId]?.name || 'Adversaire'
    };
  }, [currentUser, players, matches, tables, tournaments]);

  // Vibrate once when a new table call arrives for currentUser
  useEffect(() => {
    if (!myTableCall || activeMatchId || appMode === 'admin') return;
    const callKey = `${myTableCall.match.id}:${myTableCall.match.status}`;
    if (!notifiedCallIdsRef.current.has(callKey)) {
      notifiedCallIdsRef.current.add(callKey);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(200);
      }
    }
  }, [myTableCall, activeMatchId, appMode]);

  const handleOpenMyMatch = () => {
    if (!myTableCall) return;
    const { match } = myTableCall;
    if (match.status === 'pending') {
      startTournamentMatch(match.id, true);
    }
    useStore.setState({ activeMatchId: match.id });
  };

  // Dedicated Smartphone Camera Sender Mode (?camera=cam_1&club=...)
  if (cameraParam) {
    return (
      <Suspense fallback={<LazyFallback />}>
        <SmartphoneCameraSenderView
          cameraId={cameraParam}
          clubId={clubParam || useStore.getState().currentClub.id}
        />
      </Suspense>
    );
  }

  // Short permanent Director TV Output URL (?tv=1&club=bc41&obs=1)
  if (tvParam) {
    return (
      <Suspense fallback={<LazyFallback />}>
        <StreamOverlayView tableParam="director" />
      </Suspense>
    );
  }

  // Dedicated Overlay Mode for OBS / Prism Live Studio / Facebook / YouTube streams
  if (overlayTableParam) {
    return (
      <Suspense fallback={<LazyFallback />}>
        <StreamOverlayView tableParam={overlayTableParam} />
      </Suspense>
    );
  }

  if (appMode === 'admin') {
    return (
      <>
        <NeonBackdrop />
        <div style={{ position: 'relative', width: '100vw', height: '100dvh' }}>
          <Suspense fallback={<LazyFallback />}>
            <AdminView />
          </Suspense>
        </div>
      </>
    );
  }

  if (activeMatchId) {
    return (
      <>
        <NeonBackdrop />
        <div className="mobile-container" style={{ overflow: 'hidden' }}>
          {!isOnline && (
            <div style={{
              background: 'rgba(239, 68, 68, 0.92)',
              color: '#fff',
              padding: '6px 12px',
              fontSize: '0.76rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              flexShrink: 0
            }}>
              <WifiOff size={14} /> Hors-ligne — les scores seront synchronisés au retour réseau
            </div>
          )}
          <MatchView />
        </div>
      </>
    );
  }

  const renderView = () => {
    switch (activeTab) {
      case 'scan': return <ScanView />;
      case 'feed': return <FeedView />;
      case 'profile': return <ProfileView />;
      default: return <ScanView />;
    }
  };

  const mePlayer = currentUser ? players[currentUser] : undefined;

  return (
    <>
      <NeonBackdrop />
      <div style={{
        position: 'relative',
        height: '100dvh',
        width: '100vw',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        background: 'radial-gradient(circle at 50% 20%, rgba(15, 118, 110, 0.28) 0%, #030b0a 75%)'
      }}>
        {isDesktop && (
          <div style={{ position: 'absolute', top: '1.5rem', right: '1.8rem', display: 'flex', alignItems: 'center', gap: '0.75rem', zIndex: 50 }}>
            <span style={{
              fontSize: '0.78rem',
              color: '#FBBF24',
              background: 'rgba(245, 158, 11, 0.16)',
              padding: '4px 10px',
              borderRadius: '10px',
              border: '1px solid rgba(245, 158, 11, 0.4)',
              fontWeight: 800
            }}>
              {APP_VERSION}
            </span>
            <NeonToggleButton />
            <button
              onClick={() => setAppMode('admin')}
              className="btn btn-outline"
              style={{ background: 'rgba(4, 24, 21, 0.9)', padding: '0.55rem 1rem', fontSize: '0.84rem' }}
            >
              <Settings size={18} /> Retour Écran Gérant (TV)
            </button>
          </div>
        )}

        <div className="mobile-container">
          {/* Dedicated non-overlapping top header bar (identity + theme + neon + version) */}
          <div className="mobile-top-bar">
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              style={{
                background: mePlayer ? 'rgba(16, 185, 129, 0.16)' : 'rgba(255, 255, 255, 0.08)',
                border: `1px solid ${mePlayer ? 'rgba(52, 211, 153, 0.45)' : 'var(--border-color)'}`,
                color: theme === 'light' ? '#0F172A' : '#F8FAFC',
                borderRadius: '999px',
                padding: '3px 9px',
                fontSize: '0.72rem',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                cursor: 'pointer',
                maxWidth: '150px',
                minWidth: 0
              }}
              title="Mon profil joueur"
            >
              <User size={12} style={{ flexShrink: 0, color: mePlayer ? '#10B981' : 'var(--accent-primary)' }} />
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {mePlayer ? mePlayer.name : 'Qui suis-je ?'}
              </span>
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
              <button
                type="button"
                onClick={toggleTheme}
                style={{
                  background: theme === 'light' ? 'rgba(217, 119, 6, 0.12)' : 'rgba(255, 255, 255, 0.08)',
                  border: `1px solid ${theme === 'light' ? '#D97706' : 'rgba(251, 191, 36, 0.4)'}`,
                  color: theme === 'light' ? '#B45309' : '#FBBF24',
                  borderRadius: '8px',
                  padding: '3px 7px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '0.72rem',
                  fontWeight: 800
                }}
                title={theme === 'light' ? 'Mode Sombre 🌙' : 'Mode Clair ☀️'}
              >
                {theme === 'light' ? <Sun size={12} /> : <Moon size={12} />}
                {theme === 'light' ? 'Clair' : 'Sombre'}
              </button>
              <NeonToggleButton compact />
              <div style={{
                fontSize: '0.7rem',
                color: theme === 'light' ? '#B45309' : '#FBBF24',
                background: theme === 'light' ? 'rgba(217, 119, 6, 0.12)' : 'rgba(245, 158, 11, 0.18)',
                padding: '3px 7px',
                borderRadius: '8px',
                border: `1px solid ${theme === 'light' ? 'rgba(217, 119, 6, 0.35)' : 'rgba(251, 191, 36, 0.4)'}`,
                fontWeight: 800,
                pointerEvents: 'none'
              }}>
                {APP_VERSION}
              </div>
            </div>
          </div>

          {/* Offline status banner */}
          {!isOnline && (
            <div style={{
              background: 'rgba(239, 68, 68, 0.92)',
              color: '#fff',
              padding: '6px 12px',
              fontSize: '0.76rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              flexShrink: 0
            }}>
              <WifiOff size={14} /> Mode hors-ligne — reconnexion automatique dès que possible
            </div>
          )}

          {/* Deep-link loading / feedback banner */}
          {urlNotice && (
            <div style={{
              background: urlNotice.type === 'error'
                ? 'rgba(239, 68, 68, 0.18)'
                : urlNotice.type === 'loading'
                ? 'rgba(16, 185, 129, 0.16)'
                : 'rgba(251, 191, 36, 0.16)',
              borderBottom: `1px solid ${urlNotice.type === 'error' ? 'rgba(239, 68, 68, 0.45)' : 'rgba(251, 191, 36, 0.4)'}`,
              color: theme === 'light' ? '#0F172A' : '#F8FAFC',
              padding: '8px 12px',
              fontSize: '0.8rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              flexShrink: 0
            }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                {urlNotice.type === 'loading' && <Loader2 size={14} className="animate-spin" />}
                {urlNotice.text}
              </span>
              {urlNotice.type !== 'loading' && (
                <button
                  type="button"
                  onClick={() => setUrlNotice(null)}
                  aria-label="Fermer"
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'inherit',
                    cursor: 'pointer',
                    padding: '2px',
                    display: 'inline-flex'
                  }}
                >
                  <X size={15} />
                </button>
              )}
            </div>
          )}

          {/* "C'est ton tour !" callout banner when currentUser is assigned to a table */}
          {myTableCall && (
            <div
              className="live-table-glow"
              style={{
                margin: '10px 14px 0',
                padding: '10px 12px',
                borderRadius: '14px',
                background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.95) 0%, rgba(13, 92, 84, 0.98) 100%)',
                border: '1.5px solid #FBBF24',
                color: '#FFFFFF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                flexShrink: 0
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 900, fontSize: '0.86rem', color: '#FDE68A' }}>
                  {myTableCall.match.status === 'pending' ? "🎱 C'est ton tour !" : '🎱 Ton match est en cours'}
                </div>
                <div style={{
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  color: '#FFFFFF',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}>
                  {myTableCall.table ? (myTableCall.table.name || `Billard ${myTableCall.table.number}`) : 'Billard assigné'} • vs {myTableCall.opponentName}
                </div>
              </div>
              <button
                type="button"
                onClick={handleOpenMyMatch}
                className="btn btn-neon btn-inline"
                style={{
                  flexShrink: 0,
                  padding: '6px 10px',
                  fontSize: '0.76rem',
                  fontWeight: 900,
                  gap: '4px'
                }}
              >
                <Play size={13} /> Ouvrir mon match
              </button>
            </div>
          )}

          <div className="view-content page-transition" key={activeTab}>
            {renderView()}
          </div>

          <nav className="bottom-nav">
            <button className={`nav-item ${activeTab === 'feed' ? 'active' : ''}`} onClick={() => setActiveTab('feed')}>
              <Activity size={24} />
              <span>Live</span>
            </button>
            <button className={`nav-item ${activeTab === 'scan' ? 'active' : ''}`} onClick={() => setActiveTab('scan')}>
              <div style={{
                background: activeTab === 'scan' ? 'linear-gradient(135deg, var(--accent-primary), var(--accent-secondary))' : 'var(--bg-surface)',
                color: activeTab === 'scan' ? '#000' : '#CCFBF1',
                padding: '12px',
                borderRadius: '50%',
                transform: 'translateY(-10px)',
                boxShadow: activeTab === 'scan' ? 'var(--shadow-neon)' : 'none',
                border: activeTab === 'scan' ? 'none' : '1px solid var(--border-color)'
              }}>
                <QrCode size={28} />
              </div>
              <span style={{ transform: 'translateY(-10px)' }}>Jouer</span>
            </button>
            <button className={`nav-item ${activeTab === 'profile' ? 'active' : ''}`} onClick={() => setActiveTab('profile')}>
              <User size={24} />
              <span>Profil</span>
            </button>
          </nav>
        </div>
      </div>
    </>
  );
}

export default App;
