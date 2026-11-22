/**
 * 🛡️ @cmsmu/core — Incoming Webhook Signature & Replay Verifier
 *
 * Mendukung:
 * - Constant-Time Comparison (`timingSafeEqualString`) untuk mencegah Timing Attack.
 * - Replay Attack Protection (validasi `X-CMSMu-Timestamp` maksimal deviasi 300 detik / 5 menit).
 * - Multi-provider: `cmsmu`, `github` (X-Hub-Signature-256), `xendit` (x-callback-token), `midtrans` (SHA-512 signature_key).
 */

export type WebhookProviderType = "cmsmu" | "github" | "xendit" | "midtrans";

export interface IncomingWebhookVerificationInput {
  provider: WebhookProviderType;
  rawBody: string;
  secret: string;
  headers: Record<string, string | undefined>;
  nowEpochSeconds?: number;
  maxSkewSeconds?: number;
}

export interface IncomingWebhookVerificationResult {
  valid: boolean;
  reason?: string;
  code?:
    | "ERR_MISSING_SIGNATURE"
    | "ERR_REPLAY_TIMESTAMP_EXPIRED"
    | "ERR_INVALID_SIGNATURE"
    | "ERR_INVALID_JSON_BODY";
}

function bufferToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return bufferToHex(sig);
}

async function sha512Hex(message: string): Promise<string> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-512", enc.encode(message));
  return bufferToHex(digest);
}

/**
 * Perbandingan dua string dalam waktu konstan (Anti-Timing Attack).
 * Menggunakan `crypto.subtle.timingSafeEqual` jika tersedia di runtime (Cloudflare Workers / Node 20+),
 * atau bitwise XOR loop berdurasi tetap bila tidak tersedia.
 */
export function timingSafeEqualString(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);

  if (bufA.byteLength !== bufB.byteLength) {
    // Tetap jalankan operasi XOR dummy agar waktu eksekusi tidak membocorkan informasi konten
    let dummy = 1;
    for (let i = 0; i < bufA.byteLength; i++) {
      dummy |= bufA[i] ^ (bufB[i % Math.max(1, bufB.byteLength)] || 0);
    }
    return dummy === 0;
  }

  const subtleAny = crypto.subtle as any;
  if (typeof subtleAny?.timingSafeEqual === "function") {
    return Boolean(subtleAny.timingSafeEqual(bufA, bufB));
  }

  let diff = 0;
  for (let i = 0; i < bufA.byteLength; i++) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

function getHeaderCaseInsensitive(
  headers: Record<string, string | undefined>,
  targetName: string
): string | undefined {
  const lower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

/**
 * Memverifikasi keaslian dan kesegaran (anti-replay) request Incoming Webhook.
 */
export async function verifyIncomingWebhook(
  input: IncomingWebhookVerificationInput
): Promise<IncomingWebhookVerificationResult> {
  const {
    provider,
    rawBody,
    secret,
    headers,
    nowEpochSeconds = Math.floor(Date.now() / 1000),
    maxSkewSeconds = 300,
  } = input;

  if (!secret) {
    return {
      valid: false,
      code: "ERR_MISSING_SIGNATURE",
      reason: "Webhook secret is not configured.",
    };
  }

  // 1. Provider: CMSMu Standard (X-CMSMu-Signature + X-CMSMu-Timestamp)
  if (provider === "cmsmu") {
    const sigHeader = getHeaderCaseInsensitive(headers, "x-cmsmu-signature");
    const tsHeader = getHeaderCaseInsensitive(headers, "x-cmsmu-timestamp");

    if (!sigHeader || !tsHeader) {
      return {
        valid: false,
        code: "ERR_MISSING_SIGNATURE",
        reason: "Missing X-CMSMu-Signature or X-CMSMu-Timestamp header.",
      };
    }

    const tsNum = Number(tsHeader);
    if (
      !Number.isFinite(tsNum) ||
      Math.abs(nowEpochSeconds - tsNum) > maxSkewSeconds
    ) {
      return {
        valid: false,
        code: "ERR_REPLAY_TIMESTAMP_EXPIRED",
        reason: `Timestamp deviation exceeds maximum allowed window (${maxSkewSeconds}s).`,
      };
    }

    const expectedHex = await hmacSha256Hex(secret, `${tsHeader}.${rawBody}`);
    const expectedSig = `sha256=${expectedHex}`;

    if (!timingSafeEqualString(sigHeader.trim(), expectedSig)) {
      return {
        valid: false,
        code: "ERR_INVALID_SIGNATURE",
        reason: "HMAC-SHA256 signature mismatch.",
      };
    }

    return { valid: true };
  }

  // 2. Provider: GitHub (X-Hub-Signature-256: sha256=<hex>)
  if (provider === "github") {
    const sigHeader = getHeaderCaseInsensitive(headers, "x-hub-signature-256");
    if (!sigHeader) {
      return {
        valid: false,
        code: "ERR_MISSING_SIGNATURE",
        reason: "Missing X-Hub-Signature-256 header.",
      };
    }
    const expectedHex = await hmacSha256Hex(secret, rawBody);
    const expectedSig = `sha256=${expectedHex}`;
    if (!timingSafeEqualString(sigHeader.trim(), expectedSig)) {
      return {
        valid: false,
        code: "ERR_INVALID_SIGNATURE",
        reason: "GitHub HMAC-SHA256 signature mismatch.",
      };
    }
    return { valid: true };
  }

  // 3. Provider: Xendit (x-callback-token)
  if (provider === "xendit") {
    const tokenHeader = getHeaderCaseInsensitive(headers, "x-callback-token");
    if (!tokenHeader) {
      return {
        valid: false,
        code: "ERR_MISSING_SIGNATURE",
        reason: "Missing x-callback-token header.",
      };
    }
    if (!timingSafeEqualString(tokenHeader.trim(), secret)) {
      return {
        valid: false,
        code: "ERR_INVALID_SIGNATURE",
        reason: "Xendit callback token mismatch.",
      };
    }
    return { valid: true };
  }

  // 4. Provider: Midtrans (SHA-512 atas order_id + status_code + gross_amount + ServerKey)
  if (provider === "midtrans") {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return {
        valid: false,
        code: "ERR_INVALID_JSON_BODY",
        reason: "Invalid JSON body for Midtrans webhook.",
      };
    }

    const orderId = String(parsed.order_id || "");
    const statusCode = String(parsed.status_code || "");
    const grossAmount = String(parsed.gross_amount || "");
    const signatureKey = String(parsed.signature_key || "");

    if (!orderId || !statusCode || !grossAmount || !signatureKey) {
      return {
        valid: false,
        code: "ERR_MISSING_SIGNATURE",
        reason: "Missing order_id, status_code, gross_amount, or signature_key in Midtrans payload.",
      };
    }

    const expectedHex = await sha512Hex(
      `${orderId}${statusCode}${grossAmount}${secret}`
    );
    if (!timingSafeEqualString(signatureKey.toLowerCase(), expectedHex.toLowerCase())) {
      return {
        valid: false,
        code: "ERR_INVALID_SIGNATURE",
        reason: "Midtrans SHA-512 signature_key mismatch.",
      };
    }
    return { valid: true };
  }

  return {
    valid: false,
    code: "ERR_MISSING_SIGNATURE",
    reason: `Unsupported webhook provider "${provider}".`,
  };
}
