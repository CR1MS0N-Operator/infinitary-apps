import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useShellStore } from "../app/store";
import { firstmateMoveDraft, startFirstmateMove } from "./firstmateMove";

/**
 * INF-9424 part 3: moving from kunchenguid/firstmate drafts the migration ask
 * in the message box with a picked folder path on the first mate's own
 * computer, or words alone in a view, without sending, and refuses while the
 * message box is held.
 */
describe("startFirstmateMove", () => {
  const chooseFolder = vi.fn<() => Promise<string | null>>();

  beforeEach(() => {
    chooseFolder.mockReset();
    vi.stubGlobal("window", {
      location: { search: "" },
      infinitary: { app: { chooseFolder } },
    });
    useShellStore.setState({
      view: "settings",
      thisMac: null,
      firstRunSettled: true,
      firstRun: { gateOpen: false, firstTurnAt: 1, welcomedAt: 1 },
      recording: false,
      inputText: "",
      draftLead: null,
      focusRequest: 0,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens the folder picker on the first mate's computer, goes home and drafts with the path", async () => {
    chooseFolder.mockResolvedValueOnce("/Users/captain/firstmate");
    const outcome = await startFirstmateMove({ goHome: true });
    expect(outcome).toEqual({ kind: "drafted" });
    expect(chooseFolder).toHaveBeenCalledTimes(1);
    const s = useShellStore.getState();
    expect(s.view).toBe("home");
    expect(s.inputText).toBe(firstmateMoveDraft("/Users/captain/firstmate"));
    expect(s.inputText).toBe(
      "Move my projects over from the kunchenguid/firstmate folder at /Users/captain/firstmate",
    );
    expect(s.focusRequest).toBeGreaterThan(0);
  });

  it("changes nothing when the folder picker is cancelled", async () => {
    chooseFolder.mockResolvedValueOnce(null);
    const outcome = await startFirstmateMove({ goHome: true });
    expect(outcome).toEqual({ kind: "cancelled" });
    const s = useShellStore.getState();
    expect(s.view).toBe("settings");
    expect(s.inputText).toBe("");
    expect(s.focusRequest).toBe(0);
  });

  it("returns refused without navigating when the folder picker fails", async () => {
    chooseFolder.mockRejectedValueOnce(new Error("picker boom"));
    const outcome = await startFirstmateMove({ goHome: true });
    expect(outcome.kind).toBe("refused");
    expect(useShellStore.getState().view).toBe("settings");
    expect(useShellStore.getState().inputText).toBe("");
  });

  it("drafts the words alone without opening the picker on a view", async () => {
    useShellStore.setState({
      thisMac: {
        role: "view",
        name: "Mac mini",
        address: "192.168.1.30",
        joinedAt: 0,
        contact: "in-reach",
        readOnly: null,
        heardAt: null,
        caughtUp: 1,
      },
    });
    const outcome = await startFirstmateMove({ goHome: true });
    expect(outcome).toEqual({ kind: "drafted" });
    expect(chooseFolder).not.toHaveBeenCalled();
    const s = useShellStore.getState();
    expect(s.view).toBe("home");
    expect(s.inputText).toBe("Move my projects over from the kunchenguid/firstmate folder at ");
  });

  it("refuses while the message box is held and does not open the picker", async () => {
    useShellStore.setState({ recording: true });
    const outcome = await startFirstmateMove({ goHome: true });
    expect(outcome.kind).toBe("refused");
    expect(chooseFolder).not.toHaveBeenCalled();
    expect(useShellStore.getState().view).toBe("settings");
    expect(useShellStore.getState().inputText).toBe("");
  });

  it("refuses if the message box becomes held while the folder picker is open", async () => {
    chooseFolder.mockImplementationOnce(async () => {
      useShellStore.setState({ recording: true });
      return "/Users/captain/firstmate";
    });
    const outcome = await startFirstmateMove({ goHome: true });
    expect(outcome.kind).toBe("refused");
    expect(useShellStore.getState().view).toBe("settings");
    expect(useShellStore.getState().inputText).toBe("");
  });
});
