import { describe, expect, it } from "vitest";
import { rentalPhotoFormatLabel, rentalPhotoLoadProblem } from "./rentalPhotoDisplay";

describe("rentalPhotoDisplay", () => {
  it("names each accepted upload format", () => {
    expect(rentalPhotoFormatLabel("image/png")).toBe("PNG");
    expect(rentalPhotoFormatLabel("image/HEIC")).toBe("HEIC");
    expect(rentalPhotoFormatLabel("image/heic; charset=binary")).toBe("HEIC");
    expect(rentalPhotoFormatLabel("IMAGE/JPEG; name=front.jpg")).toBe("JPEG");
    expect(rentalPhotoFormatLabel("application/pdf")).toBeNull();
  });
  it("says why a photo cannot load without breaking the card", () => {
    expect(rentalPhotoLoadProblem("HEIC")).toBe(
      "HEIC photo — stored on PG Ride; this browser could not display it.",
    );
    expect(rentalPhotoLoadProblem(null, 403)).toMatch(/not available/);
    expect(rentalPhotoLoadProblem(null)).toBe("This photo could not be displayed.");
  });

  it("corrects generic decode wording once HEIC format is known (error-before-HEAD race)", () => {
    const genericFirst = rentalPhotoLoadProblem(null);
    const namedHeic = rentalPhotoLoadProblem("HEIC");
    expect(genericFirst).not.toContain("HEIC photo");
    expect(namedHeic).toContain("HEIC photo");
  });
});