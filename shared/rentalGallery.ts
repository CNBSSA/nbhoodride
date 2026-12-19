/** How many slides the rental gallery shows for a photo list (WO #11374). */
export function rentalGalleryEntries(photos: string[] | null | undefined): Array<{ src: string; key: string; index: number; total: number }> {
  const list = (photos ?? []).filter((p) => typeof p === "string" && p);
  const total = list.length;
  return list.map((src, i) => ({ src, key: `${src}-${i}`, index: i + 1, total }));
}

export function rentalGalleryIsEmpty(photos: string[] | null | undefined): boolean {
  return rentalGalleryEntries(photos).length === 0;
}

export function rentalGalleryHasNavigation(total: number): boolean {
  return total > 1;
}

export function rentalGalleryCanOpen(photoCount: number): boolean {
  return photoCount > 0;
}