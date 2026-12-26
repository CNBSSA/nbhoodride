// client/src/components/rental/MyCars.tsx
import { useState as useState4 } from "react";

// client/src/components/rental/__test_shims__/react-query.ts
var pendingKey = "__wo11156OwnerCarSavePending";
function savePending() {
  return Boolean(globalThis[pendingKey]);
}
function useMutation() {
  return { isPending: savePending(), mutate: () => {
  } };
}
function useQuery() {
  return { data: void 0, isLoading: false };
}
function useQueryClient() {
  return { invalidateQueries: () => {
  } };
}

// client/src/components/rental/MyCars.tsx
import { Loader2 } from "lucide-react";

// client/src/components/ui/button.tsx
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";

// client/src/lib/utils.ts
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// client/src/components/ui/button.tsx
import { jsx } from "react/jsx-runtime";
var buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border border-input bg-background hover:bg-accent hover:text-accent-foreground",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline"
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-md px-3",
        lg: "h-11 rounded-md px-8",
        icon: "h-10 w-10"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
);
var Button = React.forwardRef(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return /* @__PURE__ */ jsx(
      Comp,
      {
        className: cn(buttonVariants({ variant, size, className })),
        ref,
        ...props
      }
    );
  }
);
Button.displayName = "Button";

// client/src/components/ui/badge.tsx
import { cva as cva2 } from "class-variance-authority";
import { jsx as jsx2 } from "react/jsx-runtime";
var badgeVariants = cva2(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
        secondary: "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive: "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/80",
        outline: "text-foreground"
      }
    },
    defaultVariants: {
      variant: "default"
    }
  }
);
function Badge({ className, variant, ...props }) {
  return /* @__PURE__ */ jsx2("div", { className: cn(badgeVariants({ variant }), className), ...props });
}

// client/src/components/ui/card.tsx
import * as React2 from "react";
import { jsx as jsx3 } from "react/jsx-runtime";
var Card = React2.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ jsx3(
  "div",
  {
    ref,
    className: cn(
      "rounded-lg border bg-card text-card-foreground shadow-sm",
      className
    ),
    ...props
  }
));
Card.displayName = "Card";
var CardHeader = React2.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ jsx3(
  "div",
  {
    ref,
    className: cn("flex flex-col space-y-1.5 p-6", className),
    ...props
  }
));
CardHeader.displayName = "CardHeader";
var CardTitle = React2.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ jsx3(
  "div",
  {
    ref,
    className: cn(
      "text-2xl font-semibold leading-none tracking-tight",
      className
    ),
    ...props
  }
));
CardTitle.displayName = "CardTitle";
var CardDescription = React2.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ jsx3(
  "div",
  {
    ref,
    className: cn("text-sm text-muted-foreground", className),
    ...props
  }
));
CardDescription.displayName = "CardDescription";
var CardContent = React2.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ jsx3("div", { ref, className: cn("p-6 pt-0", className), ...props }));
CardContent.displayName = "CardContent";
var CardFooter = React2.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ jsx3(
  "div",
  {
    ref,
    className: cn("flex items-center p-6 pt-0", className),
    ...props
  }
));
CardFooter.displayName = "CardFooter";

// client/src/components/ui/input.tsx
import * as React3 from "react";
import { jsx as jsx4 } from "react/jsx-runtime";
var Input = React3.forwardRef(
  ({ className, type, ...props }, ref) => {
    return /* @__PURE__ */ jsx4(
      "input",
      {
        type,
        className: cn(
          "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          className
        ),
        ref,
        ...props
      }
    );
  }
);
Input.displayName = "Input";

// client/src/components/rental/__test_shims__/address-autocomplete.tsx
function AddressAutocomplete() {
  return null;
}

// client/src/components/rental/__test_shims__/object-uploader.tsx
function ObjectUploader({ children }) {
  return children;
}

// client/src/components/rental/__test_shims__/rental-panel.tsx
function PhotoPicker({ children }) {
  return children;
}
var pathOf = (u) => new URL(u, "https://test.local").pathname;
async function uploadTarget() {
  return { method: "PUT", url: "https://test.local/upload" };
}
function Handover() {
  return null;
}

// client/src/components/rental/RentalCarPhotoGallery.tsx
import { useCallback as useCallback2, useEffect as useEffect3, useState as useState3 } from "react";
import { Images } from "lucide-react";

// client/src/components/ui/dialog.tsx
import * as React4 from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { jsx as jsx5, jsxs } from "react/jsx-runtime";
var Dialog = DialogPrimitive.Root;
var DialogPortal = DialogPrimitive.Portal;
var DialogOverlay = React4.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ jsx5(
  DialogPrimitive.Overlay,
  {
    ref,
    className: cn(
      "fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    ),
    ...props
  }
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;
var DialogContent = React4.forwardRef(({ className, children, ...props }, ref) => /* @__PURE__ */ jsxs(DialogPortal, { children: [
  /* @__PURE__ */ jsx5(DialogOverlay, {}),
  /* @__PURE__ */ jsxs(
    DialogPrimitive.Content,
    {
      ref,
      className: cn(
        "fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border bg-background p-6 shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg",
        className
      ),
      ...props,
      children: [
        children,
        /* @__PURE__ */ jsxs(DialogPrimitive.Close, { className: "absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground", children: [
          /* @__PURE__ */ jsx5(X, { className: "h-4 w-4" }),
          /* @__PURE__ */ jsx5("span", { className: "sr-only", children: "Close" })
        ] })
      ]
    }
  )
] }));
DialogContent.displayName = DialogPrimitive.Content.displayName;
var DialogHeader = ({
  className,
  ...props
}) => /* @__PURE__ */ jsx5(
  "div",
  {
    className: cn(
      "flex flex-col space-y-1.5 text-center sm:text-left",
      className
    ),
    ...props
  }
);
DialogHeader.displayName = "DialogHeader";
var DialogFooter = ({
  className,
  ...props
}) => /* @__PURE__ */ jsx5(
  "div",
  {
    className: cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className
    ),
    ...props
  }
);
DialogFooter.displayName = "DialogFooter";
var DialogTitle = React4.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ jsx5(
  DialogPrimitive.Title,
  {
    ref,
    className: cn(
      "text-lg font-semibold leading-none tracking-tight",
      className
    ),
    ...props
  }
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;
var DialogDescription = React4.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ jsx5(
  DialogPrimitive.Description,
  {
    ref,
    className: cn("text-sm text-muted-foreground", className),
    ...props
  }
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

// client/src/components/ui/carousel.tsx
import * as React5 from "react";
import useEmblaCarousel from "embla-carousel-react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { jsx as jsx6, jsxs as jsxs2 } from "react/jsx-runtime";
var CarouselContext = React5.createContext(null);
function useCarousel() {
  const context = React5.useContext(CarouselContext);
  if (!context) {
    throw new Error("useCarousel must be used within a <Carousel />");
  }
  return context;
}
var Carousel = React5.forwardRef(
  ({
    orientation = "horizontal",
    opts,
    setApi,
    plugins,
    className,
    children,
    ...props
  }, ref) => {
    const [carouselRef, api] = useEmblaCarousel(
      {
        ...opts,
        axis: orientation === "horizontal" ? "x" : "y"
      },
      plugins
    );
    const [canScrollPrev, setCanScrollPrev] = React5.useState(false);
    const [canScrollNext, setCanScrollNext] = React5.useState(false);
    const onSelect = React5.useCallback((api2) => {
      if (!api2) {
        return;
      }
      setCanScrollPrev(api2.canScrollPrev());
      setCanScrollNext(api2.canScrollNext());
    }, []);
    const scrollPrev = React5.useCallback(() => {
      api?.scrollPrev();
    }, [api]);
    const scrollNext = React5.useCallback(() => {
      api?.scrollNext();
    }, [api]);
    const handleKeyDown = React5.useCallback(
      (event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          scrollPrev();
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          scrollNext();
        }
      },
      [scrollPrev, scrollNext]
    );
    React5.useEffect(() => {
      if (!api || !setApi) {
        return;
      }
      setApi(api);
    }, [api, setApi]);
    React5.useEffect(() => {
      if (!api) {
        return;
      }
      onSelect(api);
      api.on("reInit", onSelect);
      api.on("select", onSelect);
      return () => {
        api?.off("select", onSelect);
      };
    }, [api, onSelect]);
    return /* @__PURE__ */ jsx6(
      CarouselContext.Provider,
      {
        value: {
          carouselRef,
          api,
          opts,
          orientation: orientation || (opts?.axis === "y" ? "vertical" : "horizontal"),
          scrollPrev,
          scrollNext,
          canScrollPrev,
          canScrollNext
        },
        children: /* @__PURE__ */ jsx6(
          "div",
          {
            ref,
            onKeyDownCapture: handleKeyDown,
            className: cn("relative", className),
            role: "region",
            "aria-roledescription": "carousel",
            ...props,
            children
          }
        )
      }
    );
  }
);
Carousel.displayName = "Carousel";
var CarouselContent = React5.forwardRef(({ className, ...props }, ref) => {
  const { carouselRef, orientation } = useCarousel();
  return /* @__PURE__ */ jsx6("div", { ref: carouselRef, className: "overflow-hidden", children: /* @__PURE__ */ jsx6(
    "div",
    {
      ref,
      className: cn(
        "flex",
        orientation === "horizontal" ? "-ml-4" : "-mt-4 flex-col",
        className
      ),
      ...props
    }
  ) });
});
CarouselContent.displayName = "CarouselContent";
var CarouselItem = React5.forwardRef(({ className, ...props }, ref) => {
  const { orientation } = useCarousel();
  return /* @__PURE__ */ jsx6(
    "div",
    {
      ref,
      role: "group",
      "aria-roledescription": "slide",
      className: cn(
        "min-w-0 shrink-0 grow-0 basis-full",
        orientation === "horizontal" ? "pl-4" : "pt-4",
        className
      ),
      ...props
    }
  );
});
CarouselItem.displayName = "CarouselItem";
var CarouselPrevious = React5.forwardRef(({ className, variant = "outline", size = "icon", ...props }, ref) => {
  const { orientation, scrollPrev, canScrollPrev } = useCarousel();
  return /* @__PURE__ */ jsxs2(
    Button,
    {
      ref,
      variant,
      size,
      className: cn(
        "absolute  h-8 w-8 rounded-full",
        orientation === "horizontal" ? "-left-12 top-1/2 -translate-y-1/2" : "-top-12 left-1/2 -translate-x-1/2 rotate-90",
        className
      ),
      disabled: !canScrollPrev,
      onClick: scrollPrev,
      ...props,
      children: [
        /* @__PURE__ */ jsx6(ArrowLeft, { className: "h-4 w-4" }),
        /* @__PURE__ */ jsx6("span", { className: "sr-only", children: "Previous slide" })
      ]
    }
  );
});
CarouselPrevious.displayName = "CarouselPrevious";
var CarouselNext = React5.forwardRef(({ className, variant = "outline", size = "icon", ...props }, ref) => {
  const { orientation, scrollNext, canScrollNext } = useCarousel();
  return /* @__PURE__ */ jsxs2(
    Button,
    {
      ref,
      variant,
      size,
      className: cn(
        "absolute h-8 w-8 rounded-full",
        orientation === "horizontal" ? "-right-12 top-1/2 -translate-y-1/2" : "-bottom-12 left-1/2 -translate-x-1/2 rotate-90",
        className
      ),
      disabled: !canScrollNext,
      onClick: scrollNext,
      ...props,
      children: [
        /* @__PURE__ */ jsx6(ArrowRight, { className: "h-4 w-4" }),
        /* @__PURE__ */ jsx6("span", { className: "sr-only", children: "Next slide" })
      ]
    }
  );
});
CarouselNext.displayName = "CarouselNext";

// shared/rentalGallery.ts
function rentalGalleryEntries(photos) {
  const list = (photos ?? []).filter((p) => typeof p === "string" && p);
  const total = list.length;
  return list.map((src, i) => ({ src, key: `${src}-${i}`, index: i + 1, total }));
}
function rentalGalleryHasNavigation(total) {
  return total > 1;
}
function rentalGalleryCanOpen(photoCount) {
  return photoCount > 0;
}

// client/src/components/rental/RenderableRentalPhoto.tsx
import { useEffect as useEffect2, useState as useState2 } from "react";
import { ImageOff } from "lucide-react";

// shared/rentalPhotoDisplay.ts
function rentalPhotoFormatLabel(contentType) {
  const base = String(contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "image/heic" || base === "image/heif") return "HEIC";
  if (base === "image/jpeg" || base === "image/jpg") return "JPEG";
  if (base === "image/png") return "PNG";
  if (base === "image/webp") return "WebP";
  if (base === "image/gif") return "GIF";
  return null;
}
function rentalPhotoLoadProblem(format, httpStatus) {
  if (httpStatus === 401 || httpStatus === 403) return "This photo is not available to you.";
  if (httpStatus === 404) return "This photo could not be found.";
  if (format === "HEIC") {
    return "HEIC photo \u2014 stored on PG Ride; this browser could not display it.";
  }
  return "This photo could not be displayed.";
}

// shared/rentalPhotoDecode.ts
function rentalPhotoDecodeProblem(formatLabel, imgFailed) {
  if (!imgFailed) return null;
  return rentalPhotoLoadProblem(formatLabel);
}

// client/src/lib/rentalPhotoDisplay.ts
async function probeRentalPhotoFormat(src) {
  try {
    const res = await fetch(src, { method: "HEAD", credentials: "same-origin" });
    return { format: rentalPhotoFormatLabel(res.headers.get("content-type")), httpStatus: res.status };
  } catch {
    return { format: null };
  }
}

// client/src/components/rental/RenderableRentalPhoto.tsx
import { jsx as jsx7, jsxs as jsxs3 } from "react/jsx-runtime";
function photoTestId(carId, surface, index, total) {
  if (!carId || !surface || index == null || total == null) return void 0;
  return `img-rent-car-photo-${surface}-${carId}-${index}-of-${total}`;
}
function fallbackTestId(carId, surface, index, total) {
  if (!carId || !surface) return "rent-photo-fallback";
  if (surface === "slide" && index != null && total != null) {
    return `rent-photo-fallback-slide-${carId}-${index}-of-${total}`;
  }
  return `rent-photo-fallback-${surface}-${carId}`;
}
function RenderableRentalPhoto({ src, alt, className, carId, surface, index, total }) {
  const [problem, setProblem] = useState2(null);
  const [formatLabel, setFormatLabel] = useState2(null);
  const [httpBlocked, setHttpBlocked] = useState2(false);
  const [imgFailed, setImgFailed] = useState2(false);
  useEffect2(() => {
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
    return () => {
      cancelled = true;
    };
  }, [src]);
  useEffect2(() => {
    if (httpBlocked || !imgFailed) return;
    setProblem(rentalPhotoDecodeProblem(formatLabel, true));
  }, [imgFailed, formatLabel, httpBlocked]);
  const fbId = fallbackTestId(carId, surface, index, total);
  if (httpBlocked && problem) {
    return /* @__PURE__ */ jsx7("div", { className, role: "img", "aria-label": problem, "data-testid": fbId, children: /* @__PURE__ */ jsxs3("div", { className: "w-full h-full min-h-[6rem] rounded-md bg-muted flex flex-col items-center justify-center gap-1 px-3 text-center", children: [
      /* @__PURE__ */ jsx7(ImageOff, { className: "w-6 h-6 text-muted-foreground shrink-0", "aria-hidden": true }),
      /* @__PURE__ */ jsx7("p", { className: "text-xs text-muted-foreground", children: problem })
    ] }) });
  }
  return /* @__PURE__ */ jsxs3("picture", { className: `relative ${className ?? ""}`, children: [
    problem && /* @__PURE__ */ jsxs3("div", { className: "absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 px-3 text-center bg-muted/95 rounded-md", "data-testid": fbId, children: [
      /* @__PURE__ */ jsx7(ImageOff, { className: "w-6 h-6 text-muted-foreground shrink-0", "aria-hidden": true }),
      /* @__PURE__ */ jsx7("p", { className: "text-xs text-muted-foreground", children: problem })
    ] }),
    /* @__PURE__ */ jsx7(
      "img",
      {
        src,
        alt,
        className: `w-full h-full object-cover rounded-md ${problem ? "opacity-0" : ""}`,
        loading: "lazy",
        onError: () => setImgFailed(true),
        "data-testid": photoTestId(carId, surface, index, total)
      }
    )
  ] });
}

// client/src/components/rental/RentalCarPhotoGallery.tsx
import { Fragment, jsx as jsx8, jsxs as jsxs4 } from "react/jsx-runtime";
function RentalCarPhotoGallery({ carId, make, model, year, photos }) {
  const slides = rentalGalleryEntries(photos);
  const list = slides.map((s) => s.src);
  const title = `${year} ${make} ${model}`;
  const [open, setOpen] = useState3(false);
  const [api, setApi] = useState3();
  const [index, setIndex] = useState3(0);
  const onSelect = useCallback2(() => {
    if (!api) return;
    setIndex(api.selectedScrollSnap());
  }, [api]);
  useEffect3(() => {
    if (!api) return;
    onSelect();
    api.on("select", onSelect);
    return () => {
      api.off("select", onSelect);
    };
  }, [api, onSelect]);
  useEffect3(() => {
    if (!open) return;
    api?.scrollTo(index, true);
  }, [open, api, index]);
  const onGalleryKeyDown = useCallback2((event) => {
    if (event.defaultPrevented || !api || !rentalGalleryHasNavigation(slides.length)) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      api.scrollNext();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      api.scrollPrev();
    }
  }, [api, slides.length]);
  if (slides.length === 0) {
    return /* @__PURE__ */ jsxs4("div", { className: "w-full h-40 rounded-md bg-muted flex items-center justify-center", "data-testid": `rent-car-no-photos-${carId}`, children: [
      /* @__PURE__ */ jsx8(Images, { className: "w-8 h-8 text-muted-foreground", "aria-hidden": true }),
      /* @__PURE__ */ jsxs4("span", { className: "sr-only", children: [
        "No photos for ",
        title
      ] })
    ] });
  }
  const openAt = (i) => {
    setIndex(i);
    setOpen(true);
  };
  return /* @__PURE__ */ jsxs4(Fragment, { children: [
    /* @__PURE__ */ jsxs4(
      "button",
      {
        type: "button",
        className: "relative w-full text-left rounded-md overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        onClick: () => {
          if (rentalGalleryCanOpen(slides.length)) openAt(0);
        },
        "aria-label": list.length > 1 ? `View ${list.length} photos of ${title}` : `View photo of ${title}`,
        "data-testid": `button-rent-car-photos-${carId}`,
        children: [
          /* @__PURE__ */ jsx8(
            RenderableRentalPhoto,
            {
              src: list[0],
              alt: title,
              className: "block w-full h-40 relative",
              carId,
              surface: "cover",
              index: 1,
              total: list.length
            }
          ),
          list.length > 1 && /* @__PURE__ */ jsxs4(
            "span",
            {
              className: "absolute bottom-2 right-2 text-xs font-medium bg-black/60 text-white px-2 py-0.5 rounded",
              "aria-hidden": true,
              "data-testid": `text-rent-photo-count-${carId}`,
              children: [
                "1 / ",
                list.length
              ]
            }
          )
        ]
      }
    ),
    /* @__PURE__ */ jsx8(Dialog, { open, onOpenChange: setOpen, children: /* @__PURE__ */ jsxs4(
      DialogContent,
      {
        className: "max-w-lg w-[calc(100%-2rem)] p-0 gap-0 overflow-hidden",
        "data-testid": `dialog-rent-car-photos-${carId}`,
        "aria-describedby": void 0,
        onKeyDown: onGalleryKeyDown,
        children: [
          /* @__PURE__ */ jsxs4(DialogHeader, { className: "p-4 pb-2 space-y-1", children: [
            /* @__PURE__ */ jsx8(DialogTitle, { className: "text-base", children: title }),
            /* @__PURE__ */ jsxs4("p", { className: "text-xs text-muted-foreground", id: `rent-gallery-counter-${carId}`, "aria-live": "polite", children: [
              "Photo ",
              index + 1,
              " of ",
              list.length
            ] })
          ] }),
          /* @__PURE__ */ jsx8("div", { className: "px-2", children: /* @__PURE__ */ jsxs4(Carousel, { setApi, opts: { loop: list.length > 1, startIndex: index }, className: "w-full", children: [
            /* @__PURE__ */ jsx8(CarouselContent, { children: slides.map(({ src, key, index: slideIndex, total }) => /* @__PURE__ */ jsx8(CarouselItem, { children: /* @__PURE__ */ jsx8(
              RenderableRentalPhoto,
              {
                src,
                alt: `${title}, photo ${slideIndex} of ${total}`,
                className: "block w-full h-56 sm:h-64 relative bg-muted",
                carId,
                surface: "slide",
                index: slideIndex,
                total
              }
            ) }, key)) }),
            rentalGalleryHasNavigation(slides.length) && /* @__PURE__ */ jsxs4(Fragment, { children: [
              /* @__PURE__ */ jsx8(CarouselPrevious, { className: "left-1", "data-testid": `button-rent-gallery-prev-${carId}`, "aria-label": "Previous photo" }),
              /* @__PURE__ */ jsx8(CarouselNext, { className: "right-1", "data-testid": `button-rent-gallery-next-${carId}`, "aria-label": "Next photo" })
            ] })
          ] }) }),
          rentalGalleryHasNavigation(slides.length) && /* @__PURE__ */ jsx8("div", { className: "flex gap-2 p-3 overflow-x-auto", role: "tablist", "aria-label": `Thumbnails for ${title}`, children: slides.map(({ src, key, index: slideIndex, total }, i) => /* @__PURE__ */ jsx8(
            "button",
            {
              type: "button",
              role: "tab",
              "aria-selected": i === index,
              "aria-label": `Photo ${slideIndex} of ${total}`,
              className: `shrink-0 w-14 h-10 rounded border overflow-hidden ${i === index ? "ring-2 ring-primary" : "opacity-80"}`,
              onClick: () => api?.scrollTo(i),
              "data-testid": `button-rent-gallery-thumb-${carId}-${i}`,
              children: /* @__PURE__ */ jsx8(RenderableRentalPhoto, { src, alt: "", className: "block w-full h-full", carId, surface: "thumb", index: slideIndex, total })
            },
            key
          )) }),
          /* @__PURE__ */ jsx8("div", { className: "p-3 pt-0 flex justify-end", children: /* @__PURE__ */ jsx8(Button, { variant: "outline", size: "sm", onClick: () => setOpen(false), "data-testid": `button-rent-gallery-close-${carId}`, children: "Close" }) })
        ]
      }
    ) })
  ] });
}

// client/src/lib/queryClient.ts
import { QueryClient, QueryCache, MutationCache } from "@tanstack/react-query";

// client/src/lib/authUtils.ts
function isUnauthorizedError(error) {
  return error.status === 401 || /^401: .*Unauthorized/.test(error.message);
}

// client/src/lib/queryClient.ts
async function throwIfResNotOk(res) {
  if (!res.ok) {
    const text = await res.text() || res.statusText;
    let message = text;
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.message === "string" && parsed.message.length > 0) {
        message = parsed.message;
      }
    } catch {
    }
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }
}
function getCsrfToken() {
  if (typeof document === "undefined") return void 0;
  const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : void 0;
}
async function apiRequest(method, url, data) {
  const headers = {};
  if (data) headers["Content-Type"] = "application/json";
  const csrfToken = getCsrfToken();
  if (csrfToken && !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) {
    headers["X-CSRF-Token"] = csrfToken;
  }
  const res = await fetch(url, {
    method,
    headers,
    body: data ? JSON.stringify(data) : void 0,
    credentials: "include"
  });
  await throwIfResNotOk(res);
  return res;
}
var getQueryFn = ({ on401: unauthorizedBehavior }) => async ({ queryKey }) => {
  const res = await fetch(queryKey.join("/"), {
    credentials: "include"
  });
  if (unauthorizedBehavior === "returnNull" && res.status === 401) {
    return null;
  }
  await throwIfResNotOk(res);
  return await res.json();
};
var redirectingForAuth = false;
function handleAuthError(error) {
  if (typeof window === "undefined") return;
  if (!(error instanceof Error) || !isUnauthorizedError(error)) return;
  const path = window.location.pathname;
  if (path.startsWith("/login") || path.startsWith("/signup") || path.startsWith("/forgot-password") || path.startsWith("/reset-password") || path.startsWith("/org/login") || path.startsWith("/org/join") || path.startsWith("/approve/") || path.startsWith("/delivered/")) {
    return;
  }
  if (redirectingForAuth) return;
  redirectingForAuth = true;
  if (path.startsWith("/org")) {
    window.location.href = `/org/login?expired=1&next=${encodeURIComponent(path + window.location.search)}`;
    return;
  }
  window.location.href = "/login?expired=1";
}
var queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleAuthError }),
  mutationCache: new MutationCache({ onError: handleAuthError }),
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false
    },
    mutations: {
      retry: false
    }
  }
});

// client/src/components/rental/__test_shims__/use-toast.ts
function useToast() {
  return { toast: () => {
  } };
}

// shared/vehicleTypes.ts
var VEHICLE_TYPES = ["standard", "xl", "suv", "wheelchair"];
var VEHICLE_TYPE_LABELS = {
  standard: "Standard",
  xl: "XL",
  suv: "SUV",
  wheelchair: "Wheelchair accessible"
};

// shared/rental.ts
var MAX_RENTAL_DAYS = 6;
var MIN_PHOTOS = 4;
var DAY_MS = 24 * 60 * 60 * 1e3;
var num = (v) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : NaN;
};
function privateOwnerSendToCheckProblems(input) {
  const out = [];
  const photos = Array.isArray(input.photos) ? Array.from(new Set(input.photos.filter((p) => typeof p === "string" && Boolean(String(p).trim())))) : [];
  if (photos.length < MIN_PHOTOS) out.push(`At least ${MIN_PHOTOS} photos of the car are needed (${photos.length} on file).`);
  const docs = [
    ["registration card", input.registrationDocUrl],
    ["insurance card", input.insuranceDocUrl],
    ["inspection certificate", input.inspectionDocUrl],
    ["proof of ownership or the owner's permission", input.ownershipDocUrl]
  ];
  for (const [name, url] of docs) if (!url) out.push(`A photo of the ${name} is missing.`);
  return out;
}
var RENTAL_STATUS_WORDS = {
  requested: "Waiting for PG Ride to confirm",
  confirmed: "Confirmed \u2014 collect the car at the pick-up place",
  collected: "On the road",
  returned: "Returned \u2014 settling the deposit",
  closed: "Closed",
  declined: "Not available \u2014 nothing was charged",
  cancelled: "Cancelled \u2014 nothing was charged"
};
var RENTAL_TERMS_SENTENCE = `Rentals run up to ${MAX_RENTAL_DAYS} days. Nothing is charged until you collect the car: then the rental is charged and the deposit is held on your card. On return, extra miles, every hour late (from the first minute) and any damage come out of the deposit, and the rest is released. A car not back on time may be stopped remotely. Cancelling before collection is free. Renters are 21 or older, have held a licence for at least a year (two under 25) and pass a driving-record check; under 25, a young-renter fee of $25 a day is added.`;
function money(n) {
  const v = num(n);
  return `$${(Number.isFinite(v) ? v : 0).toFixed(2)}`;
}
var WEEK_MS = 7 * DAY_MS;
var RENT_CHARGE_LEAD_MS = 60 * 60 * 1e3;
var OWNER_PAYOUT_METHODS = ["zelle", "cashapp", "paypal", "check"];
var MIN_RENTER_AGE = 21;
var YOUNG_RENTER_AGE = 25;
var YOUNG_RENTER_FEE_PER_DAY = 25;
var MIN_LICENCE_YEARS = 1;
var MIN_LICENCE_YEARS_YOUNG = 2;
var HOURS_IN_A_WEEK = 7 * 24;
var RENTER_RULES_SENTENCE = `Renters are ${MIN_RENTER_AGE} or older and have held a licence for at least ${MIN_LICENCE_YEARS} year (${MIN_LICENCE_YEARS_YOUNG} under ${YOUNG_RENTER_AGE}). Under ${YOUNG_RENTER_AGE}, a young-renter fee of ${money(YOUNG_RENTER_FEE_PER_DAY)} a day is added. PG Ride checks your driving record before your first rental; the check lasts a year.`;

// client/src/components/rental/MyCars.tsx
import { Fragment as Fragment2, jsx as jsx9, jsxs as jsxs5 } from "react/jsx-runtime";
var when = (s) => new Date(s).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function DocUpload({ onChange, children }) {
  return /* @__PURE__ */ jsx9(ObjectUploader, { maxNumberOfFiles: 1, onGetUploadParameters: uploadTarget, onComplete: (r) => {
    const u = r.successful[0]?.uploadURL;
    if (u) onChange(pathOf(u));
  }, buttonClassName: "w-full border rounded-md py-2 text-xs", children });
}
function MyCars() {
  const { toast } = useToast();
  const queryClient2 = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["/api/rent/my-cars"] });
  const { data: bookings } = useQuery({ queryKey: ["/api/rent/my-cars/bookings"], refetchInterval: 3e4 });
  const [adding, setAdding] = useState4(false);
  const [handling, setHandling] = useState4(null);
  const refresh = () => {
    queryClient2.invalidateQueries({ queryKey: ["/api/rent/my-cars"] });
    queryClient2.invalidateQueries({ queryKey: ["/api/rent/my-cars/bookings"] });
  };
  const setStatus = useMutation({
    mutationFn: async ({ id, status }) => (await apiRequest("PATCH", `/api/rent/my-cars/${id}`, { status })).json(),
    onSuccess: refresh,
    onError: (e) => toast({ title: "Could not change the listing", description: e.message, variant: "destructive" })
  });
  const act = useMutation({
    mutationFn: async ({ id, action, body }) => (await apiRequest("POST", `/api/rent/my-cars/bookings/${id}/${action}`, body ?? {})).json(),
    onSuccess: (b) => {
      toast({ title: "Done", description: b?.paymentError ? `Recorded. ${b.paymentError}` : `The rental is now ${b?.status}.` });
      setHandling(null);
      refresh();
    },
    onError: (e) => toast({ title: "Could not do that", description: e.message, variant: "destructive" })
  });
  if (isLoading) return /* @__PURE__ */ jsx9("div", { className: "p-4", children: /* @__PURE__ */ jsx9(Loader2, { className: "w-5 h-5 animate-spin" }) });
  return /* @__PURE__ */ jsxs5("div", { className: "px-4 pt-4 space-y-4", "data-testid": "my-cars", children: [
    /* @__PURE__ */ jsx9("p", { className: "text-xs text-muted-foreground", children: data?.terms }),
    /* @__PURE__ */ jsx9(PayoutForm, { current: data?.payout ?? null, onSaved: refresh }),
    /* @__PURE__ */ jsxs5("div", { className: "flex justify-between items-center", children: [
      /* @__PURE__ */ jsx9("h2", { className: "font-semibold", children: "Your cars" }),
      /* @__PURE__ */ jsx9(Button, { size: "sm", variant: adding ? "outline" : "default", onClick: () => setAdding((v) => !v), "data-testid": "button-owner-add-car", children: adding ? "Close" : "List a car" })
    ] }),
    adding && /* @__PURE__ */ jsx9(OwnerCarForm, { onDone: () => {
      setAdding(false);
      refresh();
    } }),
    (data?.cars.length ?? 0) === 0 && !adding && /* @__PURE__ */ jsx9("p", { className: "text-sm text-muted-foreground", "data-testid": "text-no-owner-cars", children: "You have not listed a car yet." }),
    data?.cars.map((c) => /* @__PURE__ */ jsx9(Card, { "data-testid": `card-owner-car-${c.id}`, children: /* @__PURE__ */ jsxs5(CardContent, { className: "p-4 space-y-1", children: [
      /* @__PURE__ */ jsx9(RentalCarPhotoGallery, { carId: c.id, make: c.make, model: c.model, year: c.year, photos: c.photos ?? [] }),
      /* @__PURE__ */ jsxs5("div", { className: "flex justify-between", children: [
        /* @__PURE__ */ jsxs5("p", { className: "font-semibold", children: [
          c.year,
          " ",
          c.make,
          " ",
          c.model,
          " \xB7 ",
          c.licensePlate
        ] }),
        /* @__PURE__ */ jsx9(Badge, { variant: c.status === "listed" ? "default" : "secondary", children: c.status })
      ] }),
      /* @__PURE__ */ jsxs5("p", { className: "text-xs text-muted-foreground", children: [
        money(c.dailyPrice),
        "/day \xB7 deposit ",
        money(c.deposit),
        " \xB7 papers ",
        c.reviewStatus === "approved" ? "checked" : c.reviewStatus === "rejected" ? "sent back" : "waiting for PG Ride"
      ] }),
      c.reviewNote && /* @__PURE__ */ jsxs5("p", { className: "text-xs", children: [
        "PG Ride: ",
        c.reviewNote
      ] }),
      c.problems.length > 0 && /* @__PURE__ */ jsx9("ul", { className: "text-xs text-destructive list-disc pl-4", children: c.problems.map((p) => /* @__PURE__ */ jsx9("li", { children: p }, p)) }),
      c.status === "listed" ? /* @__PURE__ */ jsx9(Button, { size: "sm", variant: "outline", onClick: () => setStatus.mutate({ id: c.id, status: "hidden" }), "data-testid": `button-owner-hide-car-${c.id}`, children: "Take off the list" }) : /* @__PURE__ */ jsx9(Button, { size: "sm", disabled: c.problems.length > 0 || !data?.payout, onClick: () => setStatus.mutate({ id: c.id, status: "listed" }), "data-testid": `button-owner-list-car-${c.id}`, children: "List for rent" })
    ] }) }, c.id)),
    /* @__PURE__ */ jsx9("h2", { className: "font-semibold pt-2", children: "Rentals of your cars" }),
    (bookings?.length ?? 0) === 0 && /* @__PURE__ */ jsx9("p", { className: "text-sm text-muted-foreground", "data-testid": "text-no-owner-rentals", children: "No one has asked for your cars yet." }),
    bookings?.map((b) => /* @__PURE__ */ jsx9(Card, { "data-testid": `card-owner-rental-${b.id}`, children: /* @__PURE__ */ jsxs5(CardContent, { className: "p-4 space-y-1", children: [
      /* @__PURE__ */ jsxs5("p", { className: "font-medium", children: [
        b.renter.firstName,
        " \xB7 ",
        b.car.year,
        " ",
        b.car.make,
        " ",
        b.car.model
      ] }),
      /* @__PURE__ */ jsxs5("p", { className: "text-xs text-muted-foreground", children: [
        when(b.startsAt),
        " \u2192 ",
        when(b.endsAt),
        " \xB7 ",
        money(b.rentalTotal),
        " \xB7 licence ",
        b.licenceNumber,
        " (",
        /* @__PURE__ */ jsx9("a", { className: "underline", href: b.licenceImageUrl, target: "_blank", rel: "noreferrer", children: "photo" }),
        ")"
      ] }),
      /* @__PURE__ */ jsxs5("p", { className: "text-sm", children: [
        RENTAL_STATUS_WORDS[b.status] ?? b.status,
        b.ownerShare ? ` \xB7 you are credited ${money(b.ownerShare)}` : ""
      ] }),
      b.status === "requested" && b.drivingRecord && /* @__PURE__ */ jsxs5("p", { className: "text-xs text-muted-foreground", "data-testid": `text-owner-renter-record-${b.id}`, children: [
        "Driving record: ",
        b.drivingRecord === "being checked" ? "PG Ride is checking it; you can accept once it is cleared" : b.drivingRecord
      ] }),
      b.paymentError && /* @__PURE__ */ jsx9("p", { className: "text-xs text-destructive", children: b.paymentError }),
      /* @__PURE__ */ jsxs5("div", { className: "flex flex-wrap gap-2", children: [
        b.status === "requested" && /* @__PURE__ */ jsxs5(Fragment2, { children: [
          /* @__PURE__ */ jsx9(Button, { size: "sm", onClick: () => act.mutate({ id: b.id, action: "confirm" }), "data-testid": `button-owner-confirm-${b.id}`, children: "Accept" }),
          /* @__PURE__ */ jsx9(Button, { size: "sm", variant: "outline", onClick: () => act.mutate({ id: b.id, action: "decline", body: { reason: "Not available" } }), "data-testid": `button-owner-decline-${b.id}`, children: "Decline" })
        ] }),
        b.status === "confirmed" && /* @__PURE__ */ jsx9(Button, { size: "sm", onClick: () => setHandling({ id: b.id, kind: "collect" }), "data-testid": `button-owner-handover-${b.id}`, children: "Hand over" }),
        b.status === "collected" && /* @__PURE__ */ jsx9(Button, { size: "sm", onClick: () => setHandling({ id: b.id, kind: "return" }), "data-testid": `button-owner-takeback-${b.id}`, children: "Take back" }),
        b.status === "returned" && /* @__PURE__ */ jsx9(Button, { size: "sm", variant: "outline", onClick: () => act.mutate({ id: b.id, action: "settle" }), "data-testid": `button-owner-settle-${b.id}`, children: "Retry settlement" })
      ] }),
      handling?.id === b.id && /* @__PURE__ */ jsx9(Handover, { kind: handling.kind, pending: act.isPending, onSubmit: (body) => act.mutate({ id: b.id, action: handling.kind, body }) })
    ] }) }, b.id))
  ] });
}
function PayoutForm({ current, onSaved }) {
  const { toast } = useToast();
  const [method, setMethod] = useState4(current?.payoutMethod ?? "zelle");
  const [details, setDetails] = useState4(current?.payoutDetails ?? "");
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/rent/owner-payout", { payoutMethod: method, payoutDetails: details })).json(),
    onSuccess: () => {
      toast({ title: "Saved", description: "You are paid every Friday." });
      onSaved();
    },
    onError: (e) => toast({ title: "Could not save", description: e.message, variant: "destructive" })
  });
  return /* @__PURE__ */ jsx9(Card, { children: /* @__PURE__ */ jsxs5(CardContent, { className: "p-4 space-y-2", children: [
    /* @__PURE__ */ jsx9("p", { className: "font-semibold text-sm", children: "How you are paid (every Friday)" }),
    /* @__PURE__ */ jsxs5("div", { className: "flex gap-2", children: [
      /* @__PURE__ */ jsx9("select", { className: "border rounded-md h-9 px-2 text-sm bg-background", value: method, onChange: (e) => setMethod(e.target.value), "data-testid": "select-owner-payout", children: OWNER_PAYOUT_METHODS.map((m) => /* @__PURE__ */ jsx9("option", { value: m, children: m === "cashapp" ? "Cash App" : m === "paypal" ? "PayPal" : m[0].toUpperCase() + m.slice(1) }, m)) }),
      /* @__PURE__ */ jsx9(Input, { placeholder: "Email, phone, $cashtag or address", value: details, onChange: (e) => setDetails(e.target.value), "data-testid": "input-owner-payout" })
    ] }),
    /* @__PURE__ */ jsx9(Button, { size: "sm", disabled: save.isPending || details.length < 3, onClick: () => save.mutate(), "data-testid": "button-owner-save-payout", children: current ? "Update" : "Save" })
  ] }) });
}
var defaultOwnerCarFields = {
  make: "",
  model: "",
  year: "",
  color: "",
  seats: "5",
  vehicleType: "standard",
  licensePlate: "",
  vin: "",
  dailyPrice: "",
  deposit: "",
  milesPerDay: "150",
  extraMileFee: "0.40",
  lateHourFee: "15",
  inspectionExpires: "",
  registrationExpires: "",
  insuranceExpires: ""
};
function OwnerCarForm({ onDone, testState }) {
  const { toast } = useToast();
  const [f, setF] = useState4({ ...defaultOwnerCarFields, ...testState?.fields });
  const [docs, setDocs] = useState4({ registrationDocUrl: "", insuranceDocUrl: "", inspectionDocUrl: "", ownershipDocUrl: "", ...testState?.docs });
  const [photos, setPhotos] = useState4(testState?.photos ?? []);
  const [address, setAddress] = useState4("");
  const [pickup, setPickup] = useState4(null);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/rent/my-cars", { ...f, ...docs, year: Number(f.year), seats: Number(f.seats), milesPerDay: Number(f.milesPerDay), photos, pickupLocation: pickup })).json(),
    onSuccess: () => {
      toast({ title: "Car sent to PG Ride", description: "PG Ride checks the papers; then you can list it." });
      onDone();
    },
    onError: (e) => toast({ title: "Could not add the car", description: e.message, variant: "destructive" })
  });
  const field = (k, label, type = "text") => /* @__PURE__ */ jsxs5("label", { className: "text-xs text-muted-foreground", children: [
    label,
    /* @__PURE__ */ jsx9(Input, { type, value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }), "data-testid": `input-owner-${k}` })
  ] });
  const sendProblems = privateOwnerSendToCheckProblems({ photos, ...docs });
  const coreFilled = Boolean(f.make && f.model && f.year && f.color && f.licensePlate && f.dailyPrice);
  return /* @__PURE__ */ jsx9(Card, { "data-testid": "form-owner-car", children: /* @__PURE__ */ jsxs5(CardContent, { className: "p-4 space-y-2", children: [
    /* @__PURE__ */ jsxs5("div", { className: "grid grid-cols-2 gap-2", children: [
      field("make", "Make"),
      field("model", "Model"),
      field("year", "Model year", "number"),
      field("color", "Colour"),
      field("seats", "Seats incl. driver", "number"),
      /* @__PURE__ */ jsxs5("label", { className: "text-xs text-muted-foreground", children: [
        "Class",
        /* @__PURE__ */ jsx9("select", { className: "w-full border rounded-md h-9 px-2 text-sm bg-background", value: f.vehicleType, onChange: (e) => setF({ ...f, vehicleType: e.target.value }), "data-testid": "select-owner-class", children: VEHICLE_TYPES.map((t) => /* @__PURE__ */ jsx9("option", { value: t, children: VEHICLE_TYPE_LABELS[t] }, t)) })
      ] }),
      field("licensePlate", "Plate"),
      field("vin", "VIN (17 characters)"),
      field("dailyPrice", "Price per day ($)", "number"),
      field("deposit", "Deposit ($100 to $1,000; blank = $250)", "number"),
      field("milesPerDay", "Miles a day (0 = unlimited)", "number"),
      field("extraMileFee", "Per extra mile ($)", "number"),
      field("lateHourFee", "Per late hour ($)", "number"),
      field("inspectionExpires", "Inspection expires", "date"),
      field("registrationExpires", "Registration expires", "date"),
      field("insuranceExpires", "Insurance expires", "date")
    ] }),
    /* @__PURE__ */ jsx9(AddressAutocomplete, { value: address, onChange: (v) => {
      setAddress(v);
      setPickup(null);
    }, onSelect: (s) => {
      setAddress(s.label);
      setPickup({ lat: s.lat, lng: s.lng, address: s.label });
    }, placeholder: "Where renters collect the car", "data-testid": "input-owner-pickup" }),
    /* @__PURE__ */ jsx9(PhotoPicker, { photos, setPhotos, children: /* @__PURE__ */ jsxs5("span", { "data-testid": "button-owner-photos", children: [
      "Add photos of the car (at least ",
      MIN_PHOTOS,
      ") (",
      photos.length,
      " added)"
    ] }) }),
    /* @__PURE__ */ jsxs5("div", { className: "grid grid-cols-2 gap-2", children: [
      /* @__PURE__ */ jsx9(DocUpload, { onChange: (v) => setDocs({ ...docs, registrationDocUrl: v }), children: /* @__PURE__ */ jsx9("span", { "data-testid": "button-owner-doc-registration", children: docs.registrationDocUrl ? "registration card \u2713" : "Add registration card" }) }),
      /* @__PURE__ */ jsx9(DocUpload, { onChange: (v) => setDocs({ ...docs, insuranceDocUrl: v }), children: /* @__PURE__ */ jsx9("span", { "data-testid": "button-owner-doc-insurance", children: docs.insuranceDocUrl ? "insurance card \u2713" : "Add insurance card" }) }),
      /* @__PURE__ */ jsx9(DocUpload, { onChange: (v) => setDocs({ ...docs, inspectionDocUrl: v }), children: /* @__PURE__ */ jsx9("span", { "data-testid": "button-owner-doc-inspection", children: docs.inspectionDocUrl ? "inspection certificate \u2713" : "Add inspection certificate" }) }),
      /* @__PURE__ */ jsx9(DocUpload, { onChange: (v) => setDocs({ ...docs, ownershipDocUrl: v }), children: /* @__PURE__ */ jsx9("span", { "data-testid": "button-owner-doc-ownership", children: docs.ownershipDocUrl ? "proof of ownership \u2713" : "Add proof of ownership" }) })
    ] }),
    sendProblems.length > 0 && /* @__PURE__ */ jsx9("ul", { className: "text-xs text-destructive list-disc pl-4", "data-testid": "list-owner-send-problems", children: sendProblems.map((p) => /* @__PURE__ */ jsx9("li", { children: p }, p)) }),
    /* @__PURE__ */ jsx9(Button, { className: "w-full", disabled: save.isPending || !coreFilled || sendProblems.length > 0, onClick: () => save.mutate(), "data-testid": "button-owner-save-car", children: save.isPending ? "Sending\u2026" : "Send to PG Ride to check" })
  ] }) });
}
export {
  MyCars,
  OwnerCarForm
};
