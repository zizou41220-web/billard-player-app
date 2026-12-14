/**
 * Utility functions for video streaming, embed URLs and parsing
 * Supports YouTube, Facebook, Twitch, VDO.Ninja, and IP cameras.
 */

export const extractExternalVideoFromStreamUrl = (streamUrl?: string): string => {
  if (!streamUrl) return '';
  try {
    const qIdx = streamUrl.indexOf('?');
    if (qIdx !== -1 && streamUrl.includes('overlay=')) {
      const params = new URLSearchParams(streamUrl.slice(qIdx));
      return params.get('video') || '';
    }
  } catch {}
  if (!streamUrl.includes('overlay=')) {
    return streamUrl;
  }
  return '';
};

export const extractVdoRoomFromStreamUrl = (streamUrl?: string): string => {
  if (!streamUrl) return '';
  try {
    const qIdx = streamUrl.indexOf('?');
    if (qIdx !== -1 && streamUrl.includes('vdo=')) {
      const params = new URLSearchParams(streamUrl.slice(qIdx));
      return params.get('vdo') || '';
    }
  } catch {}
  return '';
};

export const extractWebRtcCamFromStreamUrl = (streamUrl?: string): string => {
  if (!streamUrl) return '';
  try {
    const qIdx = streamUrl.indexOf('?');
    if (qIdx !== -1 && streamUrl.includes('cam=')) {
      const params = new URLSearchParams(streamUrl.slice(qIdx));
      return params.get('cam') || '';
    }
  } catch {}
  return '';
};

/**
 * Transforms any YouTube, Facebook, Twitch or direct URL into an embeddable iframe URL.
 * Supports:
 * - youtube.com/watch?v=VIDEO_ID (with any query params in any order)
 * - youtu.be/VIDEO_ID
 * - youtube.com/live/VIDEO_ID
 * - youtube.com/embed/VIDEO_ID
 * - youtube.com/shorts/VIDEO_ID
 * - youtube.com/channel/CHANNEL_ID/live
 * - youtube.com/@handle/live
 * - Raw <iframe> code pasted by user
 * - facebook.com / fb.watch
 * - twitch.tv
 */
export const formatEmbedVideoUrl = (rawUrl: string): string => {
  if (!rawUrl) return '';
  let url = rawUrl.trim();

  // If user pasted an entire iframe snippet: <iframe ... src="..." ...>
  if (url.includes('<iframe') && url.includes('src=')) {
    const srcMatch = url.match(/src=["']([^"']+)["']/i);
    if (srcMatch && srcMatch[1]) {
      url = srcMatch[1];
    }
  }

  // Remove HTML entity escapes
  url = url.replace(/&amp;/g, '&');

  // YouTube Parsing
  if (url.includes('youtube.com') || url.includes('youtu.be')) {
    // 1. Check for ?v= or &v= anywhere in URL (handles any query string ordering)
    const vMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    if (vMatch && vMatch[1]) {
      return `https://www.youtube-nocookie.com/embed/${vMatch[1]}?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1`;
    }

    // 2. Check for youtu.be/ID, youtube.com/live/ID, youtube.com/embed/ID, youtube.com/shorts/ID, studio.youtube.com/video/ID
    const pathMatch = url.match(/(?:youtu\.be\/|youtube\.com\/(?:live|embed|shorts|video|v)\/)([a-zA-Z0-9_-]{11})/);
    if (pathMatch && pathMatch[1]) {
      return `https://www.youtube-nocookie.com/embed/${pathMatch[1]}?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1`;
    }

    // 3. YouTube Channel Live (e.g. youtube.com/channel/UC.../live)
    const channelMatch = url.match(/youtube\.com\/channel\/([a-zA-Z0-9_-]+)/);
    if (channelMatch && channelMatch[1]) {
      return `https://www.youtube-nocookie.com/embed/live_stream?channel=${channelMatch[1]}&autoplay=1&mute=1&playsinline=1&rel=0`;
    }

    // 3b. YouTube Handle Live (e.g. youtube.com/@MonClubBillard/live)
    const handleMatch = url.match(/youtube\.com\/(@[a-zA-Z0-9._-]+)(?:\/live)?(?:[?#]|\/?$)/);
    if (handleMatch && handleMatch[1]) {
      return `https://www.youtube-nocookie.com/embed/live_stream?channel=${encodeURIComponent(handleMatch[1])}&autoplay=1&mute=1&playsinline=1&rel=0`;
    }

    // 4. If already an embed URL
    if (url.includes('/embed/')) {
      const glue = url.includes('?') ? '&' : '?';
      return `${url}${glue}autoplay=1&mute=1&playsinline=1&rel=0`;
    }
  }

  // Facebook Parsing
  if (url.includes('facebook.com') || url.includes('fb.watch')) {
    return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&autoplay=1&mute=1&show_text=0`;
  }

  // Twitch Parsing
  if (url.includes('twitch.tv')) {
    const twitchMatch = url.match(/twitch\.tv\/([a-zA-Z0-9_]+)/);
    if (twitchMatch && twitchMatch[1]) {
      const parentDomain = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
      return `https://player.twitch.tv/?channel=${twitchMatch[1]}&parent=${parentDomain}&autoplay=true&muted=true`;
    }
  }

  return url;
};

/**
 * Normalizes a pasted live URL into a clean, shareable public viewer URL.
 * Notably converts YouTube Studio links (studio.youtube.com/video/ID/livestreaming)
 * into public watch URLs (https://www.youtube.com/watch?v=ID).
 */
export const normalizePublicLiveUrl = (rawUrl: string): string => {
  if (!rawUrl) return '';
  let url = rawUrl.trim();
  if (url.includes('<iframe') && url.includes('src=')) {
    const srcMatch = url.match(/src=["']([^"']+)["']/i);
    if (srcMatch && srcMatch[1]) url = srcMatch[1];
  }
  url = url.replace(/&amp;/g, '&');

  if (url.includes('youtube.com') || url.includes('youtu.be')) {
    const vMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    if (vMatch && vMatch[1]) {
      return `https://www.youtube.com/watch?v=${vMatch[1]}`;
    }
    const pathMatch = url.match(/(?:youtu\.be\/|youtube\.com\/(?:live|embed|shorts|video|v)\/)([a-zA-Z0-9_-]{11})/);
    if (pathMatch && pathMatch[1]) {
      return `https://www.youtube.com/watch?v=${pathMatch[1]}`;
    }
    const channelMatch = url.match(/youtube\.com\/channel\/([a-zA-Z0-9_-]+)/);
    if (channelMatch && channelMatch[1]) {
      return `https://www.youtube.com/channel/${channelMatch[1]}/live`;
    }
    const handleMatch = url.match(/youtube\.com\/(@[a-zA-Z0-9._-]+)(?:\/live)?(?:[?#]|\/?$)/);
    if (handleMatch && handleMatch[1]) {
      return `https://www.youtube.com/${handleMatch[1]}/live`;
    }
  }
  return url;
};

/**
 * Splits a pasted RTMP(S) URL + stream key (e.g. "rtmp://a.rtmp.youtube.com/live2/xxxx-xxxx")
 * or keeps a raw stream key intact. Protects against pasting a bare server URL (e.g. ".../live2" or ".../rtmp").
 */
export const parseRtmpStreamInput = (
  rawInput: string,
  defaultRtmpUrl: string
): { rtmpUrl: string; streamKey: string; isServerUrlOnly?: boolean } => {
  const trimmed = (rawInput || '').trim();
  if (/^rtmps?:\/\//i.test(trimmed)) {
    const clean = trimmed.replace(/\/+$/, '');
    // Bare server URL without an actual stream key (e.g. rtmp://a.rtmp.youtube.com/live2 or rtmps://.../rtmp)
    if (/\/(live2|live|rtmp|app)$/i.test(clean)) {
      return { rtmpUrl: `${clean}/`, streamKey: '', isServerUrlOnly: true };
    }
    const lastSlash = clean.lastIndexOf('/');
    if (lastSlash > 8) {
      return {
        rtmpUrl: clean.slice(0, lastSlash + 1),
        streamKey: clean.slice(lastSlash + 1)
      };
    }
    return { rtmpUrl: `${clean}/`, streamKey: '', isServerUrlOnly: true };
  }
  return { rtmpUrl: defaultRtmpUrl, streamKey: trimmed };
};

