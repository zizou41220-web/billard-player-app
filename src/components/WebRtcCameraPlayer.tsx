import React, { useEffect, useRef, useState } from 'react';
import {
  CameraSignalingHandle,
  createCameraSignalingChannel,
  getRtcIceConfig
} from '../utils/multiCamDirector';

interface WebRtcCameraPlayerProps {
  clubId: string;
  cameraId: string;
  muted?: boolean;
  fill?: boolean;
  rotation?: number;
  zoom?: number;
  videoFilter?: string;
  title?: string;
}

export const WebRtcCameraPlayer: React.FC<WebRtcCameraPlayerProps> = ({
  clubId,
  cameraId,
  muted = true,
  fill = true,
  rotation = 0,
  zoom = 1,
  videoFilter,
  title = 'Caméra Smartphone Live'
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewerIdRef = useRef<string>(`view_${Math.random().toString(36).slice(2, 9)}`);
  const [hasStream, setHasStream] = useState(false);

  useEffect(() => {
    if (!clubId || !cameraId) return;
    let cancelled = false;
    let pc: RTCPeerConnection | null = null;
    let currentSessionId = '';
    let pendingIce: RTCIceCandidateInit[] = [];
    let graceTimer: number | null = null;
    let signaling: CameraSignalingHandle | null = null;

    const clearGraceTimer = () => {
      if (graceTimer !== null) {
        window.clearTimeout(graceTimer);
        graceTimer = null;
      }
    };

    const cleanupPc = () => {
      clearGraceTimer();
      if (pc) {
        try {
          pc.ontrack = null;
          pc.onicecandidate = null;
          pc.onconnectionstatechange = null;
          pc.close();
        } catch {}
        pc = null;
      }
      pendingIce = [];
    };

    const viewerId = viewerIdRef.current;

    signaling = createCameraSignalingChannel(clubId, cameraId, {
      onSubscribed: () => {
        signaling?.requestOffer(viewerId);
      },
      onSenderOnline: () => {
        if (!pc || pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
          signaling?.requestOffer(viewerId);
        }
      },
      onOffer: async (sdp, sessionId, targetViewerId) => {
        if (cancelled) return;
        if (targetViewerId && targetViewerId !== viewerId) return;

        cleanupPc();
        currentSessionId = sessionId;

        const nextPc = new RTCPeerConnection(getRtcIceConfig());
        const sessionIceQueue: RTCIceCandidateInit[] = [];
        pendingIce = sessionIceQueue;
        pc = nextPc;

        nextPc.ontrack = (ev) => {
          if (cancelled || pc !== nextPc) return;
          clearGraceTimer();
          const remoteStream = ev.streams?.[0] || new MediaStream([ev.track]);
          if (videoRef.current) {
            videoRef.current.srcObject = remoteStream;
            videoRef.current.play().catch(() => {});
          }
          setHasStream(true);
        };

        nextPc.onicecandidate = (ev) => {
          if (ev.candidate && signaling && pc === nextPc) {
            signaling.sendIceCandidate(ev.candidate.toJSON(), 'receiver', sessionId, viewerId);
          }
        };

        nextPc.onconnectionstatechange = () => {
          if (cancelled || pc !== nextPc) return;
          const st = nextPc.connectionState;
          if (st === 'connected') {
            clearGraceTimer();
            return;
          }
          if (st === 'disconnected' || st === 'failed') {
            try { nextPc.restartIce?.(); } catch {}
            if (graceTimer === null) {
              graceTimer = window.setTimeout(() => {
                graceTimer = null;
                if (cancelled || pc !== nextPc) return;
                if (nextPc.connectionState !== 'connected') {
                  setHasStream(false);
                  signaling?.requestOffer(viewerId);
                }
              }, 5000);
            }
          } else if (st === 'closed') {
            clearGraceTimer();
            setHasStream(false);
          }
        };

        try {
          await nextPc.setRemoteDescription(new RTCSessionDescription(sdp));
          if (cancelled || pc !== nextPc) return;
          for (const cand of sessionIceQueue) {
            try {
              await nextPc.addIceCandidate(new RTCIceCandidate(cand));
            } catch {}
          }
          sessionIceQueue.length = 0;
          const answer = await nextPc.createAnswer();
          if (cancelled || pc !== nextPc) return;
          await nextPc.setLocalDescription(answer);
          if (cancelled || pc !== nextPc) return;
          if (nextPc.localDescription && signaling) {
            signaling.sendAnswer(nextPc.localDescription, sessionId, viewerId);
          }
        } catch {}
      },
      onIceCandidate: async (candidate, role, sessionId, targetViewerId) => {
        if (cancelled || role !== 'sender') return;
        if (targetViewerId && targetViewerId !== viewerId) return;
        if (sessionId !== currentSessionId) return;
        if (pc && pc.remoteDescription) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch {}
        } else {
          pendingIce.push(candidate);
        }
      }
    });

    const retryInterval = window.setInterval(() => {
      if (!cancelled && (!pc || pc.connectionState !== 'connected')) {
        signaling?.requestOffer(viewerId);
      }
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(retryInterval);
      cleanupPc();
      signaling?.destroy();
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setHasStream(false);
    };
  }, [clubId, cameraId]);

  const normalizedRot = ((rotation % 360) + 360) % 360;
  const isQuarterTurn = normalizedRot === 90 || normalizedRot === 270;

  return (
    <div style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: '#070A12', overflow: 'hidden', containerType: 'size' }}>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={muted}
        aria-label={title}
        style={{
          position: 'absolute',
          ...(isQuarterTurn
            ? {
                top: '50%',
                left: '50%',
                width: '100cqh',
                height: '100cqw',
                transform: `translate(-50%, -50%) rotate(${normalizedRot}deg) scale(${zoom})`
              }
            : {
                inset: 0,
                width: '100%',
                height: '100%',
                transform: `rotate(${normalizedRot}deg) scale(${zoom})`
              }),
          objectFit: fill ? 'cover' : 'contain',
          transformOrigin: 'center center',
          filter: videoFilter && videoFilter !== 'none' ? videoFilter : undefined,
          transition: 'transform 0.2s ease'
        }}
      />
      {!hasStream && (
        <div style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'rgba(255,255,255,0.45)',
          fontSize: '0.82rem',
          fontWeight: 600,
          letterSpacing: '0.5px',
          textTransform: 'uppercase',
          pointerEvents: 'none'
        }}>
          En attente du signal smartphone...
        </div>
      )}
    </div>
  );
};

export default WebRtcCameraPlayer;
