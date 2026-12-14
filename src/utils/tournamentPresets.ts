import { TournamentFormat, TournamentSettings } from '../types';

export interface TournamentPreset {
  id: string;
  name: string;
  description?: string;
  format: TournamentFormat;
  settings: Partial<TournamentSettings>;
  createdAt: number;
  isDefault?: boolean;
}

const getPresetsStorageKey = (clubId: string) => `mcb_tourney_presets_${clubId}`;

export function getDefaultTournamentPresets(): TournamentPreset[] {
  return [
    {
      id: 'preset_default_handicap',
      name: 'Soirée Handicap',
      description: '2 poules • 4 qualifiés • Handicap +1 Amateur • 30 min',
      format: 'cartesien',
      isDefault: true,
      createdAt: 0,
      settings: {
        qualifNbPoules: 2,
        qualifNbQualifiers: 4,
        qualifIsWinningSets: true,
        qualifNbSetsAmateur: 2,
        qualifNbSetsPrestige: 3,
        qualifNbSetsMixed: 3,
        qualifHandicapAmateurSets: 1,
        qualifMatchDurationMinutes: 30,
        finalIsWinningSets: true,
        finalNbSetsAmateur: 3,
        finalNbSetsPrestige: 4,
        finalNbSetsMixed: 4,
        finalHandicapAmateurSets: 1,
        finalMatchDurationMinutes: 45,
        seedByMerit: true,
        hasThirdPlaceMatch: true,
        grandFinalCustom: false,
        thirdPlaceCustom: false
      }
    },
    {
      id: 'preset_default_open_rapide',
      name: 'Open Rapide',
      description: 'Tableau Direct KO • 2 manches gagnantes • Sans handicap • 20 min',
      format: 'direct_ko',
      isDefault: true,
      createdAt: 0,
      settings: {
        qualifNbPoules: 1,
        qualifNbQualifiers: 4,
        qualifIsWinningSets: true,
        qualifNbSetsAmateur: 2,
        qualifNbSetsPrestige: 2,
        qualifNbSetsMixed: 2,
        qualifHandicapAmateurSets: 0,
        qualifMatchDurationMinutes: 20,
        finalIsWinningSets: true,
        finalNbSetsAmateur: 2,
        finalNbSetsPrestige: 2,
        finalNbSetsMixed: 2,
        finalHandicapAmateurSets: 0,
        finalMatchDurationMinutes: 20,
        seedByMerit: true,
        hasThirdPlaceMatch: true,
        grandFinalCustom: true,
        grandFinalIsWinningSets: true,
        grandFinalNbSetsAmateur: 3,
        grandFinalNbSetsPrestige: 3,
        grandFinalNbSetsMixed: 3,
        grandFinalHandicapAmateurSets: 0,
        thirdPlaceCustom: false
      }
    }
  ];
}

export function loadTournamentPresets(clubId: string): TournamentPreset[] {
  if (typeof window === 'undefined') return getDefaultTournamentPresets();
  try {
    const raw = localStorage.getItem(getPresetsStorageKey(clubId));
    if (!raw) return getDefaultTournamentPresets();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return getDefaultTournamentPresets();
    }
    return parsed as TournamentPreset[];
  } catch {
    return getDefaultTournamentPresets();
  }
}

export function saveTournamentPreset(
  clubId: string,
  preset: Omit<TournamentPreset, 'id' | 'createdAt'> & { id?: string }
): TournamentPreset[] {
  const existing = loadTournamentPresets(clubId);
  const newPreset: TournamentPreset = {
    ...preset,
    id: preset.id || `preset_${Date.now()}`,
    createdAt: Date.now(),
    isDefault: false
  };
  const next = [newPreset, ...existing.filter(p => p.id !== newPreset.id)];
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getPresetsStorageKey(clubId), JSON.stringify(next));
    } catch {}
  }
  return next;
}

export function deleteTournamentPreset(clubId: string, presetId: string): TournamentPreset[] {
  const existing = loadTournamentPresets(clubId);
  const next = existing.filter(p => p.id !== presetId);
  if (typeof window !== 'undefined') {
    try {
      if (next.length === 0) {
        localStorage.removeItem(getPresetsStorageKey(clubId));
      } else {
        localStorage.setItem(getPresetsStorageKey(clubId), JSON.stringify(next));
      }
    } catch {}
  }
  return next.length > 0 ? next : getDefaultTournamentPresets();
}
