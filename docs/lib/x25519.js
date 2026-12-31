/**
 * Pure-JS RFC 7748 Curve25519 / X25519 key generation & derivation for browsers.
 * Zero external dependencies. Keys are generated locally using Web Crypto CSPRNG
 * and never leave the user's browser.
 */

const P = (1n << 255n) - 19n;
const A24 = 121665n;
const BASEPOINT_U = new Uint8Array(32);
BASEPOINT_U[0] = 9;

function mod(x) {
  const r = x % P;
  return r >= 0n ? r : r + P;
}

function modPow(base, exp) {
  let result = 1n;
  let b = mod(base);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return result;
}

function modInv(x) {
  return modPow(x, P - 2n);
}

function decodeLittleEndian(bytes) {
  let value = 0n;
  for (let i = 0; i < 32; i++) {
    value += BigInt(bytes[i]) << BigInt(8 * i);
  }
  return value;
}

function encodeLittleEndian(value) {
  const out = new Uint8Array(32);
  let v = mod(value);
  for (let i = 0; i < 32; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function clampScalar(bytes) {
  const k = new Uint8Array(bytes);
  k[0] &= 248;
  k[31] &= 127;
  k[31] |= 64;
  return k;
}

function cswap(swap, x, y) {
  return swap ? [y, x] : [x, y];
}

export function x25519(scalarBytes, uCoordBytes) {
  const k = decodeLittleEndian(clampScalar(scalarBytes));
  const uBytes = new Uint8Array(uCoordBytes);
  uBytes[31] &= 127;
  const x1 = decodeLittleEndian(uBytes) % P;

  let x2 = 1n;
  let z2 = 0n;
  let x3 = x1;
  let z3 = 1n;
  let swap = 0n;

  for (let t = 254n; t >= 0n; t--) {
    const kt = (k >> t) & 1n;
    swap ^= kt;
    [x2, x3] = cswap(swap, x2, x3);
    [z2, z3] = cswap(swap, z2, z3);
    swap = kt;

    const A = mod(x2 + z2);
    const AA = mod(A * A);
    const B = mod(x2 - z2);
    const BB = mod(B * B);
    const E = mod(AA - BB);
    const C = mod(x3 + z3);
    const D = mod(x3 - z3);
    const DA = mod(D * A);
    const CB = mod(C * B);
    const sum = DA + CB;
    const diff = DA - CB;

    x3 = mod(sum * sum);
    z3 = mod(x1 * mod(diff * diff));
    x2 = mod(AA * BB);
    z2 = mod(E * mod(AA + mod(A24 * E)));
  }

  [x2, x3] = cswap(swap, x2, x3);
  [z2, z3] = cswap(swap, z2, z3);

  return encodeLittleEndian(mod(x2 * modInv(z2)));
}

export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function isValidWgKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length !== 44 || !/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) return false;
  try {
    const bytes = base64ToBytes(trimmed);
    return bytes.length === 32 && bytesToBase64(bytes) === trimmed;
  } catch {
    return false;
  }
}

export function derivePublicKey(privateKeyBase64) {
  if (!isValidWgKey(privateKeyBase64)) {
    throw new Error('Invalid WireGuard private key: expected canonical 32-byte base64 string');
  }
  const privBytes = base64ToBytes(privateKeyBase64.trim());
  const pubBytes = x25519(privBytes, BASEPOINT_U);
  return bytesToBase64(pubBytes);
}

export function generateKeyPair() {
  const raw = new Uint8Array(32);
  globalThis.crypto.getRandomValues(raw);
  const privBytes = clampScalar(raw);
  const pubBytes = x25519(privBytes, BASEPOINT_U);
  return {
    privateKey: bytesToBase64(privBytes),
    publicKey: bytesToBase64(pubBytes),
  };
}

export function generatePresharedKey() {
  const raw = new Uint8Array(32);
  globalThis.crypto.getRandomValues(raw);
  return bytesToBase64(raw);
}
