import React, { useMemo, useState } from 'react';
import { useStore } from '../store';
import { Trophy, Crosshair, Swords, Search, UserCheck, RefreshCw } from 'lucide-react';
import { getClubLogoUrl, defaultClubLogo } from '../utils/logo';
import { getPlayerAvatar } from '../utils/avatar';
import { computeAllPlayersStats, calculatePlayerClubPoints } from '../utils/playerStats';
import { PlayerStatsModal } from './PlayerStatsDashboard';

const ProfileView: React.FC = () => {
  const { currentUser, setCurrentUser, players, matches, tournaments, currentClub } = useStore();
  const [showStats, setShowStats] = useState(false);
  const [isSelecting, setIsSelecting] = useState(false);
  const [search, setSearch] = useState('');

  const computedPlayers = useMemo(() => {
    return computeAllPlayersStats(players, matches, tournaments);
  }, [players, matches, tournaments]);

  const sortedClubPlayers = useMemo(() => {
    return Object.values(computedPlayers)
      .filter((p) => Boolean(p && p.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  }, [computedPlayers]);

  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sortedClubPlayers;
    return sortedClubPlayers.filter((p) => p.name.toLowerCase().includes(q));
  }, [sortedClubPlayers, search]);

  const me = currentUser ? (computedPlayers[currentUser] || players[currentUser]) : undefined;

  // Identity picker ("Qui êtes-vous ?") when no player is selected or user clicks "Changer de joueur"
  if (!me || isSelecting) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
        <div style={{ textAlign: 'center', marginTop: '0.25rem' }}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            background: '#ffffff',
            padding: '4px 12px',
            borderRadius: '12px',
            boxShadow: '0 4px 14px rgba(0,0,0,0.25)',
            marginBottom: '0.75rem'
          }}>
            <img
              src={getClubLogoUrl(currentClub.logoUrl)}
              alt={currentClub.name}
              style={{ height: '24px', objectFit: 'contain' }}
              onError={(e) => { e.currentTarget.src = defaultClubLogo; }}
            />
            <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0F172A' }}>{currentClub.name}</span>
          </div>
          <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.45rem' }}>Qui êtes-vous ?</h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: 0 }}>
            Sélectionnez votre profil pour voir vos stats et recevoir les alertes quand c&apos;est votre tour.
          </p>
        </div>

        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', padding: '1rem' }}>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search size={16} color="#CCFBF1" style={{ position: 'absolute', left: '12px', pointerEvents: 'none' }} />
            <input
              type="text"
              className="input-field"
              placeholder="Rechercher mon nom…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ paddingLeft: '36px' }}
            />
          </div>

          {sortedClubPlayers.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '1.5rem 0.5rem', color: '#CCFBF1', fontSize: '0.88rem' }}>
              Aucun joueur n&apos;est encore enregistré dans ce club.
            </div>
          ) : filteredPlayers.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '1.2rem 0.5rem', color: '#CCFBF1', fontSize: '0.86rem' }}>
              Aucun joueur trouvé pour « {search} ».
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '52dvh', overflowY: 'auto', paddingRight: '2px' }}>
              {filteredPlayers.map((p) => {
                const isSelected = p.id === currentUser;
                const isPrestige = p.level === 'Prestige' || p.level === 'Confirmé';
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setCurrentUser(p.id);
                      setIsSelecting(false);
                      setSearch('');
                    }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.75rem',
                      padding: '0.65rem 0.8rem',
                      borderRadius: '12px',
                      background: isSelected ? 'rgba(16, 185, 129, 0.25)' : 'rgba(0, 0, 0, 0.28)',
                      border: `1.5px solid ${isSelected ? '#34D399' : 'rgba(45, 212, 191, 0.25)'}`,
                      color: '#FFFFFF',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontFamily: 'inherit'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', minWidth: 0 }}>
                      <img
                        src={getPlayerAvatar(p)}
                        alt={p.name}
                        style={{
                          width: '38px',
                          height: '38px',
                          borderRadius: '50%',
                          objectFit: 'cover',
                          flexShrink: 0,
                          border: `2px solid ${isPrestige ? '#ffd700' : 'var(--accent-primary)'}`
                        }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: '0.94rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {p.name}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: isPrestige ? '#FDE68A' : '#CCFBF1' }}>
                          {isPrestige ? '👑 Prestige' : '🎯 Amateur'} • {p.stats.matchesPlayed} match{p.stats.matchesPlayed > 1 ? 's' : ''}
                        </div>
                      </div>
                    </div>
                    <span style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '0.74rem',
                      fontWeight: 800,
                      color: isSelected ? '#041311' : '#FBBF24',
                      background: isSelected ? '#34D399' : 'rgba(251, 191, 36, 0.14)',
                      padding: '4px 9px',
                      borderRadius: '999px',
                      flexShrink: 0
                    }}>
                      <UserCheck size={13} /> {isSelected ? 'Moi' : 'Choisir'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {me && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setIsSelecting(false);
                setSearch('');
              }}
              style={{ padding: '0.65rem 1rem', fontSize: '0.86rem' }}
            >
              Annuler
            </button>
          )}
        </div>
      </div>
    );
  }

  const clubPoints = me.stats.points ?? calculatePlayerClubPoints(me.stats);
  const isPrestige = me.level === 'Prestige' || me.level === 'Confirmé';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.35rem' }}>
      {/* Switch player action */}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button
          type="button"
          className="btn btn-outline btn-inline"
          onClick={() => setIsSelecting(true)}
          style={{
            padding: '5px 11px',
            fontSize: '0.78rem',
            borderRadius: '10px',
            gap: '5px'
          }}
        >
          <RefreshCw size={13} /> Changer de joueur
        </button>
      </div>

      <div style={{ textAlign: 'center' }}>
        <img
          src={getPlayerAvatar(me)}
          alt={me.name}
          style={{
            width: '96px',
            height: '96px',
            borderRadius: '50%',
            margin: '0 auto 0.8rem',
            objectFit: 'cover',
            border: `3px solid ${isPrestige ? '#ffd700' : 'var(--accent-primary)'}`,
            boxShadow: '0 0 20px rgba(0, 255, 170, 0.2)'
          }}
        />
        <h2 style={{ marginBottom: '0.4rem' }}>{me.name}</h2>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
          <span style={{
            color: isPrestige ? '#D97706' : '#10B981',
            fontSize: '0.88rem',
            letterSpacing: '1px',
            fontWeight: 800
          }}>
            STATUT : {isPrestige ? '👑 PRESTIGE' : 'AMATEUR'}
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: '#ffffff', padding: '2px 8px', borderRadius: '8px', boxShadow: '0 2px 8px rgba(0,0,0,0.2)', marginTop: '4px' }}>
            <img src={getClubLogoUrl(currentClub.logoUrl)} alt={currentClub.name} style={{ height: '18px', objectFit: 'contain' }} onError={(e) => { e.currentTarget.src = defaultClubLogo; }} />
            <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0F172A' }}>{me.clubName || currentClub.name}</span>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '0.45rem', padding: '1.25rem 0.75rem' }}>
          <Trophy size={26} color="var(--accent-primary)" />
          <span style={{ fontSize: '1.9rem', fontWeight: 800 }}>{me.stats.winRate}%</span>
          <span style={{ fontSize: '0.73rem', color: '#CCFBF1', fontWeight: 600 }}>
            WIN RATE ({me.stats.wins}V - {me.stats.losses ?? (me.stats.matchesPlayed - me.stats.wins)}D)
          </span>
        </div>
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '0.45rem', padding: '1.25rem 0.75rem' }}>
          <Swords size={26} color="var(--accent-secondary)" />
          <span style={{ fontSize: '1.9rem', fontWeight: 800 }}>{me.stats.matchesPlayed}</span>
          <span style={{ fontSize: '0.73rem', color: '#CCFBF1', fontWeight: 600 }}>MATCHS JOUÉS</span>
        </div>
      </div>

      {/* Row 2 Stats: Manches & Titres */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.85rem' }}>
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '0.3rem', padding: '0.95rem 0.65rem' }}>
          <span style={{ fontSize: '1.3rem', fontWeight: 800, color: (me.stats.setDiff ?? 0) >= 0 ? 'var(--accent-primary)' : '#f87171' }}>
            {(me.stats.setDiff ?? 0) >= 0 ? `+${me.stats.setDiff ?? 0}` : me.stats.setDiff}
          </span>
          <span style={{ fontSize: '0.7rem', color: '#CCFBF1', fontWeight: 600 }}>
            DIFF. MANCHES ({me.stats.setsWon ?? 0} / {me.stats.setsLost ?? 0})
          </span>
        </div>
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '0.3rem', padding: '0.95rem 0.65rem' }}>
          <span style={{ fontSize: '1.05rem', fontWeight: 800, color: '#ffd700', whiteSpace: 'nowrap' }}>
            🥇 {me.stats.tournamentsWon ?? 0} • 🥈 {me.stats.tournamentsSecond ?? 0} • 🥉 {me.stats.tournamentsThird ?? 0}
          </span>
          <span style={{ fontSize: '0.7rem', color: '#CCFBF1', fontWeight: 600 }}>
            PODIUMS ({me.stats.tournamentsPlayed ?? 0} tournois • {clubPoints} pts)
          </span>
        </div>
      </div>

      <div className="glass-card">
        <h3 style={{ marginBottom: '0.9rem', display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#FFFFFF' }}>
          <Crosshair size={20} color="#f87171" />
          Rivalités &amp; Historique
        </h3>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', padding: '0.9rem', background: 'rgba(255,0,0,0.12)', borderRadius: '12px', border: '1px solid rgba(255, 68, 68, 0.25)' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '0.73rem', color: '#CCFBF1', fontWeight: 600 }}>BÊTE NOIRE</div>
            <div style={{ fontWeight: 700, fontSize: '0.96rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {me.stats.nemesisId && players[me.stats.nemesisId] ? players[me.stats.nemesisId].name : 'Aucun'}
            </div>
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div style={{ fontSize: '0.73rem', color: '#fca5a5', fontWeight: 600 }}>Taux de défaite</div>
            <div style={{ fontWeight: 800, color: '#fca5a5', fontSize: '0.96rem' }}>
              {me.stats.nemesisLossRate !== undefined ? `${me.stats.nemesisLossRate}%` : (me.stats.nemesisLosses ? `${me.stats.nemesisLosses} déf.` : '-')}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', padding: '0.9rem', background: 'rgba(0,240,255,0.08)', borderRadius: '12px', marginTop: '0.8rem', border: '1px solid rgba(0, 240, 255, 0.25)' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '0.73rem', color: '#CCFBF1', fontWeight: 600 }}>RIVAL LE PLUS FRÉQUENT</div>
            <div style={{ fontWeight: 700, fontSize: '0.96rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {me.stats.bestFriendId && players[me.stats.bestFriendId] ? players[me.stats.bestFriendId].name : 'Aucun'}
            </div>
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div style={{ fontSize: '0.73rem', color: 'var(--accent-primary)', fontWeight: 600 }}>Matchs disputés</div>
            <div style={{ fontWeight: 800, color: 'var(--accent-primary)', fontSize: '0.96rem' }}>
              {me.stats.bestFriendMatches ?? '-'}
            </div>
          </div>
        </div>
      </div>

      <button type="button" className="btn btn-surface" style={{ marginTop: 'auto' }} onClick={() => setShowStats(true)}>
        📊 Mon tableau de bord complet
      </button>
      {showStats && <PlayerStatsModal playerId={me.id} onClose={() => setShowStats(false)} />}
    </div>
  );
};

export default ProfileView;
