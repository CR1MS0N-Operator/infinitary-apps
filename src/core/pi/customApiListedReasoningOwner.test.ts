// Intent: the outside report that reasoning levels a custom server's model list
// names are lost on import, and the approved plan for it (INF-9029, parts 1 and 2),
// through the account owner as Save runs it: the list is read, each line is
// checked and the connection saved.
import { createServer } from "node:http";
import {
  CUSTOM_LISTED_LEVELS,
  type CustomApiConnectInput,
  type CustomListedLevel,
} from "@shared/customApi";
import { describe, expect, it } from "vitest";
import {
  customResponsesCall,
  customResponsesText,
  sendCustomStream,
} from "../../../tests/helpers/customApiDialect";
import { input, vault } from "./customApiAccountsFixture";
import { piReasoningCapabilities } from "./reasoning";

type Line = CustomApiConnectInput["models"][number];

/** The shapes real lists name levels in, one per case in turn. */
const SHAPES: ((levels: readonly string[]) => Record<string, unknown>)[] = [
  (levels) => ({ reasoning: { supported_efforts: [...levels, "none"], default_effort: "high" } }),
  (levels) => ({ capabilities: { reasoning: { supported: true, effort: levels } } }),
  (levels) => ({
    capabilities: {
      effort: Object.fromEntries(levels.map((level) => [level, { supported: true }])),
    },
  }),
  (levels) => ({ capabilities: { supports: { reasoning_effort: levels } } }),
  (levels) => ({ reasoning: true, reasoning_levels: levels }),
];

/**
 * A Responses server whose list names `levels` for every model in the given
 * shape. With `thinks`, it counts reasoning on a request that sends an effort,
 * as the issue's second case does; without, it never shows reasoning.
 */
async function labServer(
  ids: readonly string[],
  levels: readonly string[],
  shape: (typeof SHAPES)[number],
  thinks = true,
) {
  const efforts: { model: string; effort: string | undefined }[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          object: "list",
          data: ids.map((id) => ({
            id,
            context_length: 131072,
            max_output_tokens: 16384,
            ...shape(levels),
          })),
        }),
      );
      return;
    }
    const body = JSON.parse(raw) as { model: string; reasoning?: { effort?: string } };
    const effort = body.reasoning?.effort;
    efforts.push({ model: body.model, effort });
    let stream = raw.includes("data:image/png;base64,")
      ? customResponsesText("unknown")
      : raw.includes('"type":"function_call_output"')
        ? customResponsesText("FIRSTMATE_CUSTOM_API_OK")
        : customResponsesCall("firstmate_echo", '{"text":"FIRSTMATE_CUSTOM_API_OK"}');
    if (thinks && effort !== undefined && effort !== "none")
      stream = stream
        .split("\n\n")
        .map((frame) => {
          if (!frame.startsWith("data: ")) return frame;
          const event = JSON.parse(frame.slice(6));
          if (event.type !== "response.completed") return frame;
          event.response.usage = {
            input_tokens: 40,
            output_tokens: 30,
            output_tokens_details: { reasoning_tokens: 12 },
          };
          return `data: ${JSON.stringify(event)}`;
        })
        .join("\n\n");
    sendCustomStream(res, stream);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    efforts,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

type World = ReturnType<typeof vault>;

/** Save as the form runs it: read the list with the lines, check each line, save. */
async function save(world: World, connect: CustomApiConnectInput) {
  const result = await world.vault.customConnect(connect);
  const draftId = result.view?.draftId;
  if (!draftId) throw new Error(`Not prepared: ${JSON.stringify(result.failure)}`);
  for (const line of connect.models) await world.vault.customCheck(draftId, line.id);
  const account = await world.vault.customSave(draftId, false);
  const view = world.vault.customViews().find((entry) => entry.accountId === account.id);
  return { account, view };
}

function connectInput(baseUrl: string, models: Line[]): CustomApiConnectInput {
  const { mode: _mode, ...rest } = input(baseUrl, "openai-responses");
  return { ...rest, key: "", noKey: true, models };
}

describe("the reported server's case, through Save", () => {
  it.each([
    ["reasons when sent an effort", true, { levels: ["medium", "xhigh"] }],
    // Part 2: no way shows a change, so the accepted listed levels are offered, unseen.
    ["shows no reasoning", false, { levels: ["medium", "xhigh"] }],
  ] as const)(
    "a model whose list names Medium and Extra high (server %s)",
    async (_, thinks, want) => {
      const lab = await labServer(
        ["lab-reasoner-1"],
        ["medium", "xhigh"],
        SHAPES[4] ?? (() => ({})),
        thinks,
      );
      try {
        const world = vault();
        const { account, view } = await save(
          world,
          connectInput(lab.baseUrl, [
            { id: "lab-reasoner-1", context: 0, output: 0, reasoningChoice: "find" },
          ]),
        );
        const runtime = await world.vault.runtimeFor(account.id);
        const model = runtime.getModel(account.providerId, "lab-reasoner-1");
        expect(piReasoningCapabilities(model)).toEqual(want);
        expect(
          view?.models.find(({ id }) => id === "lab-reasoner-1")?.statedReasoning?.unseen,
        ).toBe(thinks ? undefined : true);
        if (!thinks)
          // The baseline, the probe that shows no change, two requests per
          // listed level, and the picture request at Off.
          expect(lab.efforts.map(({ effort }) => effort)).toEqual([
            undefined,
            "xhigh",
            "medium",
            "medium",
            "xhigh",
            "xhigh",
            "none",
          ]);
        if (thinks)
          // The baseline, the probe at the highest listed level, two requests per
          // level, and the picture request at Off.
          expect(lab.efforts.map(({ effort }) => effort)).toEqual([
            undefined,
            "xhigh",
            "medium",
            "medium",
            "xhigh",
            "xhigh",
            "none",
          ]);
      } finally {
        await lab.close();
      }
    },
  );
});

function subset(mask: number): CustomListedLevel[] {
  return CUSTOM_LISTED_LEVELS.filter((_, index) => mask & (1 << index));
}

// Formal verification, bounded check: every non-empty set of listed levels,
// in each list shape in turn, on the real owner over HTTP.
// Rule 3: a line that chose Model's own or a catalog profile, a connection file
// line and a line from the first mate's computer keep their saved reasoning
// whatever the list names.
describe("lines that do not find keep their reasoning, every listed set", () => {
  it("keeps Model's own, a catalog profile, a file line and a home copy as saved", async () => {
    const world = vault();
    const profile = world.vault
      .customProfiles()
      .find((entry) => entry.protocol === "openai-responses");
    if (!profile) throw new Error("No catalog profile for Responses");
    const stated = {
      thinkingLevelMap: {
        off: "none",
        minimal: null,
        low: "low",
        medium: null,
        high: "high",
        xhigh: null,
        max: null,
      },
      compat: {},
    };
    const fromHome = {
      discovered: "responses" as const,
      thinkingLevelMap: {
        off: "none",
        minimal: null,
        low: "low",
        medium: "medium",
        high: "high",
        xhigh: null,
        max: null,
      },
      compat: {},
    };
    for (let mask = 1; mask < 1 << CUSTOM_LISTED_LEVELS.length; mask++) {
      const listed = subset(mask);
      const shape = SHAPES[mask % SHAPES.length] ?? SHAPES[0];
      if (!shape) throw new Error("No shape");
      const lab = await labServer(
        ["own-line", "profile-line", "file-line", "home-line"],
        listed,
        shape,
      );
      const label = `listed ${listed.join(",")}`;
      try {
        const lines: Line[][] = [
          [
            { id: "own-line", context: 0, output: 0, reasoningChoice: "own" },
            { id: "profile-line", context: 0, output: 0, reasoningProfile: profile.id },
          ],
          [{ id: "file-line", context: 0, output: 0, statedReasoning: stated }],
          [
            {
              id: "home-line",
              context: 0,
              output: 0,
              reasoningChoice: "find",
              statedReasoning: fromHome,
            },
          ],
        ];
        const follows = [{}, { file: "team-gateway" }, { home: "home-account" }];
        for (const [index, models] of lines.entries()) {
          const { view } = await save(world, {
            ...connectInput(lab.baseUrl, models),
            label: `Case ${mask} ${index}`,
            ...follows[index],
          });
          for (const line of models) {
            const saved = view?.models.find((entry) => entry.id === line.id);
            expect(saved?.checked, `${label} ${line.id}`).toBe(true);
            expect(
              {
                reasoningProfile: saved?.reasoningProfile,
                reasoningChoice: saved?.reasoningChoice,
                statedReasoning: saved?.statedReasoning,
              },
              `${label} ${line.id}`,
            ).toEqual({
              reasoningProfile: line.reasoningProfile,
              reasoningChoice: line.reasoningChoice,
              statedReasoning: line.statedReasoning,
            });
          }
        }
        // Model's own sends no level at all, whatever the list names.
        expect(
          lab.efforts.filter(({ model, effort }) => model === "own-line" && effort !== undefined),
          label,
        ).toEqual([]);
        // The file and home lines send only their own levels, Off's "none" included.
        for (const id of ["file-line", "home-line"]) {
          const own =
            id === "file-line" ? ["none", "low", "high"] : ["none", "low", "medium", "high"];
          expect(
            lab.efforts.filter(
              ({ model, effort }) => model === id && effort && !own.includes(effort),
            ),
            label,
          ).toEqual([]);
        }
      } finally {
        await lab.close();
      }
    }
  }, 240_000);
});
