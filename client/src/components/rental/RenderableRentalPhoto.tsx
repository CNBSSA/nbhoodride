import { useEffect, useState } from "react";
import { ImageOff } from "lucide-react";
import { rentalPhotoDecodeProblem } from "@shared/rentalPhotoDecode";
import { probeRentalPhotoFormat, rentalPhotoLoadProblem } from "@/lib/rentalPhotoDisplay";

type Surface = "cover" | "slide" | "thumb";

type Props = {
  src: string;
  alt: string;
  className?: string;
  carId?: string;
  surface?: Surface;
  index?: number;
  total?: number;
};

function photoTestId(carId: string | undefined, surface: Surface | undefined, index?: number, total?: number) {
  if (!carId || !surface || index == null || total == null) return undefined;
  return `img-rent-car-photo-${surface}-${carId}-${index}-of-${total}`;
}

function fallbackTestId(carId: string | undefined, surface: Surface | undefined, index?: number, total?: number) {
  if (!carId || !surface) return "rent-photo-fallback";
  if (surface === "slide" && index != null && total != null) {
    return `rent-photo-fallback-slide-${carId}-${index}-of-${total}`;
  }
  return `rent-photo-fallback-${surface}-${carId}`;
}

/**
 * A listed-car marketing photo: tries to render, probes format when needed,
 * and names the problem (including HEIC) without collapsing the card layout.
 */
export function RenderableRentalPhoto({ src, alt, className, carId, surface, index, total }: Props) {
  const [problem, setProblem] = useState<string | null>(null);
  const [formatLabel, setFormatLabel] = useState<string | null>(null);
  const [httpBlocked, setHttpBlocked] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setProblem(null);
    setFormatLabel(null);
    setHttpBlocked(false);
    setImgFailed(false);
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

  useEffect(() => {
    if (httpBlocked || !imgFailed) return;
    setProblem(rentalPhotoDecodeProblem(formatLabel, true));
  }, [imgFailed, formatLabel, httpBlocked]);

  const fbId = fallbackTestId(carId, surface, index, total);

  if (httpBlocked && problem) {
    return (
      <div className={className} role="img" aria-label={problem} data-testid={fbId}>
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
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 px-3 text-center bg-muted/95 rounded-md" data-testid={fbId}>
          <ImageOff className="w-6 h-6 text-muted-foreground shrink-0" aria-hidden />
          <p className="text-xs text-muted-foreground">{problem}</p>
        </div>
      )}
      <img
        src={src}
        alt={alt}
        // The listing card's cover fits the whole photo on desktop (WO #11393);
        // on a phone, and on the gallery's slides and thumbnails, it fills as before.
        className={`w-full h-full object-cover ${surface === "cover" ? "md:object-contain" : ""} rounded-md ${problem ? "opacity-0" : ""}`}
        loading="lazy"
        onError={() => setImgFailed(true)}
        data-testid={photoTestId(carId, surface, index, total)}
      />
    </picture>
  );
}