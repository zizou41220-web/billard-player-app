import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Grid,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Tv,
  X
} from 'lucide-react';

export interface ObsPreviewModalProps {
  onClose: () => void;
  transparentUrl: string;
  directorUrl: string;
  initialProfile?: 'transparent' | 'director';
  onDownloadScenePack?: () => void;
}

type PreviewBackground = 'checker' | 'billiard' | 'black';

const BilliardDemoBackdrop: React.FC = () => (
  <svg
    viewBox="0 0 1920 1080"
    width={1920}
    height={1080}
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
    aria-hidden="true"
  >
    <defs>
      <radialGradient id="obsDemoFloor" cx="50%" cy="48%" r="72%">
        <stop offset="0%" stopColor="#1e293b" />
        <stop offset="100%" stopColor="#070b12" />
      </radialGradient>
      <radialGradient id="obsDemoCloth" cx="50%" cy="45%" r="62%">
        <stop offset="0%" stopColor="#1b8a6b" />
        <stop offset="65%" stopColor="#0f5d4b" />
        <stop offset="100%" stopColor="#0a3e33" />
      </radialGradient>
      <linearGradient id="obsDemoRail" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#5c3822" />
        <stop offset="50%" stopColor="#3b2214" />
        <stop offset="100%" stopColor="#26150c" />
      </linearGradient>
      <radialGradient id="obsDemoLamp" cx="50%" cy="42%" r="48%">
        <stop offset="0%" stopColor="rgba(255, 250, 220, 0.22)" />
        <stop offset="100%" stopColor="rgba(255, 250, 220, 0)" />
      </radialGradient>
    </defs>

    {/* Club floor */}
    <rect x="0" y="0" width="1920" height="1080" fill="url(#obsDemoFloor)" />

    {/* Outer billiard wood frame */}
    <rect
      x="150"
      y="95"
      width="1620"
      height="860"
      rx="46"
      fill="url(#obsDemoRail)"
      stroke="#8c5a36"
      strokeWidth="6"
    />

    {/* Inner cloth */}
    <rect
      x="225"
      y="165"
      width="1470"
      height="720"
      rx="16"
      fill="url(#obsDemoCloth)"
      stroke="#062c24"
      strokeWidth="12"
    />

    {/* Baulk line & D-line */}
    <line x1="560" y1="171" x2="560" y2="879" stroke="rgba(255,255,255,0.22)" strokeWidth="3" />
    <circle cx="560" cy="525" r="7" fill="rgba(255,255,255,0.35)" />
    <circle cx="1320" cy="525" r="7" fill="rgba(255,255,255,0.35)" />

    {/* 6 Pockets */}
    {[
      [230, 170],
      [960, 160],
      [1690, 170],
      [230, 880],
      [960, 890],
      [1690, 880]
    ].map(([cx, cy], i) => (
      <circle key={i} cx={cx} cy={cy} r="36" fill="#05070a" stroke="#b48a52" strokeWidth="5" />
    ))}

    {/* Scattered billiard balls for visual scale & contrast check */}
    <g>
      {/* Cue ball */}
      <circle cx="490" cy="495" r="22" fill="#f8fafc" stroke="rgba(0,0,0,0.35)" strokeWidth="2" />
      {/* 8-ball */}
      <circle cx="1140" cy="450" r="22" fill="#0f172a" stroke="rgba(255,255,255,0.25)" strokeWidth="2" />
      <circle cx="1140" cy="450" r="9" fill="#ffffff" />
      {/* Red / Yellow / Blue / Orange balls */}
      <circle cx="1290" cy="390" r="22" fill="#ef4444" />
      <circle cx="1365" cy="485" r="22" fill="#facc15" />
      <circle cx="1225" cy="560" r="22" fill="#ef4444" />
      <circle cx="1430" cy="340" r="22" fill="#facc15" />
      <circle cx="1010" cy="610" r="22" fill="#ef4444" />
      <circle cx="835" cy="365" r="22" fill="#facc15" />
      <circle cx="1495" cy="625" r="22" fill="#ef4444" />
    </g>

    {/* Overhead spotlight glow */}
    <rect x="225" y="165" width="1470" height="720" fill="url(#obsDemoLamp)" />

    {/* Subtle watermark indicating demo camera feed */}
    <g opacity="0.62">
      <rect x="755" y="200" width="410" height="44" rx="22" fill="rgba(5, 10, 20, 0.55)" />
      <text
        x="960"
        y="229"
        textAnchor="middle"
        fill="#E2E8F0"
        fontSize="20"
        fontWeight="700"
        fontFamily="Outfit, Inter, system-ui, sans-serif"
      >
        🎥 CAMÉRA BILLARD SIMULÉE (PC PRO)
      </text>
    </g>
  </svg>
);

export const ObsPreviewModal: React.FC<ObsPreviewModalProps> = ({
  onClose,
  transparentUrl,
  directorUrl,
  initialProfile = 'transparent',
  onDownloadScenePack
}) => {
  const [profile, setProfile] = useState<'transparent' | 'director'>(initialProfile);
  const [backdrop, setBackdrop] = useState<PreviewBackground>('billiard');
  const [showSafeZones, setShowSafeZones] = useState<boolean>(true);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);
  const [scale, setScale] = useState<number>(0.45);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const activeUrl = profile === 'transparent' ? transparentUrl : directorUrl;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const updateScale = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) {
        setScale(rect.width / 1920);
      }
    };
    updateScale();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateScale);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, []);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(activeUrl);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = activeUrl;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      document.body.removeChild(ta);
    }
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2400);
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 6000,
        background: 'rgba(2, 8, 12, 0.86)',
        backdropFilter: 'blur(10px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="live-studio-surface stats-modal-pop"
        style={{
          width: '100%',
          maxWidth: '1120px',
          maxHeight: '95dvh',
          overflowY: 'auto',
          borderRadius: '18px',
          background: 'linear-gradient(160deg, #0b1622 0%, #060b13 100%)',
          border: '1.5px solid rgba(56, 189, 248, 0.45)',
          boxShadow: '0 26px 70px rgba(0, 0, 0, 0.8), 0 0 36px rgba(16, 185, 129, 0.2)',
          padding: '1.1rem 1.25rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
          color: '#F8FAFC'
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <div style={{
              width: '34px',
              height: '34px',
              borderRadius: '10px',
              background: 'rgba(59, 130, 246, 0.18)',
              border: '1px solid rgba(59, 130, 246, 0.5)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#60A5FA'
            }}>
              <Monitor size={18} />
            </div>
            <div>
              <div style={{ fontWeight: 900, fontSize: '1.05rem', color: '#F8FAFC' }}>
                Simulateur &amp; Prévisualisation OBS Studio (1920 × 1080)
              </div>
              <div style={{ fontSize: '0.74rem', color: '#94A3B8' }}>
                Testez votre rendu exactement comme dans OBS Source Navigateur — sans OBS installé sur ce PC
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la prévisualisation OBS"
            style={{
              background: 'rgba(255,255,255,0.08)',
              border: '1px solid rgba(255,255,255,0.2)',
              color: '#fff',
              width: '34px',
              height: '34px',
              borderRadius: '50%',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer'
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Profile & Background Controls */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.6rem',
          background: 'rgba(255, 255, 255, 0.04)',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          borderRadius: '12px',
          padding: '0.55rem 0.75rem'
        }}>
          {/* Profile switcher */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setProfile('transparent')}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '0.76rem',
                fontWeight: 800,
                cursor: 'pointer',
                border: `1.5px solid ${profile === 'transparent' ? '#34D399' : 'rgba(255,255,255,0.16)'}`,
                background: profile === 'transparent' ? 'rgba(16, 185, 129, 0.22)' : 'transparent',
                color: profile === 'transparent' ? '#6EE7B7' : '#CBD5E1',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Eye size={14} /> 🎱 Score Transparent (sur caméra OBS)
            </button>
            <button
              type="button"
              onClick={() => setProfile('director')}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '0.76rem',
                fontWeight: 800,
                cursor: 'pointer',
                border: `1.5px solid ${profile === 'director' ? '#60A5FA' : 'rgba(255,255,255,0.16)'}`,
                background: profile === 'director' ? 'rgba(59, 130, 246, 0.22)' : 'transparent',
                color: profile === 'director' ? '#93C5FD' : '#CBD5E1',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Tv size={14} /> 📺 Régie Complète (MonClubBillard)
            </button>
          </div>

          {/* Backdrop & Safe Zones */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
            {profile === 'transparent' && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'rgba(0,0,0,0.35)', padding: '3px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)' }}>
                {[
                  { id: 'checker' as const, label: '🏁 Damier' },
                  { id: 'billiard' as const, label: '🎱 Billard démo' },
                  { id: 'black' as const, label: '⬛ Noir' }
                ].map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => setBackdrop(bg.id)}
                    style={{
                      padding: '4px 9px',
                      borderRadius: '6px',
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      border: 'none',
                      cursor: 'pointer',
                      background: backdrop === bg.id ? '#FBBF24' : 'transparent',
                      color: backdrop === bg.id ? '#041311' : '#CBD5E1'
                    }}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowSafeZones((v) => !v)}
              style={{
                padding: '5px 10px',
                borderRadius: '8px',
                fontSize: '0.73rem',
                fontWeight: 800,
                cursor: 'pointer',
                border: `1px solid ${showSafeZones ? 'rgba(251, 191, 36, 0.6)' : 'rgba(255,255,255,0.16)'}`,
                background: showSafeZones ? 'rgba(251, 191, 36, 0.16)' : 'transparent',
                color: showSafeZones ? '#FDE68A' : '#CBD5E1',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px'
              }}
              title="Afficher les zones habituellement recouvertes par Facebook Live et YouTube Live"
            >
              <Grid size={13} /> Zones sûres FB / YT
            </button>
          </div>
        </div>

        {/* Exact 1920x1080 Scaled Canvas Preview */}
        <div
          ref={viewportRef}
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: '16 / 9',
            borderRadius: '12px',
            overflow: 'hidden',
            border: '2px solid rgba(251, 191, 36, 0.45)',
            boxShadow: '0 14px 40px rgba(0, 0, 0, 0.65)',
            background: '#05080f'
          }}
        >
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '1920px',
              height: '1080px',
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              overflow: 'hidden'
            }}
          >
            {/* Simulated Background Layer (visible through transparent overlay) */}
            {profile === 'transparent' ? (
              backdrop === 'checker' ? (
                <div className="obs-checkerboard-bg" style={{ position: 'absolute', inset: 0 }} />
              ) : backdrop === 'billiard' ? (
                <BilliardDemoBackdrop />
              ) : (
                <div style={{ position: 'absolute', inset: 0, background: '#05080f' }} />
              )
            ) : (
              <div style={{ position: 'absolute', inset: 0, background: '#02040a' }} />
            )}

            {/* Real 1920x1080 OBS Browser Source iframe */}
            <iframe
              key={`${profile}-${reloadNonce}`}
              src={activeUrl}
              width={1920}
              height={1080}
              title={`Prévisualisation OBS 1920×1080 (${profile})`}
              allow="autoplay; camera; microphone; fullscreen"
              style={{
                position: 'absolute',
                inset: 0,
                width: '1920px',
                height: '1080px',
                border: 'none',
                background: 'transparent',
                colorScheme: 'normal'
              }}
            />

            {/* Optional Facebook / YouTube Live Safe Zones Overlay */}
            {showSafeZones && (
              <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 20 }}>
                {/* 5% TV Title-Safe Margin */}
                <div style={{
                  position: 'absolute',
                  inset: '54px 96px',
                  border: '2px dashed rgba(255, 255, 255, 0.25)',
                  borderRadius: '10px'
                }} />

                {/* Top-Left LIVE badge & viewers (Facebook / YouTube) */}
                <div style={{
                  position: 'absolute',
                  top: '36px',
                  left: '44px',
                  width: '280px',
                  height: '66px',
                  borderRadius: '12px',
                  border: '2px dashed rgba(239, 68, 68, 0.75)',
                  background: 'rgba(239, 68, 68, 0.14)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#FCA5A5',
                  fontSize: '20px',
                  fontWeight: 800,
                  fontFamily: 'Outfit, system-ui, sans-serif'
                }}>
                  Badge LIVE / Vues (FB/YT)
                </div>

                {/* Bottom-Right Live Chat / Reactions Overlay */}
                <div style={{
                  position: 'absolute',
                  right: '44px',
                  bottom: '54px',
                  width: '480px',
                  height: '330px',
                  borderRadius: '16px',
                  border: '2px dashed rgba(56, 189, 248, 0.72)',
                  background: 'rgba(56, 189, 248, 0.1)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  color: '#BAE6FD',
                  fontSize: '21px',
                  fontWeight: 800,
                  fontFamily: 'Outfit, system-ui, sans-serif',
                  textAlign: 'center',
                  padding: '20px'
                }}>
                  <span>💬 Zone Chat &amp; Réactions</span>
                  <span style={{ fontSize: '16px', fontWeight: 600, opacity: 0.9 }}>
                    Facebook Live / YouTube (évitez d&apos;y placer un logo clé)
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Corner Resolution Pill */}
          <div style={{
            position: 'absolute',
            top: '8px',
            right: '8px',
            zIndex: 25,
            background: 'rgba(4, 10, 18, 0.85)',
            border: '1px solid rgba(251, 191, 36, 0.45)',
            color: '#FDE68A',
            fontSize: '0.68rem',
            fontWeight: 800,
            padding: '3px 8px',
            borderRadius: '999px',
            pointerEvents: 'none'
          }}>
            1920 × 1080 • {Math.round(scale * 100)}%
          </div>
        </div>

        {/* URL & Action Bar */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          flexWrap: 'wrap',
          background: 'rgba(0, 0, 0, 0.35)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          borderRadius: '12px',
          padding: '0.65rem 0.8rem'
        }}>
          <span style={{
            fontSize: '0.7rem',
            fontWeight: 900,
            color: '#FBBF24',
            background: 'rgba(251, 191, 36, 0.14)',
            border: '1px solid rgba(251, 191, 36, 0.4)',
            padding: '4px 8px',
            borderRadius: '8px',
            flexShrink: 0
          }}>
            1920×1080
          </span>
          <input
            type="text"
            readOnly
            className="input-field"
            value={activeUrl}
            onFocus={(e) => e.currentTarget.select()}
            style={{ flex: '1 1 260px', fontSize: '0.75rem', padding: '0.45rem 0.65rem' }}
          />
          <button
            type="button"
            className="btn btn-neon"
            onClick={handleCopyUrl}
            style={{ width: 'auto', padding: '0.48rem 0.9rem', fontSize: '0.76rem', fontWeight: 900 }}
          >
            {copiedUrl ? <Check size={14} /> : <Copy size={14} />}
            {copiedUrl ? 'Copié !' : 'Copier URL OBS'}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setReloadNonce((n) => n + 1)}
            style={{ width: 'auto', padding: '0.48rem 0.8rem', fontSize: '0.76rem' }}
            title="Recharger l'aperçu comme « Actualiser le cache » dans OBS"
          >
            <RefreshCw size={14} /> Recharger
          </button>
          {onDownloadScenePack && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={onDownloadScenePack}
              style={{
                width: 'auto',
                padding: '0.48rem 0.85rem',
                fontSize: '0.76rem',
                borderColor: 'rgba(52, 211, 153, 0.6)',
                color: '#6EE7B7',
                background: 'rgba(16, 185, 129, 0.14)'
              }}
              title="Télécharger le fichier Collection de scènes OBS prêt à importer sans clé USB"
            >
              <Download size={14} /> Pack Scènes OBS (.json)
            </button>
          )}
          <a
            href={activeUrl}
            target="_blank"
            rel="noreferrer"
            className="btn btn-outline"
            style={{ width: 'auto', padding: '0.48rem 0.75rem', fontSize: '0.76rem', textDecoration: 'none' }}
            title="Ouvrir cette URL dans un nouvel onglet"
          >
            <ExternalLink size={14} /> Onglet
          </a>
        </div>

        {/* 3-Step No-USB Club Import Memo */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '0.55rem',
          fontSize: '0.74rem',
          color: '#CBD5E1'
        }}>
          <div style={{ background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.25)', borderRadius: '10px', padding: '0.55rem 0.75rem' }}>
            <strong style={{ color: '#6EE7B7', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <ShieldCheck size={13} /> 1. Au club (sans clé USB)
            </strong>
            <div style={{ marginTop: '2px' }}>
              Ouvrez ce site dans Chrome sur le PC du club et cliquez sur <b>Pack Scènes OBS (.json)</b>.
            </div>
          </div>
          <div style={{ background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.25)', borderRadius: '10px', padding: '0.55rem 0.75rem' }}>
            <strong style={{ color: '#93C5FD' }}>2. Importer dans OBS (3 clics)</strong>
            <div style={{ marginTop: '2px' }}>
              OBS → <b>Collection de scènes → Importer</b> → sélectionnez le fichier dans <b>Téléchargements</b>.
            </div>
          </div>
          <div style={{ background: 'rgba(251, 191, 36, 0.08)', border: '1px solid rgba(251, 191, 36, 0.25)', borderRadius: '10px', padding: '0.55rem 0.75rem' }}>
            <strong style={{ color: '#FDE68A' }}>3. Lancer &amp; Piloter à distance</strong>
            <div style={{ marginTop: '2px' }}>
              Les scores et l&apos;habillage préparés sur votre PC pro se synchronisent en direct dans OBS via le cloud.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ObsPreviewModal;
