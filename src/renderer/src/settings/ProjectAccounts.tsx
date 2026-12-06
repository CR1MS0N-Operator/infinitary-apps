import { formatList } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { projectAccountNames } from "./projectAccountsWords";
import { SettingRow } from "./settingRows";
import { useProjectAccountRows } from "./useProjectAccountRows";

/**
 * The project's Accounts row (docs/subscriptions-tab.md, "Use on"), read
 * only: the accounts that may serve this project's work, here and on each
 * computer that runs work. It shows only once any account is limited to
 * some projects; until then every account serves every project.
 */
export function ProjectAccounts({ projectId }: { projectId: string }) {
  const { own, computers } = useProjectAccountRows();
  const allowed = projectAccountNames(own, computers, projectId);
  if (!allowed) return null;
  return (
    <SettingRow
      id="project-accounts"
      title={m.settingsProjectsAccounts()}
      description={m.settingsProjectsAccountsDescription()}
      detail={
        <div
          data-project-accounts=""
          style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)", marginTop: 4 }}
        >
          {allowed.length > 0 ? formatList(allowed) : m.settingsProjectsAccountsNone()}
        </div>
      }
      control={null}
    />
  );
}
