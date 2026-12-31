import crypto from 'node:crypto';

// RFC 8410 / PKCS#8 DER prefix for a raw 32-byte X25519 private key.
const PKCS8_X25519_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const RAW_KEY_BYTES = 32;

/**
 * Clamp a 32-byte X25519 private key scalar per RFC 7748 / WireGuard spec.
 * OpenSSL already performs clamping during scalar multiplication, and storing
 * canonical clamped keys matches `wg genkey` output format.
 */
function clampX25519Scalar(buf) {
  const out = Buffer.from(buf);
  out[0] &= 248;
  out[31] &= 127;
  out[31] |= 64;
  return out;
}

/**
 * Validate that a string is a canonical base64 encoding of exactly 32 bytes.
 */
export function isValidWgKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length !== 44) return false;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) return false;
  const decoded = Buffer.from(trimmed, 'base64');
  return decoded.length === RAW_KEY_BYTES && decoded.toString('base64') === trimmed;
}

/**
 * Derive a WireGuard Curve25519/X25519 public key (base64) from a private key (base64).
 */
export function derivePublicKey(privateKeyBase64) {
  if (!isValidWgKey(privateKeyBase64)) {
    throw new Error('Invalid WireGuard private key: expected canonical 32-byte base64 string');
  }
  const rawPriv = Buffer.from(privateKeyBase64.trim(), 'base64');
  const pkcs8 = Buffer.concat([PKCS8_X25519_PREFIX, rawPriv]);
  const privKeyObj = crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  const spki = crypto.createPublicKey(privKeyObj).export({ format: 'der', type: 'spki' });
  return spki.subarray(-RAW_KEY_BYTES).toString('base64');
}

/**
 * Generate a fresh WireGuard X25519 key pair encoded as canonical 44-char base64 strings.
 */
export function generateKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
  const privDer = privateKey.export({ format: 'der', type: 'pkcs8' });
  const pubDer = publicKey.export({ format: 'der', type: 'spki' });
  const clampedPriv = clampX25519Scalar(privDer.subarray(-RAW_KEY_BYTES));
  return {
    privateKey: clampedPriv.toString('base64'),
    publicKey: pubDer.subarray(-RAW_KEY_BYTES).toString('base64'),
  };
}

/**
 * Generate a fresh 256-bit WireGuard PresharedKey encoded as canonical 44-char base64.
 */
export function generatePresharedKey() {
  return crypto.randomBytes(RAW_KEY_BYTES).toString('base64');
}
