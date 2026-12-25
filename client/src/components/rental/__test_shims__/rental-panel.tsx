import type { ReactNode } from "react";

export function PhotoPicker({ children }: { children: ReactNode }) {
  return children;
}

export const pathOf = (u: string) => new URL(u, "https://test.local").pathname;

export async function uploadTarget() {
  return { method: "PUT" as const, url: "https://test.local/upload" };
}

export function Handover() {
  return null;
}