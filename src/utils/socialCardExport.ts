import { Match, Player, Tournament } from '../types';
import { getRoundLabel, isByeMatch, isRealFinishedMatch } from './bracket';
import { getTournamentQualificationStatus } from './qualifiers';
import { isPlayerPrestige } from './handicap';

export interface SocialCardPlayer {
  name: string;
  avatarUrl?: string;
  level?: string;
}

function loadImageSafe(url?: string, timeoutMs = 2500): Promise<HTMLImageElement | null> {
  if (!url || typeof window === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const done = (res: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    if (!url.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      clearTimeout(timer);
      done(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      done(null);
    };
    img.src = url;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function getInitials(name: string): string {
  const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

async function drawAvatarCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  player: SocialCardPlayer,
  borderColor: string,
  borderWidth = 6
) {
  const img = await loadImageSafe(player.avatarUrl);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#0a2520';
  ctx.fill();
  ctx.clip();

  if (img && img.width > 0 && img.height > 0) {
    const scale = Math.max((radius * 2) / img.width, (radius * 2) / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
  } else {
    const grad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    grad.addColorStop(0, '#0f766e');
    grad.addColorStop(1, '#064e3b');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

    ctx.fillStyle = '#fef3c7';
    ctx.font = `900 ${Math.round(radius * 0.72)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getInitials(player.name), cx, cy + 2);
  }
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = borderWidth;
  ctx.stroke();
  ctx.restore();
}

function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number
) {
  let out = text;
  if (ctx.measureText(out).width > maxWidth) {
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
      out = out.slice(0, -1);
    }
    out = `${out}…`;
  }
  ctx.fillText(out, x, y);
}

function drawCardBackground(ctx: CanvasRenderingContext2D, size: number) {
  const bg = ctx.createRadialGradient(size * 0.5, size * 0.22, 40, size * 0.5, size * 0.5, size * 0.78);
  bg.addColorStop(0, '#0d3b33');
  bg.addColorStop(0.55, '#061c19');
  bg.addColorStop(1, '#030b0d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Halo lumineux or subtil en haut
  const glow = ctx.createRadialGradient(size * 0.5, 110, 10, size * 0.5, 110, 420);
  glow.addColorStop(0, 'rgba(251, 191, 36, 0.18)');
  glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  // Double cadre émeraude & or
  ctx.save();
  drawRoundedRect(ctx, 28, 28, size - 56, size - 56, 36);
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
  ctx.lineWidth = 3;
  ctx.stroke();

  drawRoundedRect(ctx, 42, 42, size - 84, size - 84, 28);
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

async function drawClubHeader(
  ctx: CanvasRenderingContext2D,
  size: number,
  clubName: string,
  clubLogoUrl?: string
) {
  const logoImg = await loadImageSafe(clubLogoUrl);
  const badgeW = 92;
  const badgeH = 92;
  const startY = 74;

  if (logoImg) {
    ctx.save();
    drawRoundedRect(ctx, size / 2 - badgeW / 2, startY, badgeW, badgeH, 20);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.restore();

    const ratio = Math.min((badgeW - 16) / logoImg.width, (badgeH - 16) / logoImg.height);
    const dw = logoImg.width * ratio;
    const dh = logoImg.height * ratio;
    ctx.drawImage(logoImg, size / 2 - dw / 2, startY + (badgeH - dh) / 2, dw, dh);
  }

  ctx.save();
  ctx.fillStyle = '#34d399';
  ctx.font = '800 28px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawTruncatedText(ctx, clubName.toUpperCase(), size / 2, logoImg ? startY + badgeH + 34 : startY + 34, size - 140);
  ctx.restore();
}

function slugifyFilename(input: string): string {
  return (input || 'tournoi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'tournoi';
}

async function shareOrDownloadCanvas(
  canvas: HTMLCanvasElement,
  filename: string,
  shareTitle: string,
  shareText: string
): Promise<'shared' | 'downloaded'> {
  const blob: Blob | null = await new Promise(resolve => canvas.toBlob(resolve, 'image/png', 1.0));
  if (!blob) throw new Error('Impossible de générer image PNG');

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          files: [file]
        });
        return 'shared';
      }
    } catch {
      // L'utilisateur a annulé ou le navigateur bloque le share -> téléchargement direct
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}

export async function exportTournamentPodiumCard(params: {
  clubName: string;
  clubLogoUrl?: string;
  tournamentName: string;
  dateLabel?: string;
  participantsCount: number;
  matchesCount?: number;
  champion: SocialCardPlayer;
  runnerUp?: SocialCardPlayer | null;
  thirdPlace?: SocialCardPlayer | null;
}): Promise<'shared' | 'downloaded'> {
  const SIZE = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');

  drawCardBackground(ctx, SIZE);
  await drawClubHeader(ctx, SIZE, params.clubName, params.clubLogoUrl);

  // Titre Tournoi + Badge date / nb joueurs
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 50px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawTruncatedText(ctx, params.tournamentName, SIZE / 2, 266, SIZE - 140);

  const dateText = params.dateLabel || new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
  const metaText = `${dateText}  •  ${params.participantsCount} joueurs${params.matchesCount ? `  •  ${params.matchesCount} matchs` : ''}`;
  ctx.fillStyle = '#a7f3d0';
  ctx.font = '700 24px Inter, system-ui, sans-serif';
  ctx.fillText(metaText, SIZE / 2, 322);
  ctx.restore();

  // Podium : 2ème à gauche, 1er au centre, 3ème à droite
  const drawPedestal = async (
    rank: 1 | 2 | 3,
    player: SocialCardPlayer | null | undefined,
    cx: number,
    topY: number,
    pedW: number,
    pedH: number,
    accent: string,
    medal: string,
    rankLabel: string
  ) => {
    if (!player) return;
    const avatarR = rank === 1 ? 82 : 64;
    const avatarY = topY - avatarR - 22;

    if (rank === 1) {
      ctx.save();
      ctx.font = '900 44px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('👑', cx, avatarY - avatarR - 24);
      ctx.restore();
    }

    await drawAvatarCircle(ctx, cx, avatarY, avatarR, player, accent, rank === 1 ? 7 : 5);

    // Socle
    ctx.save();
    drawRoundedRect(ctx, cx - pedW / 2, topY, pedW, pedH, 24);
    const pedGrad = ctx.createLinearGradient(cx, topY, cx, topY + pedH);
    if (rank === 1) {
      pedGrad.addColorStop(0, 'rgba(251, 191, 36, 0.28)');
      pedGrad.addColorStop(1, 'rgba(120, 53, 15, 0.22)');
    } else if (rank === 2) {
      pedGrad.addColorStop(0, 'rgba(226, 232, 240, 0.18)');
      pedGrad.addColorStop(1, 'rgba(30, 41, 59, 0.35)');
    } else {
      pedGrad.addColorStop(0, 'rgba(245, 158, 11, 0.18)');
      pedGrad.addColorStop(1, 'rgba(69, 26, 3, 0.30)');
    }
    ctx.fillStyle = pedGrad;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = rank === 1 ? 3 : 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${rank === 1 ? 42 : 34}px Inter, system-ui, sans-serif`;
    ctx.fillText(medal, cx, topY + 46);

    ctx.fillStyle = accent;
    ctx.font = '800 21px Inter, system-ui, sans-serif';
    ctx.fillText(rankLabel, cx, topY + 86);

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${rank === 1 ? 32 : 26}px Inter, system-ui, sans-serif`;
    drawTruncatedText(ctx, player.name, cx, topY + 132, pedW - 28);

    if (player.level) {
      const prestige = isPlayerPrestige(player.level);
      ctx.fillStyle = prestige ? '#fde68a' : '#6ee7b7';
      ctx.font = '700 20px Inter, system-ui, sans-serif';
      ctx.fillText(prestige ? '★ Prestige' : 'Amateur', cx, topY + 168);
    }
    ctx.restore();
  };

  await drawPedestal(2, params.runnerUp, 218, 635, 276, 275, '#e2e8f0', '🥈', '2ÈME PLACE');
  await drawPedestal(1, params.champion, 540, 560, 324, 350, '#fbbf24', '🏆', 'CHAMPION');
  await drawPedestal(3, params.thirdPlace, 862, 665, 276, 245, '#f59e0b', '🥉', '3ÈME PLACE');

  // Pied de carte
  ctx.save();
  ctx.fillStyle = 'rgba(204, 251, 241, 0.65)';
  ctx.font = '700 22px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('🎱 MonClubBillard  •  Podium Officiel', SIZE / 2, 985);
  ctx.restore();

  const filename = `podium-${slugifyFilename(params.tournamentName)}.png`;
  return shareOrDownloadCanvas(
    canvas,
    filename,
    `Podium ${params.tournamentName}`,
    `🏆 ${params.champion.name} remporte ${params.tournamentName} (${params.clubName}) !`
  );
}

export async function exportMatchPosterCard(params: {
  clubName: string;
  clubLogoUrl?: string;
  tournamentName?: string;
  stageLabel: string;
  player1: SocialCardPlayer;
  player2: SocialCardPlayer;
  score1?: number;
  score2?: number;
  showScore?: boolean;
  tableName?: string;
  formatLabel?: string;
}): Promise<'shared' | 'downloaded'> {
  const SIZE = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');

  drawCardBackground(ctx, SIZE);
  await drawClubHeader(ctx, SIZE, params.clubName, params.clubLogoUrl);

  // Bandeau phase / tournoi
  ctx.save();
  if (params.tournamentName) {
    ctx.fillStyle = '#ccfBF1';
    ctx.font = '700 28px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    drawTruncatedText(ctx, params.tournamentName, SIZE / 2, 248, SIZE - 140);
  }

  // Pilule Stage
  const stageText = params.stageLabel.toUpperCase();
  ctx.font = '900 30px Inter, system-ui, sans-serif';
  const tw = Math.min(SIZE - 160, ctx.measureText(stageText).width + 72);
  drawRoundedRect(ctx, SIZE / 2 - tw / 2, 282, tw, 60, 30);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
  ctx.fill();
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#fde68a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawTruncatedText(ctx, stageText, SIZE / 2, 312, tw - 32);
  ctx.restore();

  // Cartes Joueur 1 & Joueur 2
  const drawFighter = async (player: SocialCardPlayer, cx: number, isWinner: boolean) => {
    const prestige = isPlayerPrestige(player.level);
    const border = isWinner ? '#fbbf24' : (prestige ? '#f59e0b' : '#34d399');

    ctx.save();
    drawRoundedRect(ctx, cx - 195, 390, 390, 420, 28);
    ctx.fillStyle = isWinner ? 'rgba(251, 191, 36, 0.14)' : 'rgba(3, 18, 16, 0.65)';
    ctx.fill();
    ctx.strokeStyle = isWinner ? '#fbbf24' : 'rgba(52, 211, 153, 0.35)';
    ctx.lineWidth = isWinner ? 3.5 : 2;
    ctx.stroke();
    ctx.restore();

    await drawAvatarCircle(ctx, cx, 520, 92, player, border, 7);

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 36px Inter, system-ui, sans-serif';
    drawTruncatedText(ctx, player.name, cx, 668, 350);

    ctx.fillStyle = prestige ? '#fde68a' : '#6ee7b7';
    ctx.font = '800 24px Inter, system-ui, sans-serif';
    ctx.fillText(prestige ? '👑 PRESTIGE' : '🎯 AMATEUR', cx, 722);
    ctx.restore();
  };

  const hasScore = Boolean(params.showScore && params.score1 !== undefined && params.score2 !== undefined);
  const p1Win = hasScore && (params.score1! > params.score2!);
  const p2Win = hasScore && (params.score2! > params.score1!);

  await drawFighter(params.player1, 275, p1Win);
  await drawFighter(params.player2, 805, p2Win);

  // Centre : VS ou Score
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (hasScore) {
    drawRoundedRect(ctx, SIZE / 2 - 110, 540, 220, 110, 24);
    ctx.fillStyle = '#041210';
    ctx.fill();
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 60px Inter, system-ui, sans-serif';
    ctx.fillText(`${params.score1} - ${params.score2}`, SIZE / 2, 597);
  } else {
    ctx.beginPath();
    ctx.arc(SIZE / 2, 595, 56, 0, Math.PI * 2);
    ctx.fillStyle = '#fbbf24';
    ctx.fill();

    ctx.fillStyle = '#041210';
    ctx.font = '900 44px Inter, system-ui, sans-serif';
    ctx.fillText('VS', SIZE / 2, 598);
  }

  // Métadonnées bas
  const details = [params.tableName, params.formatLabel].filter(Boolean).join('  •  ');
  if (details) {
    ctx.fillStyle = '#a7f3d0';
    ctx.font = '700 26px Inter, system-ui, sans-serif';
    ctx.fillText(details, SIZE / 2, 875);
  }

  ctx.fillStyle = 'rgba(204, 251, 241, 0.65)';
  ctx.font = '700 22px Inter, system-ui, sans-serif';
  ctx.fillText('🎱 MonClubBillard  •  Affiche Officielle', SIZE / 2, 975);
  ctx.restore();

  const filename = `affiche-${slugifyFilename(params.player1.name)}-vs-${slugifyFilename(params.player2.name)}.png`;
  return shareOrDownloadCanvas(
    canvas,
    filename,
    `${params.stageLabel} : ${params.player1.name} vs ${params.player2.name}`,
    `🎱 ${params.stageLabel} (${params.clubName}) : ${params.player1.name} vs ${params.player2.name}`
  );
}

function escapeCsvCell(val: string | number | undefined | null): string {
  const str = val === undefined || val === null ? '' : String(val);
  if (/[;"\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportTournamentCsv(params: {
  tournament: Tournament;
  matches: Record<string, Match>;
  players: Record<string, Player>;
  clubName: string;
}): void {
  const { tournament, matches, players, clubName } = params;
  const qualifStatus = getTournamentQualificationStatus(tournament, matches, players);

  const lines: string[] = [];
  lines.push([`Club`, clubName].map(escapeCsvCell).join(';'));
  lines.push([`Tournoi`, tournament.name].map(escapeCsvCell).join(';'));
  lines.push([`Format`, tournament.format].map(escapeCsvCell).join(';'));
  lines.push([`Date export`, new Date().toLocaleString('fr-FR')].map(escapeCsvCell).join(';'));
  lines.push('');

  // Section 1 : Classement
  lines.push('CLASSEMENT');
  lines.push(['Rang', 'Joueur', 'Niveau', 'Poule', 'Joues', 'Gagnes', 'Perdus', 'Manches Pour', 'Manches Contre', 'Diff', 'Points'].join(';'));
  qualifStatus.ranking.forEach((p, idx) => {
    const pObj = players[p.id];
    lines.push([
      idx + 1,
      p.name || pObj?.name || 'Inconnu',
      pObj?.level ? (isPlayerPrestige(pObj.level) ? 'Prestige' : 'Amateur') : '',
      p.poolName || '',
      p.played,
      p.won,
      p.lost,
      p.sf,
      p.sa,
      p.sf - p.sa,
      p.pts
    ].map(escapeCsvCell).join(';'));
  });

  lines.push('');
  lines.push('MATCHS');
  lines.push(['Phase', 'Poule', 'Joueur 1', 'Score 1', 'Score 2', 'Joueur 2', 'Vainqueur', 'Statut', 'Forfait', 'Date Fin'].join(';'));

  const tourMatches = (tournament.matches || [])
    .map(id => matches[id])
    .filter((m): m is Match => Boolean(m) && !isByeMatch(m));

  tourMatches.forEach(m => {
    const p1 = players[m.player1Id]?.name || '';
    const p2 = players[m.player2Id]?.name || '';
    const winner = m.winnerId ? (players[m.winnerId]?.name || '') : '';
    const forfeitName = m.forfeitPlayerId ? (players[m.forfeitPlayerId]?.name || 'WO') : '';
    const stageTxt = m.stage && m.stage !== 'qualif' ? getRoundLabel(m.stage) : 'Qualification';
    const statusTxt = isRealFinishedMatch(m, players)
      ? 'Terminé'
      : (m.status === 'playing' ? 'En cours' : 'En attente');
    const endDate = m.endTime ? new Date(m.endTime).toLocaleString('fr-FR') : '';

    lines.push([
      stageTxt,
      m.poolName || '',
      p1,
      m.score1,
      m.score2,
      p2,
      winner,
      statusTxt,
      forfeitName,
      endDate
    ].map(escapeCsvCell).join(';'));
  });

  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slugifyFilename(tournament.name)}-resultats.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
