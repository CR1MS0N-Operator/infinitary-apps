import { describe, expect, it } from "vitest";
import { addressKind, isPublicAddress, literalAddress, neverReachable } from "./addresses";

/**
 * Which addresses a task browser may connect to on the internet: public
 * ones, and nothing on this Mac, a private network or a reserved range,
 * however the address is written.
 */
describe("public addresses", () => {
  it("lets public IPv4 and IPv6 addresses through", () => {
    for (const address of [
      "93.184.215.14",
      "8.8.8.8",
      "1.1.1.1",
      "172.32.0.1",
      "100.128.0.1",
      "2606:2800:21f:cb07:6820:80da:af6b:8b2c",
      "2a00:1450:4001:82a::200e",
      "::ffff:93.184.215.14",
      "64:ff9b::808:808",
    ]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it("refuses this Mac, private networks, links and every reserved range", () => {
    for (const address of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "127.0.0.1",
      "127.8.9.10",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.8",
      "192.0.2.1",
      "192.88.99.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.7",
      "203.0.113.9",
      "224.0.0.251",
      "239.255.255.250",
      "255.255.255.255",
      "::",
      "::1",
      "fe80::1",
      "fe80::1%en0",
      "fc00::1",
      "fd12:3456:789a::1",
      "ff02::1",
      "2001:db8::1",
      "2001::1",
      "2002:c0a8:101::1",
      "3fff::1",
      "100::1",
      "::ffff:10.0.0.1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "64:ff9b::a00:1",
      "64:ff9b:1::1",
      "::10.0.0.1",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it("is not an address at all for a name", () => {
    expect(isPublicAddress("example.com")).toBe(false);
    expect(isPublicAddress("")).toBe(false);
  });

  it("reads the address a URL writes out, and nothing for a name", () => {
    expect(literalAddress("10.0.0.1")).toBe("10.0.0.1");
    expect(literalAddress("[::1]")).toBe("::1");
    expect(literalAddress("[fe80::1]")).toBe("fe80::1");
    expect(literalAddress("example.com")).toBeUndefined();
    // URL writes every other form of an IPv4 address in dotted decimal.
    expect(literalAddress(new URL("http://0x7f.1/").hostname)).toBe("127.0.0.1");
    expect(literalAddress(new URL("http://2130706433/").hostname)).toBe("127.0.0.1");
  });

  // INF-3116: a refusal names each answer's kind, so a crewmate on a VPN
  // reads that its site is on a private network, not on this computer.
  it("names each address's kind: this computer, a private network, or reserved", () => {
    const kinds = (addresses: string[]): string[] => addresses.map(addressKind);
    expect(kinds(["93.184.215.14", "2606:4700:10::6814:2011", "64:ff9b::808:808"])).toEqual([
      "public",
      "public",
      "public",
    ]);
    expect(kinds(["127.0.0.1", "127.8.9.10", "::1", "::ffff:127.0.0.1"])).toEqual([
      "this-computer",
      "this-computer",
      "this-computer",
      "this-computer",
    ]);
    // Office, home and VPN networks, Tailscale-style addresses included.
    expect(
      kinds([
        "10.20.30.40",
        "172.16.0.1",
        "192.168.1.1",
        "100.101.102.103",
        "fd12:3456:789a::1",
        "::ffff:10.0.0.1",
        "64:ff9b::a00:1",
      ]),
    ).toEqual(["private", "private", "private", "private", "private", "private", "private"]);
    // A DNS filter's 0.0.0.0, a proxy app's 198.18.x.x, links and multicast.
    expect(
      kinds(["0.0.0.0", "198.18.0.42", "169.254.169.254", "224.0.0.251", "::", "fe80::1"]),
    ).toEqual(["reserved", "reserved", "reserved", "reserved", "reserved", "reserved"]);
  });

  // INF-9453, part 3: Azure's 168.63.129.16 is on the never-reach list and
  // must not be classified public in any form.
  it("refuses Azure's 168.63.129.16 and its IPv4-mapped and NAT64 forms", () => {
    for (const address of [
      "168.63.129.16",
      "::ffff:168.63.129.16",
      "::ffff:a83f:8110",
      "64:ff9b::168.63.129.16",
      "64:ff9b::a83f:8110",
    ]) {
      expect(neverReachable(address), address).toBe(true);
      expect(isPublicAddress(address), address).toBe(false);
      expect(addressKind(address), address).toBe("reserved");
    }
  });

  // INF-9453, part 3 (formal verification): no address on the never-reach list
  // is classified public.
  it("never classifies any never-reach address as public across seeded IPv4, mapped, NAT64 and IPv6 cases", () => {
    const seed = 0x5e3d9453;
    let state = seed >>> 0;
    const nextU32 = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (t ^ (t >>> 14)) >>> 0;
    };
    const nextBigInt = (bits: number): bigint => {
      let value = 0n;
      let left = bits;
      while (left > 0) {
        const take = Math.min(32, left);
        const chunk = BigInt(nextU32() >>> (32 - take));
        value = (value << BigInt(take)) | chunk;
        left -= take;
      }
      return value;
    };
    const formatV4 = (n: number): string =>
      [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
    const formatV4Hex = (n: number): string =>
      `${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
    const formatV6Full = (n: bigint): string => {
      const groups: string[] = [];
      for (let i = 7; i >= 0; i -= 1) {
        groups.push(Number((n >> BigInt(i * 16)) & 0xffffn).toString(16));
      }
      return groups.join(":");
    };
    const v4Representations = (n: number, pick: number): string => {
      const dotted = formatV4(n);
      const hex = formatV4Hex(n);
      switch (pick % 6) {
        case 0:
          return dotted;
        case 1:
          return `::ffff:${dotted}`;
        case 2:
          return `::ffff:${hex}`;
        case 3:
          return `64:ff9b::${dotted}`;
        case 4:
          return `64:ff9b::${hex}`;
        default:
          return `::FFFF:${hex.toUpperCase()}`;
      }
    };

    const ipv4NeverRanges: readonly [number, number][] = [
      [0x00000000, 8],
      [0x7f000000, 8],
      [0xa9fe0000, 16],
      [0xe0000000, 3],
      [0x646464c8, 32], // 100.100.100.200
      [0xa83f8110, 32], // 168.63.129.16
    ];
    const ipv6NeverRanges: readonly [bigint, number][] = [
      [0n, 128],
      [1n, 128],
      [0xfe80n << 112n, 10],
      [0xff00n << 112n, 8],
      [(0xfd00n << 112n) | (0x0ec2n << 96n) | 0x0254n, 128],
      [(0xfd20n << 112n) | (0x00cen << 96n) | 0x0254n, 128],
    ];

    const cases = Number(process.env.INFINITARY_FV_CASES ?? 2000);
    for (let i = 0; i < cases; i += 1) {
      const bucket = i % 4;
      let address: string;
      if (bucket === 0) {
        const range = ipv4NeverRanges[nextU32() % ipv4NeverRanges.length];
        if (!range) continue;
        const [base, prefix] = range;
        const hostBits = 32 - prefix;
        const offset =
          hostBits === 0
            ? 0
            : i % 16 === 0
              ? 0
              : i % 16 === 4
                ? ((1 << hostBits) - 1) >>> 0
                : Number(nextBigInt(hostBits));
        address = v4Representations((base + offset) >>> 0, nextU32());
      } else if (bucket === 1) {
        const range = ipv6NeverRanges[nextU32() % ipv6NeverRanges.length];
        if (!range) continue;
        const [base, prefix] = range;
        const hostBits = 128 - prefix;
        const offset = hostBits === 0 ? 0n : nextBigInt(hostBits);
        address = formatV6Full(base | offset);
      } else if (bucket === 2) {
        address = v4Representations(nextU32(), nextU32());
      } else {
        address = formatV6Full(nextBigInt(128));
      }

      if (neverReachable(address)) {
        expect(isPublicAddress(address), address).toBe(false);
        expect(addressKind(address), address).not.toBe("public");
      }
    }
  });
});
