/**
 * 🔐 @cmsmu/core — Webhook HMAC Signer & SSRF Guard
 *
 * Menggunakan Web Crypto API standar (`crypto.subtle`) yang kompatibel 100%
 * dengan Cloudflare Workers, Node.js v20+, dan Bun.
 */

export interface SignedWebhookHeaders {
  "Content-Type": "application/json";
  "X-CMSMu-Signature": string;
  "X-CMSMu-Timestamp": string;
  "X-CMSMu-Event": string;
}

function bufferToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Menghasilkan HMAC-SHA256 atau HMAC-SHA512 hex digest menggunakan Web Crypto API.
 */
export async function computeHmacHex(
  secret: string,
  message: string,
  algorithm: "SHA-256" | "SHA-512" = "SHA-256"
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: algorithm },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return bufferToHex(sig);
}

/**
 * Menghasilkan SHA-512 hex digest murni (misal untuk Midtrans signature_key = SHA512(order_id+status_code+gross_amount+ServerKey)).
 */
export async function computeSha512Hex(input: string): Promise<string> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-512", enc.encode(input));
  return bufferToHex(digest);
}

/**
 * Membentuk header pengiriman webhook outgoing beserta tanda tangan `X-CMSMu-Signature: sha256=<hex>`.
 * Payload yang ditandatangani adalah `${timestamp}.${rawBody}` untuk mencegah Replay Attack.
 */
export async function signOutgoingWebhookPayload(
  rawBody: string,
  secret: string,
  event: string,
  timestampSec = Math.floor(Date.now() / 1000)
): Promise<SignedWebhookHeaders> {
  const tsStr = String(timestampSec);
  const signingInput = `${tsStr}.${rawBody}`;
  const hmacHex = await computeHmacHex(
    secret || "cmsmu-default-webhook-secret",
    signingInput,
    "SHA-256"
  );

  return {
    "Content-Type": "application/json",
    "X-CMSMu-Signature": `sha256=${hmacHex}`,
    "X-CMSMu-Timestamp": tsStr,
    "X-CMSMu-Event": event,
  };
}

/**
 * Proteksi SSRF (Server-Side Request Forgery) — TASK-09:
 * Memblokir pengiriman webhook outgoing ke alamat loopback, jaringan privat RFC1918,
 * link-local metadata cloud (`169.254.169.254`), dan skema non-HTTP(S).
 */
export function assertSafeWebhookTargetUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`[ERR_WEBHOOK_INVALID_URL] Invalid webhook URL "${rawUrl}".`);
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(
      `[ERR_WEBHOOK_SSRF_BLOCKED] Unsupported protocol "${parsed.protocol}". Only http/https allowed.`
    );
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::" ||
    host === "::1" ||
    host === "0:0:0:0:0:0:0:0" ||
    host === "0:0:0:0:0:0:0:1" ||
    host === "0.0.0.0" ||
    host.startsWith("fe80:") ||
    host.startsWith("::ffff:") ||
    /^f[cd][0-9a-f]{2}:/i.test(host) ||
    /^0{0,4}:0{0,4}:0{0,4}:0{0,4}:0{0,4}:ffff:/i.test(host)
  ) {
    throw new Error(
      `[ERR_WEBHOOK_SSRF_BLOCKED] Target host "${parsed.hostname}" is a forbidden local/loopback address.`
    );
  }

  // Cek IPv4 literal
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [, aStr, bStr] = ipv4Match;
    const a = Number(aStr);
    const b = Number(bStr);

    const isLoopback = a === 127;
    const isZero = a === 0;
    const isPrivate10 = a === 10;
    const isPrivate172 = a === 172 && b >= 16 && b <= 31;
    const isPrivate192 = a === 192 && b === 168;
    const isLinkLocalOrMetadata = a === 169 && b === 254;
    const isCgnat = a === 100 && b >= 64 && b <= 127;

    if (
      isLoopback ||
      isZero ||
      isPrivate10 ||
      isPrivate172 ||
      isPrivate192 ||
      isLinkLocalOrMetadata ||
      isCgnat
    ) {
      throw new Error(
        `[ERR_WEBHOOK_SSRF_BLOCKED] Target IPv4 "${host}" is a private, loopback, or cloud metadata address.`
      );
    }
  }

  return parsed;
}
