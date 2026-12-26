import { rentalPhotoLoadProblem } from "./rentalPhotoDisplay";

/** Problem text after <img> fails; recomputed when the HEAD probe names HEIC (WO #11374). */
export function rentalPhotoDecodeProblem(formatLabel: string | null, imgFailed: boolean): string | null {
  if (!imgFailed) return null;
  return rentalPhotoLoadProblem(formatLabel);
}