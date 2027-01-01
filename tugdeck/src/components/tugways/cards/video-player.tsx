/**
 * video-player.tsx — a video file, played in place: the preview's well and
 * the viewer card both draw this one component.
 *
 * The player is a `<video>` pointed at `/api/fs/blob` (which answers the
 * byte ranges seeking asks for), with the standard media controls: play and
 * pause, the scrubber and time, volume and mute, fullscreen. It never plays
 * on its own. It opens paused on its first frame, under a play glyph centred
 * on the picture (the HUD); a press on the HUD plays it, the HUD fades while
 * it plays and comes back on pause and at the end.
 *
 * Its keys are registered bindings on its own responder, as the PDF surface's
 * are: Space plays and pauses, ← and → seek. They are live only while the
 * player is on the first-responder walk, which its host puts it on when the
 * reader clicks into it; until then the host's keys (the preview's pager)
 * are the host's.
 *
 * A load that fails is tried once more, caused by the failure itself; a
 * second failure is final, and the player hides the picture and names why,
 * as the preview's image well does: the file is gone, or it could not be
 * played (`lib/media-failure`).
 *
 * Laws:
 *  - [L03] the responder and its keybindings register in layout effects,
 *    before the key events that depend on them (`useResponder`,
 *    `useKeybindings`).
 *  - [L06] whether it is playing, paused or ended, and whether its media
 *    loaded, are written to DOM attributes (`data-playback`, `data-status`)
 *    the stylesheet reads; none of it is React state.
 *  - [L19] file pair, module docstring, exported props interface,
 *    `data-slot="video-player"` on the root.
 *  - [L20] composes `TugPressable`; owns the `--tugx-video-player-*` slot
 *    family.
 *
 * @module components/tugways/cards/video-player
 */

import "./video-player.css";

import * as React from "react";
import { Play } from "lucide-react";

import { TugPressable } from "@/components/tugways/tug-pressable";
import { useResponder } from "@/components/tugways/use-responder";
import { useKeybindings } from "@/components/tugways/use-keybindings";
import type { ActionEvent } from "@/components/tugways/responder-chain";
import { TUG_ACTIONS } from "@/lib/action-vocabulary";
import { useDevicePixelRatio } from "@/lib/device-pixel-ratio";
import { blobUrl } from "@/lib/file-kinds";
import { mediaFailureText, probeMediaFailure, type MediaFailure } from "@/lib/media-failure";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { drawThumbnail, FileViewFoldedFace, FOLDED_FILE_LOADING } from "./file-view-folded-face";

/** How far ← and → move the play head, in seconds. */
export const VIDEO_SEEK_STEP_SECS = 5;

/**
 * The URL the player loads `path` from. The `#t` fragment asks for the first
 * frame, so a paused player shows a picture rather than black; the fragment
 * never reaches the server.
 */
export function videoUrl(path: string, version?: string): string {
  return `${blobUrl(path, version)}#t=0.001`;
}

/** Where a seek of `delta` seconds from `current` lands, inside `[0, duration]`. */
export function seekTarget(current: number, delta: number, duration: number): number {
  const end = Number.isFinite(duration) && duration > 0 ? duration : Math.max(current + delta, 0);
  return Math.min(Math.max(current + delta, 0), end);
}

/** A clip's length as a player writes it, `1:23` or `1:02:03`; `null` when it has none to give. */
export function clipLength(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  // A clip under a second still has a length.
  const whole = Math.max(1, Math.round(seconds));
  const two = (n: number): string => String(n).padStart(2, "0");
  const minutes = Math.floor(whole / 60);
  return minutes < 60
    ? `${minutes}:${two(whole % 60)}`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(whole % 60)}`;
}

/** What the HUD and the stylesheet read: the player's playback state. */
export type VideoPlayback = "paused" | "playing" | "ended";

export interface VideoPlayerProps {
  /** Absolute path of the video. */
  path: string;
  /** Carried on the URL, so this look at the file is its own (`blobUrl`). */
  version?: string;
  /** What the player is called to assistive tech: the file's name. */
  label: string;
  /** Hears the video's proportions once its metadata loads. */
  onAspect?: (width: number, height: number) => void;
  /**
   * Whether the hosting card is folded, given by a card whose whole body is
   * the player. A fold pauses the video, which would otherwise go on playing
   * unseen, and the unfold leaves it paused. Given at all, the player draws
   * the card's folded face: the frame it stands at and the clip's length.
   */
  folded?: boolean;
}

/** A video, paused on its first frame under a play HUD, with standard controls. */
export function VideoPlayer({ path, version, label, onAspect, folded }: VideoPlayerProps): React.ReactElement {
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  // Whether the one retry is spent. The host keys the player by its file, so
  // a new file is a new player and starts over.
  const retriedRef = React.useRef(false);
  // Why the load failed for good, once the blob route has said.
  const [failure, setFailure] = React.useState<MediaFailure | null>(null);
  // The folded face's: the clip's length, and whether a frame has been drawn.
  const [length, setLength] = React.useState<string | null>(null);
  const [framed, setFramed] = React.useState(false);
  const thumbnailRef = React.useRef<HTMLCanvasElement | null>(null);
  // The thumbnail is drawn at device resolution, so a zoom step redraws it.
  const dpr = useDevicePixelRatio();

  const drawFrame = React.useCallback((): void => {
    const video = videoRef.current;
    const thumbnail = thumbnailRef.current;
    if (video === null || thumbnail === null || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    drawThumbnail(thumbnail, video, video.videoWidth, video.videoHeight);
    setFramed(true);
  }, []);

  React.useLayoutEffect(() => {
    if (folded !== true) return;
    videoRef.current?.pause();
    drawFrame();
  }, [folded, drawFrame, dpr]);

  const handleError = React.useCallback((): void => {
    const video = videoRef.current;
    if (video === null) return;
    if (!retriedRef.current) {
      retriedRef.current = true;
      video.src = videoUrl(path, `${version ?? ""}-retry-${Date.now()}`);
      video.load();
      return;
    }
    rootRef.current?.setAttribute("data-status", "error");
    void probeMediaFailure(blobUrl(path, version)).then(setFailure);
  }, [path, version]);

  const showPlayback = React.useCallback((playback: VideoPlayback): void => {
    rootRef.current?.setAttribute("data-playback", playback);
  }, []);

  const play = React.useCallback((): void => {
    const video = videoRef.current;
    if (video === null) return;
    if (video.ended) video.currentTime = 0;
    // A play the page refuses (no media yet, a decode error) leaves it paused,
    // and the `pause`/`error` events say so; the promise has nothing to add.
    void video.play().catch(() => {});
  }, []);

  const togglePlayback = React.useCallback((): void => {
    const video = videoRef.current;
    if (video === null) return;
    if (video.paused) play();
    else video.pause();
  }, [play]);

  const seek = React.useCallback((event: ActionEvent): void => {
    const video = videoRef.current;
    const value = event.value as { seconds?: unknown } | undefined;
    const seconds = typeof value?.seconds === "number" ? value.seconds : 0;
    if (video === null || seconds === 0) return;
    video.currentTime = seekTarget(video.currentTime, seconds, video.duration);
  }, []);

  const responderId = React.useId();
  const { ResponderScope, responderRef } = useResponder({
    id: responderId,
    actions: {
      [TUG_ACTIONS.TOGGLE_PLAYBACK]: togglePlayback,
      [TUG_ACTIONS.SEEK_MEDIA]: seek,
    },
  });
  useKeybindings([
    { key: "Space", action: TUG_ACTIONS.TOGGLE_PLAYBACK, preventDefaultOnMatch: true },
    { key: "ArrowLeft", action: TUG_ACTIONS.SEEK_MEDIA, value: { seconds: -VIDEO_SEEK_STEP_SECS } },
    { key: "ArrowRight", action: TUG_ACTIONS.SEEK_MEDIA, value: { seconds: VIDEO_SEEK_STEP_SECS } },
  ]);

  return (
    <ResponderScope>
      <div
        ref={(node) => {
          rootRef.current = node;
          responderRef(node);
        }}
        data-slot="video-player"
        className="video-player"
        data-playback="paused"
        data-status="loading"
      >
        <video
          ref={videoRef}
          className="video-player__video"
          data-slot="video-player__video"
          src={videoUrl(path, version)}
          controls
          playsInline
          preload="metadata"
          aria-label={label}
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            rootRef.current?.setAttribute("data-status", "ready");
            if (video.videoWidth > 0 && video.videoHeight > 0) onAspect?.(video.videoWidth, video.videoHeight);
            setLength(clipLength(video.duration));
          }}
          onLoadedData={drawFrame}
          onSeeked={drawFrame}
          onError={handleError}
          onPlay={() => showPlayback("playing")}
          onPause={(event) => {
            showPlayback(event.currentTarget.ended ? "ended" : "paused");
            drawFrame();
          }}
          onEnded={() => showPlayback("ended")}
        />
        <TugPressable
          tabIndex={-1}
          className="video-player__hud"
          data-slot="video-player__hud"
          aria-label={`Play ${label}`}
          onClick={play}
        >
          <Play className="video-player__hud-glyph" aria-hidden="true" />
        </TugPressable>
        {failure !== null ? (
          <TugStateLine
            kind="error"
            layout="fill"
            className="video-player__failure"
            data-slot="video-player__failure"
          >
            {mediaFailureText(failure, "video")}
          </TugStateLine>
        ) : null}
      </div>
      {folded !== undefined ? (
        <FileViewFoldedFace
          words={failure !== null ? mediaFailureText(failure, "video") : framed ? null : FOLDED_FILE_LOADING}
          caption={length}
          picture={
            <canvas ref={thumbnailRef} className="file-view-folded-canvas" data-slot="file-view-folded-picture" />
          }
        />
      ) : null}
    </ResponderScope>
  );
}
