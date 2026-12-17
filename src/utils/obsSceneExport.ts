/**
 * Générateur 100 % navigateur d'une Collection de Scènes OBS Studio (.json)
 * prête à importer directement au club (OBS → Collection de scènes → Importer)
 * sans installation locale ni clé USB.
 */

export interface ObsScenePackOptions {
  clubName: string;
  clubId: string;
  transparentUrl: string;
  directorUrl: string;
}

const TRANSPARENT_OBS_CSS =
  'html, body, #root { background-color: rgba(0, 0, 0, 0) !important; background-image: none !important; margin: 0 auto; overflow: hidden; }';

const DIRECTOR_OBS_CSS = 'body { margin: 0 auto; overflow: hidden; }';

function makeDeterministicUuid(seed: string): string {
  // Simple deterministic UUID v4-formatted string so re-importing stays clean & predictable
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const part = (n: number, len: number) =>
    (Math.abs(n) >>> 0).toString(16).padStart(8, '0').slice(0, len);
  const a = part(h1, 8);
  const b = part(h2, 4);
  const c = `4${part(h1 ^ h2, 3)}`;
  const d = `a${part(Math.imul(h1, 31) ^ h2, 3)}`;
  const e = `${part(Math.imul(h2, 17), 6)}${part(Math.imul(h1, 13), 6)}`;
  return `${a}-${b}-${c}-${d}-${e}`;
}

export function buildObsSceneCollectionJson(opts: ObsScenePackOptions): string {
  const safeClubName = (opts.clubName || opts.clubId || 'MonClubBillard').trim();
  const safeClubId = (opts.clubId || 'club').trim();

  const transparentSceneName = '🎱 MonClubBillard — Score Transparent';
  const directorSceneName = '📺 MonClubBillard — Régie Complète';

  const transparentSourceName = 'MonClubBillard — Score Transparent (Overlay)';
  const directorSourceName = 'MonClubBillard — Régie Complète (Source)';

  const transparentSourceUuid = makeDeterministicUuid(`${safeClubId}:src:transparent`);
  const directorSourceUuid = makeDeterministicUuid(`${safeClubId}:src:director`);
  const transparentSceneUuid = makeDeterministicUuid(`${safeClubId}:scene:transparent`);
  const directorSceneUuid = makeDeterministicUuid(`${safeClubId}:scene:director`);

  const collection = {
    current_scene: transparentSceneName,
    current_program_scene: transparentSceneName,
    current_transition: 'Fondu',
    name: `MonClubBillard - ${safeClubName}`,
    scene_order: [
      { name: transparentSceneName },
      { name: directorSceneName }
    ],
    sources: [
      {
        balance: 0.5,
        deinterlace_field_order: 0,
        deinterlace_mode: 0,
        enabled: true,
        flags: 0,
        hotkeys: {},
        id: 'browser_source',
        mixers: 255,
        monitoring_type: 0,
        muted: false,
        name: transparentSourceName,
        prev_ver: 503316480,
        private_settings: {},
        push_to_mute: false,
        push_to_mute_delay: 0,
        push_to_talk: false,
        push_to_talk_delay: 0,
        settings: {
          css: TRANSPARENT_OBS_CSS,
          fps: 30,
          fps_custom: true,
          height: 1080,
          reroute_audio: true,
          restart_when_active: false,
          shutdown: false,
          url: opts.transparentUrl,
          webpage_control_level: 1,
          width: 1920
        },
        sync: 0,
        uuid: transparentSourceUuid,
        versioned_id: 'browser_source',
        volume: 1.0
      },
      {
        balance: 0.5,
        deinterlace_field_order: 0,
        deinterlace_mode: 0,
        enabled: true,
        flags: 0,
        hotkeys: {},
        id: 'browser_source',
        mixers: 255,
        monitoring_type: 0,
        muted: false,
        name: directorSourceName,
        prev_ver: 503316480,
        private_settings: {},
        push_to_mute: false,
        push_to_mute_delay: 0,
        push_to_talk: false,
        push_to_talk_delay: 0,
        settings: {
          css: DIRECTOR_OBS_CSS,
          fps: 30,
          fps_custom: true,
          height: 1080,
          reroute_audio: true,
          restart_when_active: false,
          shutdown: false,
          url: opts.directorUrl,
          webpage_control_level: 1,
          width: 1920
        },
        sync: 0,
        uuid: directorSourceUuid,
        versioned_id: 'browser_source',
        volume: 1.0
      },
      {
        balance: 0.5,
        deinterlace_field_order: 0,
        deinterlace_mode: 0,
        enabled: true,
        flags: 0,
        hotkeys: {},
        id: 'scene',
        mixers: 0,
        monitoring_type: 0,
        muted: false,
        name: transparentSceneName,
        prev_ver: 503316480,
        private_settings: {},
        push_to_mute: false,
        push_to_mute_delay: 0,
        push_to_talk: false,
        push_to_talk_delay: 0,
        settings: {
          custom_size: false,
          id_counter: 2,
          items: [
            {
              align: 5,
              blend_method: 'default',
              blend_type: 'normal',
              bounds: { x: 1920.0, y: 1080.0 },
              bounds_align: 0,
              bounds_crop: false,
              bounds_type: 2,
              crop_bottom: 0,
              crop_left: 0,
              crop_right: 0,
              crop_top: 0,
              group_item_backup: false,
              hide_transition: { duration: 0 },
              id: 1,
              locked: false,
              name: transparentSourceName,
              pos: { x: 0.0, y: 0.0 },
              private_settings: {},
              rot: 0.0,
              scale: { x: 1.0, y: 1.0 },
              scale_filter: 'disable',
              show_transition: { duration: 0 },
              source_uuid: transparentSourceUuid,
              visible: true
            }
          ]
        },
        sync: 0,
        uuid: transparentSceneUuid,
        versioned_id: 'scene',
        volume: 1.0
      },
      {
        balance: 0.5,
        deinterlace_field_order: 0,
        deinterlace_mode: 0,
        enabled: true,
        flags: 0,
        hotkeys: {},
        id: 'scene',
        mixers: 0,
        monitoring_type: 0,
        muted: false,
        name: directorSceneName,
        prev_ver: 503316480,
        private_settings: {},
        push_to_mute: false,
        push_to_mute_delay: 0,
        push_to_talk: false,
        push_to_talk_delay: 0,
        settings: {
          custom_size: false,
          id_counter: 2,
          items: [
            {
              align: 5,
              blend_method: 'default',
              blend_type: 'normal',
              bounds: { x: 1920.0, y: 1080.0 },
              bounds_align: 0,
              bounds_crop: false,
              bounds_type: 2,
              crop_bottom: 0,
              crop_left: 0,
              crop_right: 0,
              crop_top: 0,
              group_item_backup: false,
              hide_transition: { duration: 0 },
              id: 1,
              locked: false,
              name: directorSourceName,
              pos: { x: 0.0, y: 0.0 },
              private_settings: {},
              rot: 0.0,
              scale: { x: 1.0, y: 1.0 },
              scale_filter: 'disable',
              show_transition: { duration: 0 },
              source_uuid: directorSourceUuid,
              visible: true
            }
          ]
        },
        sync: 0,
        uuid: directorSceneUuid,
        versioned_id: 'scene',
        volume: 1.0
      }
    ],
    groups: [],
    transitions: [],
    modules: {
      'scripts-tool': [],
      'output-timer': {}
    }
  };

  return JSON.stringify(collection, null, 2);
}

export function downloadObsSceneCollection(opts: ObsScenePackOptions): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const json = buildObsSceneCollectionJson(opts);
  const safeId = (opts.clubId || 'club').replace(/[^a-zA-Z0-9_-]/g, '_');
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `MonClubBillard-OBS-${safeId}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }, 5000);
}
