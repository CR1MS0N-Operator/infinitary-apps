import { TOOL_GROUPS } from "@shared/capabilities";
import { Type } from "typebox";

/**
 * The shared `capabilities` parameter of spawn_crewmate, create_task and
 * update_task (INA2-12's plan, approved): the first mate declares which
 * skills, tool groups and integration connections the task's crewmate
 * needs, zero by default. The rules the model needs - prefer nothing,
 * never pad, and what each list names - ride the object's own description
 * (contract v4.13), since a Claude seat's client drops nested
 * descriptions; the catalog of valid names sits in the first mate's
 * context block, and the prompt section teaches the judgment.
 */
export const CAPABILITIES_DESCRIPTION = [
  // i18n-exempt: a tool's parameter description, served to the first mate and never shown to a person
  "The capabilities this task's crewmate needs, zero by default: declare only what the task truly needs, from the capability catalog in your context; omit fields or pass empty lists for none.",
  "skills: skill names exactly as the catalog lists them; the session loads no skill it does not name, not even as metadata.",
  // i18n-exempt: a parameter description served only to the first mate's model
  `tool_groups: only names from the closed list: ${TOOL_GROUPS.join(", ")}. The core communication tools are always on and are never named.`,
  "integrations: connection names exactly as the catalog lists them; every connection it does not name is hidden outright and refused.",
  // i18n-exempt: a parameter description served only to the first mate's model
  "why: one plain line for the task record saying why this set fits the task.",
  // i18n-exempt: a parameter description served only to the first mate's model
  "Omit the whole field only when the task's needs are genuinely unknown; the host then derives only its typed givens, which is rarely enough.",
].join("\n");

export const CAPABILITIES_PARAM = Type.Optional(
  Type.Object(
    {
      skills: Type.Optional(Type.Array(Type.String())),
      tool_groups: Type.Optional(
        Type.Array(Type.Unsafe<string>({ type: "string", enum: [...TOOL_GROUPS] })),
      ),
      integrations: Type.Optional(Type.Array(Type.String())),
      why: Type.Optional(Type.String()),
    },
    { description: CAPABILITIES_DESCRIPTION },
  ),
);

/** The parameter with extra words for one surface, such as update_task's replace semantics. */
export function capabilitiesParam(extra: string) {
  return Type.Optional(
    Type.Object(
      {
        skills: Type.Optional(Type.Array(Type.String())),
        tool_groups: Type.Optional(
          Type.Array(Type.Unsafe<string>({ type: "string", enum: [...TOOL_GROUPS] })),
        ),
        integrations: Type.Optional(Type.Array(Type.String())),
        why: Type.Optional(Type.String()),
      },
      { description: `${CAPABILITIES_DESCRIPTION}\n${extra}` },
    ),
  );
}

export type CapabilitiesParam = {
  skills?: string[];
  tool_groups?: string[];
  integrations?: string[];
  why?: string;
};
