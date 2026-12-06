import type { CoreInvokeChannel, InvokeRequest, InvokeResponse } from "@shared/ipc";
import { ownThemesRead } from "@shared/ownColorThemes";
import type { CoreServices } from "../coreServices";

type AppearanceHandlers = {
  [C in Extract<
    CoreInvokeChannel,
    | "inf:settings:appearance:get"
    | "inf:settings:own-themes:get"
    | "inf:settings:appearance:set"
    | "inf:settings:own-list:get"
    | "inf:settings:own-list:set"
    | "inf:settings:own-list:remove"
    | "inf:settings:own-list:join"
  >]: (...args: InvokeRequest<C>) => Promise<InvokeResponse<C>> | InvokeResponse<C>;
};

/**
 * The look, the own themes worked out from it (docs/themes.md), and the
 * person's own styles and themes as one list every window shows. Every
 * preference write goes through the one writer, which pushes the whole value
 * back as `inf:shell:preferences` (talk-to-personalize Step 1).
 */
export function appearanceHandlers(services: CoreServices): AppearanceHandlers {
  return {
    "inf:settings:appearance:get": () => services.settings.getAppearance(),
    "inf:settings:own-themes:get": () => ownThemesRead(services.settings.getAppearance()),
    "inf:settings:appearance:set": (appearance) => services.preferences.setAppearance(appearance),
    "inf:settings:own-list:get": () => services.preferences.ownList(),
    "inf:settings:own-list:set": (change) => services.preferences.setOwnList(change),
    "inf:settings:own-list:remove": (removal) => services.preferences.removeOwn(removal),
    "inf:settings:own-list:join": (joining) => services.preferences.joinOwnList(joining),
  };
}
