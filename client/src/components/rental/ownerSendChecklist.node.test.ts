/**
 * WO #11156 — OwnerCarForm send checklist matches server gate; Send stays disabled until clear.
 * Renders the real OwnerCarForm (esbuild bundle + react-dom/server); no mirrored disable/checklist helpers.
 */
import { describe, expect, it, beforeAll, beforeEach } from "vitest";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MIN_PHOTOS, privateOwnerSendToCheckProblems } from "@shared/rental";
import { setOwnerCarSavePending } from "./__test_shims__/react-query";

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSrc = path.join(dir, "../..");
const repoRoot = path.join(dir, "../../../..");
const bundlePath = path.join(dir, ".vitest-owner-car-form.mjs");

type OwnerCarFormTestState = {
  fields?: Record<string, string>;
  docs?: Partial<{ registrationDocUrl: string; insuranceDocUrl: string; inspectionDocUrl: string; ownershipDocUrl: string }>;
  photos?: string[];
};

type OwnerCarFormModule = {
  OwnerCarForm: (props: { onDone: () => void; testState?: OwnerCarFormTestState }) => ReturnType<typeof createElement>;
};

let OwnerCarForm: OwnerCarFormModule["OwnerCarForm"];

beforeAll(async () => {
  const reactQueryShim = path.join(dir, "__test_shims__/react-query.ts");
  const myCarsEntry = path.join(dir, "MyCars.tsx");
  await build({
    entryPoints: [myCarsEntry],
    bundle: true,
    outfile: bundlePath,
    platform: "node",
    format: "esm",
    jsx: "automatic",
    packages: "external",
    alias: {
      "@": clientSrc,
      "@shared": path.join(repoRoot, "shared"),
      "@/hooks/use-toast": path.join(dir, "__test_shims__/use-toast.ts"),
      "@/components/AddressAutocomplete": path.join(dir, "__test_shims__/address-autocomplete.tsx"),
      "@/components/ObjectUploader": path.join(dir, "__test_shims__/object-uploader.tsx"),
      "@/components/admin/RentalPanel": path.join(dir, "__test_shims__/rental-panel.tsx"),
    },
    plugins: [
      {
        name: "wo11156-my-cars-react-query-shim",
        setup(build) {
          build.onResolve({ filter: /^@tanstack\/react-query$/ }, (args) => {
            if (args.importer === myCarsEntry || args.importer.endsWith(`${path.sep}MyCars.tsx`)) {
              return { path: reactQueryShim };
            }
            return undefined;
          });
        },
      },
    ],
    logLevel: "silent",
  });
  const mod = (await import(pathToFileURL(bundlePath).href + `?v=${Date.now()}`)) as OwnerCarFormModule;
  OwnerCarForm = mod.OwnerCarForm;
});

beforeEach(() => {
  setOwnerCarSavePending(false);
});

const fullDocs = {
  registrationDocUrl: "/r",
  insuranceDocUrl: "/i",
  inspectionDocUrl: "/in",
  ownershipDocUrl: "/o",
};

const coreFields = {
  make: "Toyota",
  model: "Camry",
  year: "2020",
  color: "Blue",
  licensePlate: "TEST01",
  dailyPrice: "55",
};

const fourPhotos = ["/p1", "/p2", "/p3", "/p4"];

function decodeHtmlText(s: string) {
  return s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"');
}

function renderOwnerForm(testState?: OwnerCarFormTestState) {
  const html = renderToStaticMarkup(createElement(OwnerCarForm, { onDone: () => {}, testState }));
  const sendTag = html.match(/<button[^>]*data-testid="button-owner-save-car"[^>]*>/)?.[0] ?? "";
  // Tailwind uses disabled: pseudo-classes on the same tag; match only the disabled attribute.
  const sendDisabled = /(?:^|\s)disabled(?:="")?(?=\s|>)/.test(sendTag.replace(/\bdisabled:[^\s"]+/g, ""));
  const listMatch = html.match(/data-testid="list-owner-send-problems"[^>]*>([\s\S]*?)<\/ul>/);
  const checklistTexts = listMatch
    ? [...listMatch[1].matchAll(/<li[^>]*>([^<]*)<\/li>/g)].map((m) => decodeHtmlText(m[1].trim()))
    : [];
  return { html, sendDisabled, checklistTexts };
}

describe("OwnerCarForm send checklist (WO #11156)", () => {
  it("five checklist gaps when no photos and no papers; Send disabled", () => {
    const expected = privateOwnerSendToCheckProblems({ photos: [] });
    const { sendDisabled, checklistTexts } = renderOwnerForm();
    expect(checklistTexts).toEqual(expected);
    expect(checklistTexts).toHaveLength(5);
    expect(sendDisabled).toBe(true);
    expect(checklistTexts.some((p) => /registration card/.test(p))).toBe(true);
    expect(checklistTexts.some((p) => /insurance card/.test(p))).toBe(true);
    expect(checklistTexts.some((p) => /inspection certificate/.test(p))).toBe(true);
    expect(checklistTexts.some((p) => /proof of ownership/.test(p))).toBe(true);
    expect(checklistTexts.some((p) => /At least 4 photos/.test(p))).toBe(true);
  });

  it("Send disabled when core fields empty even if photos and papers complete", () => {
    const { sendDisabled, checklistTexts } = renderOwnerForm({
      photos: fourPhotos,
      docs: fullDocs,
    });
    expect(privateOwnerSendToCheckProblems({ photos: fourPhotos, ...fullDocs })).toEqual([]);
    expect(checklistTexts).toEqual([]);
    expect(sendDisabled).toBe(true);
  });

  it("Send enabled when core filled and gate clear; not while pending", () => {
    const clear = renderOwnerForm({
      fields: coreFields,
      photos: fourPhotos,
      docs: fullDocs,
    });
    expect(clear.checklistTexts).toEqual([]);
    expect(clear.sendDisabled).toBe(false);
    expect(fourPhotos.length).toBeGreaterThanOrEqual(MIN_PHOTOS);

    setOwnerCarSavePending(true);
    const pending = renderOwnerForm({
      fields: coreFields,
      photos: fourPhotos,
      docs: fullDocs,
    });
    expect(pending.sendDisabled).toBe(true);
  });

  it("partial photos: checklist names threshold only; Send disabled", () => {
    const problems = privateOwnerSendToCheckProblems({ photos: ["/a", "/b"], ...fullDocs });
    const { sendDisabled, checklistTexts } = renderOwnerForm({
      fields: coreFields,
      photos: ["/a", "/b"],
      docs: fullDocs,
    });
    expect(checklistTexts).toEqual(problems);
    expect(checklistTexts).toHaveLength(1);
    expect(checklistTexts[0]).toMatch(/At least 4 photos/);
    expect(sendDisabled).toBe(true);
  });
});