/**
 * Production CSRF-bearing request helpers used by auth / portal pages.
 * Extracted so the same path the UI calls can be executed under a stubbed
 * fetch (prove X-CSRF-Token is actually sent) without importing .tsx in vitest.
 * Behaviour-identical to the former inlined fetch options on each page.
 */
import { getCsrfToken } from "./queryClient";

/** Login.tsx + BusinessLogin.tsx — POST /api/auth/email-login */
export async function postEmailLogin(email: string, password: string): Promise<Response> {
  return fetch("/api/auth/email-login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrfToken() ?? "" },
    body: JSON.stringify({ email, password }),
    credentials: "include",
  });
}

/** Signup.tsx — POST /api/auth/signup */
export async function postSignup(body: {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone: string;
  termsAccepted: boolean;
  wantsToDrive: boolean;
  privacyAccepted: boolean;
}): Promise<Response> {
  return fetch("/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrfToken() ?? "" },
    body: JSON.stringify(body),
    credentials: "include",
  });
}

/** ForgotPassword.tsx — POST auth reset doors (JSON body + CSRF) */
export async function postAuthJson(path: string, body: unknown): Promise<any> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrfToken() ?? "" },
    body: JSON.stringify(body),
    credentials: "include",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Request failed");
  return data;
}

/** ResetPassword.tsx — POST /api/auth/reset-password */
export async function postResetPassword(token: string, newPassword: string): Promise<Response> {
  return fetch("/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrfToken() ?? "" },
    body: JSON.stringify({ token, newPassword }),
    credentials: "include",
  });
}

/** Profile.tsx — POST /api/auth/logout (CSRF only; no Content-Type) */
export async function postLogout(): Promise<Response> {
  return fetch("/api/auth/logout", {
    method: "POST",
    headers: { "X-CSRF-Token": getCsrfToken() ?? "" },
    credentials: "include",
  });
}

/** TestLogin.tsx — POST /api/auth/test-login */
export async function postTestLogin(email: string, password: string): Promise<Response> {
  return fetch("/api/auth/test-login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrfToken() ?? "" },
    body: JSON.stringify({ email, password }),
    credentials: "include",
  });
}

/** RecipientApprovalPage.tsx + JoinOrganization.tsx — method + optional JSON body */
export async function csrfApiCall<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrfToken() ?? "" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
  return data as T;
}
