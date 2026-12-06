import { describe, expect, it } from "vitest";
import { hostNameIn, readProjectSshHosts, sshHostName } from "./sshHostName";

/**
 * The host an SSH host alias names, read from `ssh -G`'s output (an alias
 * naming GitHub makes its project GitHub, docs/forge.md "An SSH host alias").
 * The fixtures are the first lines OpenSSH 10 printed for a config holding
 * `Host gh-work` / `HostName github.com` / `User git`, for that alias and for
 * a host the config does not name.
 */
describe("hostNameIn", () => {
  it("reads the host the alias names", () => {
    const printed = "host gh-work\nuser git\nhostname github.com\nport 22\naddressfamily any\n";
    expect(hostNameIn(printed)).toBe("github.com");
  });

  it("reads a host the config does not name as itself", () => {
    const printed = "host plain.example\nuser me\nhostname plain.example\nport 22\n";
    expect(hostNameIn(printed)).toBe("plain.example");
  });

  it("reads nothing from output with no hostname line", () => {
    expect(hostNameIn("")).toBeUndefined();
  });
});

/**
 * An alias ssh cannot read keeps the forge its project is already stamped
 * with, so the core's readings still agree with that stamp (nothing is
 * stamped back, docs/forge.md). `gh~work` is refused before ssh runs, which
 * stands for any read that fails or times out.
 */
describe("readProjectSshHosts", () => {
  it("keeps a stamped project's forge host when its alias cannot be read", async () => {
    await readProjectSshHosts([
      {
        origin: "git@gh~work:octocat/Hello-World.git",
        host: { kind: "github", name: "github.com" },
      },
      { origin: "git@box~two:me/notes.git", host: { kind: "git", name: "box~two" } },
    ]);
    expect(sshHostName("gh~work")).toBe("github.com");
    expect(sshHostName("box~two")).toBeUndefined();
  });
});
