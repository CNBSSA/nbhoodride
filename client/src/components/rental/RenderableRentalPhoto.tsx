import { useEffect, useState } from "react";
import { ImageOff } from "lucide-react";
import { probeRentalPhotoFormat, rentalPhotoLoadProblem } from "@/lib/rentalPhotoDisplay";

type Props = {
  src: string;
  alt: string;
  className?: string;
  /** Shown inside the fallback panel for screen readers and sighted users. */
  index?: number;
  total?: number;
};

/**
 * A listed-car marketing photo: tries to render, probes format when needed,
 * and names the problem (including HEIC) without collapsing the card layout.
 */
export function RenderableRentalPhoto({ src, alt, className, index, total }: Props) {
  const [problem, setProblem] = useState<string | null>(null);
  const [formatLabel, setFormatLabel] = useState<string | null>(null);
  const [httpBlocked, setHttpBlocked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setProblem(null);
    setFormatLabel(null);
    setHttpBlocked(false);
    probeRentalPhotoFormat(src).then(({ format, httpStatus }) => {
      if (cancelled) return;
      setFormatLabel(format);
      if (httpStatus && httpStatus >= 400) {
        setProblem(rentalPhotoLoadProblem(format, httpStatus));
        setHttpBlocked(true);
      }
    });
    return () => { cancelled = true; };
  }, [src]);

  if (httpBlocked && problem) {
    return (
      <div className={className} role="img" aria-label={problem} data-testid="rent-photo-fallback">
        <div className="w-full h-full min-h-[6rem] rounded-md bg-muted flex flex-col items-center justify-center gap-1 px-3 text-center">
          <ImageOff className="w-6 h-6 text-muted-foreground shrink-0" aria-hidden />
          <p className="text-xs text-muted-foreground">{problem}</p>
        </div>
      </div>
    );
  }

  return (
    <picture className={`relative ${className ?? ""}`}>
      {problem && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 px-3 text-center bg-muted/95 rounded-md" data-testid="rent-photo-fallback">
          <ImageOff className="w-6 h-6 text-muted-foreground shrink-0" aria-hidden />
          <p className="text-xs text-muted-foreground">{problem}</p>
        </div>
      )}
      <img
        src={src}
        alt={alt}
        className={`w-full h-full object-cover rounded-md ${problem ? "opacity-0" : ""}`}
        loading="lazy"
        onError={() => {
          setProblem((prev) => prev ?? rentalPhotoLoadProblem(formatLabel));
        }}
        data-testid={index != null && total != null ? `img-rent-car-photo-${index}-of-${total}` : undefined}
      />
    </picture>
  );
}