import tls from "node:tls";

/**
 * The key exchange groups every TLS connection of this process offers and
 * accepts, best first: the hybrid of X25519 and ML-KEM-768, so traffic
 * recorded today stays closed unless both halves break, then X25519 and the
 * two NIST curves Electron's Node side offered before, so a peer without the
 * hybrid still connects as it did. Electron's Node side (BoringSSL) leaves the
 * hybrid out of its own default; plain Node and Chromium already lead with it.
 */
const HYBRID_KEY_EXCHANGE_GROUPS = "X25519MLKEM768:X25519:P-256:P-384";

/**
 * Makes `groups` the default for every TLS context made afterwards, in this
 * process: the device link's listener and dials and every outbound HTTPS call,
 * none of which names a curve of its own. Call it before any TLS use, since a
 * context reads the default when it is made. A TLS library that does not know
 * one of the groups refuses a context with them; then the default it had stays,
 * so the process keeps connecting rather than failing every handshake.
 */
export function preferHybridKeyExchange(groups: string = HYBRID_KEY_EXCHANGE_GROUPS): boolean {
  try {
    tls.createSecureContext({ ecdhCurve: groups });
  } catch {
    return false;
  }
  tls.DEFAULT_ECDH_CURVE = groups;
  return true;
}
