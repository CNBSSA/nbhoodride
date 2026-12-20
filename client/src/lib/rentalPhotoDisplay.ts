import { rentalPhotoFormatLabel, rentalPhotoLoadProblem } from "@shared/rentalPhotoDisplay";

export { rentalPhotoFormatLabel, rentalPhotoLoadProblem };

/** Browsers that cannot decode HEIC still need an honest label before <img> fails. */
export async function probeRentalPhotoFormat(src: string): Promise<{ format: string | null; httpStatus?: number }> {
  try {
    const res = await fetch(src, { method: "HEAD", credentials: "same-origin" });
    return { format: rentalPhotoFormatLabel(res.headers.get("content-type")), httpStatus: res.status };
  } catch {
    return { format: null };
  }
}