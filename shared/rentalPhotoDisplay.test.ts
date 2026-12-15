import { describe, expect, it } from "vitest";
import { rentalPhotoFormatLabel, rentalPhotoLoadProblem } from "./rentalPhotoDisplay";

describe("rentalPhotoDisplay", () => {
  it("names each accepted upload format", () => {
    expect(rentalPhotoFormatLabel("image/png")).toBe("PNG");
    expect(rentalPhotoFormatLabel("image/HEIC")).toBe("HEIC");
    expect(rentalPhotoFormatLabel("application/pdf")).toBeNull();
  });
  it("says why a photo cannot load without breaking the card", () => {
    expect(rentalPhotoLoadProblem("HEIC")).toMatch(/HEIC/);
    expect(rentalPhotoLoadProblem(null, 403)).toMatch(/not available/);
    expect(rentalPhotoLoadProblem(null)).toMatch(/could not be displayed/);
  });
});