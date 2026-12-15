import { describe, expect, it } from "vitest";
import { rentalGalleryCanOpen, rentalGalleryEntries, rentalGalleryHasNavigation, rentalGalleryIsEmpty } from "./rentalGallery";

describe("rentalGallery", () => {
  it("keeps duplicate URLs as separate slides (server dedupes storage; UI does not)", () => {
    const path = "/api/objects/db-upload/00000000-0000-4000-8000-000000000001";
    const dup = [path, path, "/api/objects/db-upload/00000000-0000-4000-8000-000000000002"];
    const slides = rentalGalleryEntries(dup);
    expect(slides).toHaveLength(3);
    expect(slides.map((s) => s.key)).toEqual([`${path}-0`, `${path}-1`, `${dup[2]}-2`]);
    expect(slides.every((s) => s.total === 3)).toBe(true);
  });

  it("treats an empty list as the no-photo gallery surface", () => {
    expect(rentalGalleryIsEmpty([])).toBe(true);
    expect(rentalGalleryIsEmpty(null)).toBe(true);
    expect(rentalGalleryEntries([])).toEqual([]);
  });

  it("shows carousel navigation only when more than one slide exists", () => {
    expect(rentalGalleryHasNavigation(1)).toBe(false);
    expect(rentalGalleryHasNavigation(2)).toBe(true);
    expect(rentalGalleryHasNavigation(5)).toBe(true);
  });

  it("allows opening the gallery when at least one marketing photo exists", () => {
    expect(rentalGalleryCanOpen(0)).toBe(false);
    expect(rentalGalleryCanOpen(1)).toBe(true);
    expect(rentalGalleryCanOpen(5)).toBe(true);
  });
});