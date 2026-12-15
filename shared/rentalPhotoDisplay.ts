/** Words for a rental marketing photo the browser may not paint (WO #11374). */
export function rentalPhotoFormatLabel(contentType: string | null | undefined): string | null {
  const base = String(contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "image/heic" || base === "image/heif") return "HEIC";
  if (base === "image/jpeg" || base === "image/jpg") return "JPEG";
  if (base === "image/png") return "PNG";
  if (base === "image/webp") return "WebP";
  if (base === "image/gif") return "GIF";
  return null;
}

export function rentalPhotoLoadProblem(format: string | null, httpStatus?: number): string {
  if (httpStatus === 401 || httpStatus === 403) return "This photo is not available to you.";
  if (httpStatus === 404) return "This photo could not be found.";
  if (format === "HEIC") {
    return "HEIC photo — stored on PG Ride; this browser could not display it.";
  }
  return "This photo could not be displayed.";
}