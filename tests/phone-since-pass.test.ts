import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sinceDiff } from "../scripts/affected-phone";
import { AFFECTED_REQUEST_TITLE, lastPass, type PhoneRun } from "../scripts/phone-last-pass";

// Fix 4 of the daily velocity review, the captain's "After a pass, let a phone request find its last pass itself and
// compare words and test edits only since that pass".

// The phone's message lines a diff adds or removes, by the message each names.
const messages = (diff: string) =>
  [
    ...new Set(
      diff
        .split("\n")
        .filter((line) => /^[+-][^+-]/.test(line))
        .map((line) => /`(\w+)`\(|^[+-]\s*"(\w+)"/.exec(line))
        .map((found) => found?.[1] ?? found?.[2]),
    ),
  ].sort();

describe("the words a phone request reads after a pass", () => {
  // Request 46991078644 on the App Store link branch named its last pass, 9f74931a, the version request 46974709317
  // passed. Both versions sit on the same merge point with main. The fixture keeps the two words files' whole-change
  // diff from that merge point and the change's own edit at each version, read by git as the chooser reads them.
  const fixture = JSON.parse(
    readFileSync("tests/fixtures/phone-changes/app-store-link-since-pass.json", "utf8"),
  ) as {
    changeDiff: string;
    passEdit: string;
    nowEdit: string;
  };

  it("drops a message the pass already proved and keeps each one added since", () => {
    // Before the pass the change added phoneSettingsAppStore, which the phone's Settings reads, and
    // settingsDevicesPanelPhoneAppStore; after it, six more desktop panel messages.
    expect(messages(fixture.changeDiff)).toEqual([
      "phoneSettingsAppStore",
      "settingsDevicesPanelPhoneAppScan",
      "settingsDevicesPanelPhoneAppStore",
      "settingsDevicesPanelPhoneHaveApp",
      "settingsDevicesPanelPhoneStepApp",
      "settingsDevicesPanelPhoneStepPair",
      "settingsDevicesPanelPhoneSteps",
      "settingsDevicesPhoneAppCodeLabel",
    ]);
    // settingsDevicesPanelPhoneAppStore shares a hunk with the newer AppScan and HaveApp lines, so it stays.
    expect(messages(sinceDiff(fixture.changeDiff, fixture.passEdit, fixture.nowEdit))).toEqual([
      "settingsDevicesPanelPhoneAppScan",
      "settingsDevicesPanelPhoneAppStore",
      "settingsDevicesPanelPhoneHaveApp",
      "settingsDevicesPanelPhoneStepApp",
      "settingsDevicesPanelPhoneStepPair",
      "settingsDevicesPanelPhoneSteps",
      "settingsDevicesPhoneAppCodeLabel",
    ]);
  });

  it("reads the whole change when the pass edited nothing these files hold", () => {
    expect(sinceDiff(fixture.changeDiff, "", fixture.nowEdit)).toBe(fixture.changeDiff);
  });
});

describe("a phone request finding its last pass", () => {
  // The App Store link branch's requests: 46954934129 passed at cd83e3cc, 46974709317 at 9f74931a, 46991048859 failed
  // and 46991078644 passed at 30cb6fda, and 47020608648 is the request now running.
  const run = (
    id: number,
    sha: string,
    conclusion: string | null,
    title = AFFECTED_REQUEST_TITLE,
  ): PhoneRun => ({
    id,
    head_sha: sha,
    display_title: title,
    status: conclusion ? "completed" : "in_progress",
    conclusion,
  });
  const runs = [
    run(47020608648, "c1e1f0f040dcbfc34d07019786d34b313f3ca604", null),
    run(46991078644, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "success"),
    run(46991048859, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "failure"),
    run(46974709317, "9f74931a814210031e75483074bfb30113b22f1d", "success"),
    run(46954934129, "cd83e3cc4d83e138ffd49e1c47c17b6d858bdd1c", "success"),
  ];

  it("takes the newest affected request that passed before it", () => {
    expect(lastPass(runs, 47020608648)).toEqual({
      commit: "30cb6fda0c11c28207e3beb90cedfb5760a757f8",
      run: 46991078644,
    });
    // A full rerun of the 3:03 PM request finds the pass its first attempt found, never itself.
    expect(lastPass(runs, 46991078644)).toEqual({
      commit: "9f74931a814210031e75483074bfb30113b22f1d",
      run: 46974709317,
    });
  });

  it("takes no run of named parts, one device or a failure as a pass", () => {
    const others = [
      run(46991078644, "30cb6fda0c11c28207e3beb90cedfb5760a757f8", "success", "phone"),
      runs[2]!,
    ];
    expect(lastPass(others, 47020608648)).toBeUndefined();
  });
});
