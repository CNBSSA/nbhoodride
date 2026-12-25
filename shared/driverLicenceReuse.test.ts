import { describe, expect, it } from "vitest";
import {
  DRIVER_LICENCE_REUPLOAD_MESSAGE,
  dbUploadLicencePath,
  driverLicenceImagePathUsable,
  driverLicenceReuseEligibility,
  usableLicenceNumber,
} from "./driverLicenceReuse";

describe("driver licence reuse gate (WO #11376)", () => {
  const approved = {
    approvalStatus: "approved",
    isSuspended: false,
    licenseImageUrl: "/api/objects/db-upload/11111111-1111-4111-8111-111111111111",
    licenseNumber: "md-d12345",
  };

  it("approved not-suspended with an image is eligible and normalises the number", () => {
    const g = driverLicenceReuseEligibility(approved);
    expect(g).toEqual({
      eligible: true,
      imageRaw: approved.licenseImageUrl,
      licenceNumber: "MD-D12345",
    });
  });

  it("no profile / unapproved / suspended / no image keep the normal upload path", () => {
    expect(driverLicenceReuseEligibility(null)).toEqual({ eligible: false, reason: "no_profile" });
    expect(driverLicenceReuseEligibility({ ...approved, approvalStatus: "pending" })).toEqual({
      eligible: false, reason: "unapproved",
    });
    expect(driverLicenceReuseEligibility({ ...approved, approvalStatus: "rejected" })).toEqual({
      eligible: false, reason: "unapproved",
    });
    expect(driverLicenceReuseEligibility({ ...approved, isSuspended: true })).toEqual({
      eligible: false, reason: "suspended",
    });
    expect(driverLicenceReuseEligibility({ ...approved, licenseImageUrl: "" })).toEqual({
      eligible: false, reason: "no_image",
    });
    expect(driverLicenceReuseEligibility({ ...approved, licenseImageUrl: null })).toEqual({
      eligible: false, reason: "no_image",
    });
  });

  it("a missing or unusable licence number still leaves the image eligible", () => {
    const g = driverLicenceReuseEligibility({ ...approved, licenseNumber: "!!" });
    expect(g.eligible).toBe(true);
    if (g.eligible) expect(g.licenceNumber).toBeNull();
  });

  it("db-upload path shape accepts absolute and relative forms; refuses legacy/arbitrary", () => {
    const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    expect(dbUploadLicencePath(`/api/objects/db-upload/${id}`)).toBe(`/api/objects/db-upload/${id}`);
    expect(dbUploadLicencePath(`https://peoplegoverned.com/api/objects/db-upload/${id}`)).toBe(`/api/objects/db-upload/${id}`);
    expect(dbUploadLicencePath("https://evil.example/licence.jpg")).toBeNull();
    expect(dbUploadLicencePath("/uploads/licence.jpg")).toBeNull();
    expect(dbUploadLicencePath("not-a-url")).toBeNull();
    expect(dbUploadLicencePath("")).toBeNull();
    expect(driverLicenceImagePathUsable(`/api/objects/db-upload/${id}`)).toBe(true);
    expect(driverLicenceImagePathUsable("s3://bucket/key")).toBe(false);
  });

  it("usableLicenceNumber matches the rental card rule and refuses overlong without truncating", () => {
    expect(usableLicenceNumber("ab12")).toBe("AB12");
    expect(usableLicenceNumber("x")).toBeNull();
    expect(usableLicenceNumber("")).toBeNull();
    // 21 chars of valid alphabet: truncate-then-validate would wrongly accept the first 20.
    const overlong = "ABCD1234567890EFGHIJ1";
    expect(overlong.length).toBe(21);
    expect(usableLicenceNumber(overlong)).toBeNull();
    expect(usableLicenceNumber("ABCD1234567890EFGHIJ")).toBe("ABCD1234567890EFGHIJ");
  });

  it("names the re-upload message for an unusable on-file image", () => {
    expect(DRIVER_LICENCE_REUPLOAD_MESSAGE).toMatch(/cannot be used for a rental/i);
    expect(DRIVER_LICENCE_REUPLOAD_MESSAGE).toMatch(/Upload/i);
  });
});
