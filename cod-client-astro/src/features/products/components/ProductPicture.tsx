import { useState } from "react";
import { ImageOff } from "lucide-react";

/**
 * A product's picture that stays tidy when the file cannot be loaded (moved,
 * deleted, offline): a quiet icon in its place, never the browser's broken
 * image with its alt text spilling over the tile.
 */
export function ProductPicture({ src, alt = "", className = "size-full object-cover" }: { src: string; alt?: string; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === src) {
    return (
      <span role={alt ? "img" : undefined} aria-label={alt || undefined} className="flex size-full items-center justify-center bg-muted text-muted-foreground">
        <ImageOff size={18} aria-hidden="true" />
      </span>
    );
  }
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(src)} className={className} />;
}
