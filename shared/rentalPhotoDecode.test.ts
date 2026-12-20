import { describe, expect, it } from "vitest";
import { rentalPhotoDecodeProblem } from "./rentalPhotoDecode";

describe("rentalPhotoDecodeProblem", () => {
  it("names HEIC once format is known even if decode failed first", () => {
    expect(rentalPhotoDecodeProblem(null, true)).toBe("This photo could not be displayed.");
    expect(rentalPhotoDecodeProblem("HEIC", true)).toBe(
      "HEIC photo — stored on PG Ride; this browser could not display it.",
    );
  });
});