/** Words for a rental marketing photo the browser may not paint (WO #11374). */
export function rentalPhotoFormatLabel(contentType: string | null | undefined): string | null {
  const t = String(contentType ?? "").toLowerCase();
  if (t === "image/heic" || t === "image/heif") return "HEIC";
  if (t === "image/jpeg" || t === "image/jpg") return "JPEG";
  if (t === "image/png") return "PNG";
  if (t === "image/webp") return "WebP";
  if (t === "image/gif") return "GIF";
  return null;
}

export function rentalPhotoLoadProblem(format: string | null, httpStatus?: number): string {
  if (httpStatus === 401 || httpStatus === 403) return "This photo is not available to you.";
  if (httpStatus === 404) return "This photo could not be found.";
  if (format === "HEIC") {
    return "HEIC photo — stored on PG Ride; your browser may not show it here.";
  }
  return "This photo could not be displayed.";
}