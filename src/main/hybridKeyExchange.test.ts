import type { AddressInfo } from "node:net";
import tls from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { createKeyIdentity } from "../core/devices/identity";
import { preferHybridKeyExchange } from "./hybridKeyExchange";

// The approved spec for turning on hybrid post-quantum TLS: the default it sets
// still connects on X25519 to a peer without the hybrid, and a TLS library that
// lacks a group keeps its own default instead of failing. That the hybrid is
// chosen is proved in Electron, whose Node side leaves it out of its own
// default; plain Node, which runs these tests, already prefers it.

const before = tls.DEFAULT_ECDH_CURVE;
afterEach(() => {
  tls.DEFAULT_ECDH_CURVE = before;
});

/**
 * A device-link-shaped handshake, its home key on a server that names no
 * curve. Answers the protocol it finished on and the client's key exchange
 * group, which Node names only for a classic group, never for the hybrid.
 */
async function handshake(
  clientCurve?: string,
): Promise<{ protocol: string | null; group: string | undefined }> {
  const home = createKeyIdentity("test home");
  const device = createKeyIdentity("test device");
  const server = tls.createServer(
    {
      key: home.key,
      cert: home.cert,
      requestCert: true,
      rejectUnauthorized: false,
      minVersion: "TLSv1.3",
    },
    (socket) => socket.end(),
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    return await new Promise((resolve, reject) => {
      const socket = tls.connect(
        {
          host: "127.0.0.1",
          port: (server.address() as AddressInfo).port,
          key: device.key,
          cert: device.cert,
          rejectUnauthorized: false,
          minVersion: "TLSv1.3",
          ...(clientCurve ? { ecdhCurve: clientCurve } : {}),
        },
        () => {
          const info = socket.getEphemeralKeyInfo();
          const protocol = socket.getProtocol();
          socket.end();
          resolve({ protocol, group: info && "name" in info ? info.name : undefined });
        },
      );
      socket.on("error", reject);
    });
  } finally {
    server.close();
  }
}

describe("the hybrid post-quantum key exchange default", () => {
  it("keeps the TLS library's own default when it does not know a group", async () => {
    expect(preferHybridKeyExchange("X25519MLKEM9999:X25519")).toBe(false);
    expect(tls.DEFAULT_ECDH_CURVE).toBe(before);
    expect((await handshake()).protocol).toBe("TLSv1.3");
  });

  it("still connects on X25519 to a peer that offers only X25519", async () => {
    expect(preferHybridKeyExchange()).toBe(true);
    expect(tls.DEFAULT_ECDH_CURVE).toBe("X25519MLKEM768:X25519:P-256:P-384");
    expect(await handshake("X25519")).toEqual({ protocol: "TLSv1.3", group: "X25519" });
  });
});
