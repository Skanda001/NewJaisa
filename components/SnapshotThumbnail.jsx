"use client";

import { useState } from "react";

export default function SnapshotThumbnail({ src, alt, className, fallbackClassName }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className={fallbackClassName} role="img" aria-label="Snapshot unavailable">
        Snapshot unavailable
      </div>
    );
  }

  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={src}
      alt={alt}
      className={className}
      width={160}
      height={120}
      onError={() => setFailed(true)}
    />
  );
}
