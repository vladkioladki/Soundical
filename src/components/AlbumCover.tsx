import { memo, useEffect, useState } from "react";
import { api, useResolvedImage } from "../api";
import type { CSSProperties } from "react";

interface AlbumCoverProps {
  coverPath: string | null | undefined;
  title: string;
  artist?: string;
  tintHex?: string;
  className?: string;
  style?: CSSProperties;
  alt?: string;
  compact?: boolean;
  eager?: boolean;
}

export const AlbumCover = memo(function AlbumCover({
  coverPath,
  title,
  artist,
  tintHex = "#3a1e28",
  className = "",
  style,
  alt,
  compact = false,
  eager = true,
}: AlbumCoverProps) {
  const src = useResolvedImage(coverPath, compact);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [coverPath, src]);

  // Only render <img> once `src` is a verified cached blob:/data:/http: URL
  // so WebKitGTK never flashes broken blue [?] icons during fast scrolling.
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt ?? title}
        className={`album-cover-img ${className}`}
        style={style}
        draggable={false}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        onError={() => {
          setFailed(true);
          void api
            .logFrontendEvent("WARN", "cover", `<img> decode error for ${coverPath ?? src}`)
            .catch(() => {});
        }}
      />
    );
  }

  const initials = (title || "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => (w[0] && w[0] !== "?" ? w[0] : ""))
    .join("")
    .toUpperCase();

  return (
    <div
      className={`album-cover-fallback ${compact ? "is-compact" : ""} ${className}`}
      style={{
        background: `linear-gradient(155deg, ${tintHex} 0%, #111114 100%)`,
        ...style,
      }}
      aria-label={alt ?? title}
    >
      {compact ? (
        <span className="album-cover-mono">{initials || "♪"}</span>
      ) : (
        <div className="album-cover-typo">
          <span className="album-cover-mono-bg">{initials || "♪"}</span>
          <strong className="album-cover-title">{title}</strong>
          {artist && <span className="album-cover-artist">{artist}</span>}
        </div>
      )}
    </div>
  );
});
