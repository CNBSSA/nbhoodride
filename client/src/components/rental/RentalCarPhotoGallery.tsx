import { useCallback, useEffect, useState } from "react";
import { Images } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from "@/components/ui/carousel";
import { RenderableRentalPhoto } from "@/components/rental/RenderableRentalPhoto";

type Props = {
  carId: string;
  make: string;
  model: string;
  year: number;
  photos: string[];
};

export function RentalCarPhotoGallery({ carId, make, model, year, photos }: Props) {
  const list = (photos ?? []).filter(Boolean);
  const title = `${year} ${make} ${model}`;
  const [open, setOpen] = useState(false);
  const [api, setApi] = useState<CarouselApi>();
  const [index, setIndex] = useState(0);

  const onSelect = useCallback(() => {
    if (!api) return;
    setIndex(api.selectedScrollSnap());
  }, [api]);

  useEffect(() => {
    if (!api) return;
    onSelect();
    api.on("select", onSelect);
    return () => { api.off("select", onSelect); };
  }, [api, onSelect]);

  useEffect(() => {
    if (!open) return;
    api?.scrollTo(index, true);
  }, [open, api, index]);

  if (list.length === 0) {
    return (
      <div className="w-full h-40 rounded-md bg-muted flex items-center justify-center" data-testid={`rent-car-no-photos-${carId}`}>
        <Images className="w-8 h-8 text-muted-foreground" aria-hidden />
        <span className="sr-only">No photos for {title}</span>
      </div>
    );
  }

  const openAt = (i: number) => {
    setIndex(i);
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        className="relative w-full text-left rounded-md overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => openAt(0)}
        aria-label={list.length > 1 ? `View ${list.length} photos of ${title}` : `View photo of ${title}`}
        data-testid={`button-rent-car-photos-${carId}`}
      >
        <RenderableRentalPhoto
          src={list[0]}
          alt={title}
          className="block w-full h-40 relative"
          index={1}
          total={list.length}
        />
        {list.length > 1 && (
          <span
            className="absolute bottom-2 right-2 text-xs font-medium bg-black/60 text-white px-2 py-0.5 rounded"
            aria-hidden
            data-testid={`text-rent-photo-count-${carId}`}
          >
            1 / {list.length}
          </span>
        )}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-w-lg w-[calc(100%-2rem)] p-0 gap-0 overflow-hidden"
          data-testid={`dialog-rent-car-photos-${carId}`}
          aria-describedby={undefined}
        >
          <DialogHeader className="p-4 pb-2 space-y-1">
            <DialogTitle className="text-base">{title}</DialogTitle>
            <p className="text-xs text-muted-foreground" id={`rent-gallery-counter-${carId}`} aria-live="polite">
              Photo {index + 1} of {list.length}
            </p>
          </DialogHeader>
          <div className="px-2">
            <Carousel setApi={setApi} opts={{ loop: list.length > 1, startIndex: index }} className="w-full">
              <CarouselContent>
                {list.map((src, i) => (
                  <CarouselItem key={`${src}-${i}`}>
                    <RenderableRentalPhoto
                      src={src}
                      alt={`${title}, photo ${i + 1} of ${list.length}`}
                      className="block w-full h-56 sm:h-64 relative bg-muted"
                      index={i + 1}
                      total={list.length}
                    />
                  </CarouselItem>
                ))}
              </CarouselContent>
              {list.length > 1 && (
                <>
                  <CarouselPrevious className="left-1" data-testid={`button-rent-gallery-prev-${carId}`} aria-label="Previous photo" />
                  <CarouselNext className="right-1" data-testid={`button-rent-gallery-next-${carId}`} aria-label="Next photo" />
                </>
              )}
            </Carousel>
          </div>
          {list.length > 1 && (
            <div className="flex gap-2 p-3 overflow-x-auto" role="tablist" aria-label={`Thumbnails for ${title}`}>
              {list.map((src, i) => (
                <button
                  key={`${src}-${i}`}
                  type="button"
                  role="tab"
                  aria-selected={i === index}
                  aria-label={`Photo ${i + 1} of ${list.length}`}
                  className={`shrink-0 w-14 h-10 rounded border overflow-hidden ${i === index ? "ring-2 ring-primary" : "opacity-80"}`}
                  onClick={() => api?.scrollTo(i)}
                  data-testid={`button-rent-gallery-thumb-${carId}-${i}`}
                >
                  <RenderableRentalPhoto src={src} alt="" className="block w-full h-full" index={i + 1} total={list.length} />
                </button>
              ))}
            </div>
          )}
          <div className="p-3 pt-0 flex justify-end">
            <Button variant="outline" size="sm" onClick={() => setOpen(false)} data-testid={`button-rent-gallery-close-${carId}`}>
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}