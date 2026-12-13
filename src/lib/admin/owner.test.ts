import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isOwnerEmail, ownerAccess, signedInWithPassword } from "./owner";

const pw = [{ method: "password", timestamp: 1 }];

describe("owner-only dashboard", () => {
  it("allows only the owner email, case-insensitive", () => {
    expect(isOwnerEmail("yadavamarish11@gmail.com")).toBe(true);
    expect(isOwnerEmail(" YadavAmarish11@Gmail.com ")).toBe(true);
    expect(isOwnerEmail("someone@gmail.com")).toBe(false);
    expect(isOwnerEmail("yadavamarish11@gmail.com.evil.com")).toBe(false);
    expect(isOwnerEmail(null)).toBe(false);
  });
  it("requires a password login", () => {
    expect(signedInWithPassword({ amr: pw })).toBe(true);
    expect(signedInWithPassword({ amr: ["password"] })).toBe(true);
    expect(signedInWithPassword({ amr: [{ method: "otp" }] })).toBe(false);
    expect(signedInWithPassword({ amr: [{ method: "oauth" }] })).toBe(false);
    expect(signedInWithPassword({})).toBe(false);
  });
  it("needs both owner email and password", () => {
    expect(ownerAccess({ email: "yadavamarish11@gmail.com", amr: pw }).ok).toBe(true);
    expect(ownerAccess({ email: "yadavamarish11@gmail.com", amr: [{ method: "otp" }] }).ok).toBe(
      false,
    );
    expect(ownerAccess({ email: "other@gmail.com", amr: pw }).ok).toBe(false);
  });
  it("server no longer grants access through the allowlist or first signup", async () => {
    const server = readFileSync(new URL("./admin.server.ts", import.meta.url), "utf8");
    const fns = readFileSync(new URL("./admin.functions.ts", import.meta.url), "utf8");
    const auth = readFileSync(new URL("../../routes/auth.tsx", import.meta.url), "utf8");
    expect(server).not.toContain("First admin bootstrap");
    expect(fns).toContain("ownerAccess(claims)");
    expect(auth).not.toContain("signUp(");
    expect(auth).toContain("signInWithPassword");
  });
});
