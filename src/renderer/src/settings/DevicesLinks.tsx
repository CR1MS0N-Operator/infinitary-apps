import { HERE } from "@shared/deviceNames";
import {
  type DeviceAddresses,
  type DeviceInvite,
  firewallWords,
  type HomeFirewall,
  phoneRouteWords,
} from "@shared/devices";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { APP_STORE_PAGE } from "@shared/sitePages";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Button, focusWithRing } from "../design";
import { useHereAs } from "../devices/useFirstMatePlace";
import type { DevicesTabViewProps, LinkPanel, PhoneStep } from "./devicesState";
import {
  type DevicePanelMake,
  linkTimeLeft,
  PANEL_WORDS,
  WAYS_WORDS,
  wayCount,
} from "./devicesWords";
import { PhoneCode } from "./PhoneCode";
import { SectionLabel, SettingError, SettingRow } from "./settingRows";

/**
 * Links and commands in Settings -> Devices (design skill
 * `components/devices/DevicesTab`): the panel that holds an open one, says
 * it joined or expired; how other devices find this computer, with a Copy
 * for each; and what a home's firewall may keep out.
 */

/** The home's own firewall that may keep devices out: a Linux home's, or a Windows home's. */
export function homeFirewallOf(
  addresses: DeviceAddresses | null | undefined,
): HomeFirewall | undefined {
  return addresses?.firewall ?? addresses?.windowsFirewall;
}

export function panelForAnotherComputer(panel: LinkPanel | null): boolean {
  return panel?.state === "open" && panel.make !== "user-command";
}

/**
 * A home's firewall that may keep its other computers out (design
 * skill `components/devices/DevicesTab`, "A home's firewall"): two
 * lines in `--warn`, and the way to let them in.
 */
export function FirewallLine({
  firewall,
  under = "panel",
}: {
  firewall: HomeFirewall;
  under?: "panel" | "address";
}) {
  const here = useHereAs();
  const { lines, way } = firewallWords(firewall);
  return (
    <div
      className="fm-devices-firewall"
      data-device-firewall={firewall.name}
      data-under={under}
      role="note"
    >
      <div className="fm-devices-firewall-say">{here(lines.join(" "))}</div>
      <code className="fm-devices-firewall-way">{way}</code>
    </div>
  );
}

function wayState(count: number, on: boolean): { text: string; tone?: "busy" } {
  if (!on) return { text: WAYS_WORDS.off };
  if (count > 0) return { text: wayCount(count), tone: "busy" };
  return { text: WAYS_WORDS.ready };
}

export function WaysSection({ addresses, devices, busy, onCopyWay }: DevicesTabViewProps) {
  const here = useHereAs();
  if (!addresses) return null;
  const local = addresses.addresses.filter((entry) => entry.network === "local");
  const priv = addresses.addresses.filter((entry) => entry.network === "private");
  const none = local.length === 0 && priv.length === 0;
  const localRow = (
    <WayRow
      on={local.length > 0}
      title={m.settingsDevicesLocalAddress()}
      detail={
        local.length > 0
          ? [
              ...local.map((entry) => entry.address),
              ...(addresses.name ? [addresses.name] : []),
            ].join(" · ")
          : undefined
      }
      line={local.length > 0 ? WAYS_WORDS.localLine : WAYS_WORDS.localOff}
      state={wayState(
        devices.filter((device) => device.reachedOn === "local").length,
        local.length > 0,
      )}
      way="local"
      key="local"
    />
  );
  const privateRow = (
    <WayRow
      on={priv.length > 0}
      title={priv.length > 0 ? m.settingsDevicesPreferredAddress() : WAYS_WORDS.privateOffTitle}
      detail={priv.map((entry) => entry.address).join(" · ") || undefined}
      line={priv.length > 0 ? WAYS_WORDS.privateLine : WAYS_WORDS.privateOff}
      state={wayState(
        devices.filter((device) => device.reachedOn === "private").length,
        priv.length > 0,
      )}
      way="private"
      key="private"
    />
  );
  return (
    <>
      {none ? (
        <SettingRow
          id="device-address"
          title={m.settingsDevicesAddressTitle()}
          description={here(WAYS_WORDS.noNetwork)}
          control={
            <span className="fm-devices-address">
              {/* Named only from a view; here it is one worded phrase, never English glued in. */}
              {here(HERE.this) === HERE.this
                ? m.settingsDevicesAddressOnlyHere()
                : m.settingsDevicesAddressOnly({ place: here(HERE.this) })}
            </span>
          }
        />
      ) : (
        <div data-device-ways="">
          {priv.length > 0 && privateRow}
          {localRow}
          {priv.length === 0 && privateRow}
          <WayRow
            on={false}
            title={WAYS_WORDS.internet}
            line={here(WAYS_WORDS.internetLine)}
            state={wayState(0, false)}
            way="internet"
          />
          <div className="fm-devices-ways-foot">
            <p>{WAYS_WORDS.foot}</p>
            <div className="fm-devices-ways-actions">
              <Button
                size="sm"
                variant="secondary"
                disabled={busy === "link"}
                onClick={() => onCopyWay("link")}
              >
                {WAYS_WORDS.copyLink}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy === "link"}
                onClick={() => onCopyWay("command")}
              >
                {WAYS_WORDS.copyCommand}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function WayRow({
  on,
  title,
  detail,
  line,
  state,
  way,
}: {
  on: boolean;
  title: string;
  detail?: string;
  line: string;
  state: { text: string; tone?: "busy" };
  way: string;
}) {
  return (
    <div className="fm-devices-row" data-device-way={way} data-on={on ? "yes" : "no"}>
      <span className="fm-devices-dot" data-tone={on ? "ok" : undefined} />
      <span className="fm-devices-text">
        <span className="fm-devices-name">{title}</span>
        {detail && <span className="fm-devices-detail">{detail}</span>}
        <span className="fm-devices-summary">{line}</span>
      </span>
      <span className="fm-devices-state" data-tone={state.tone}>
        {state.text}
      </span>
    </div>
  );
}

export function LinkPanelView({
  panel,
  now,
  busy,
  addresses,
  onStop,
  onDone,
  onMake,
  onPhoneStep,
}: DevicesTabViewProps) {
  const here = useHereAs();
  if (!panel) return null;
  if (panel.state === "joined")
    return (
      <div className="fm-devices-panel" data-panel-state="joined" role="status">
        <span className="fm-devices-dot" data-tone="ok" />
        <div style={{ flex: 1 }}>
          <div style={{ color: "var(--fg-1)" }}>{here(panel.line)}</div>
          {panel.work && (
            <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
              {m.settingsDevicesJoinedGiveProject()}
            </div>
          )}
        </div>
        <Button variant="ghost" size="sm" onClick={onDone}>
          {m.settingsDevicesDone()}
        </Button>
      </div>
    );
  if (panel.state === "expired")
    return (
      <div className="fm-devices-panel" data-panel-state="expired" role="status">
        <div style={{ flex: 1 }}>
          <div style={{ color: "var(--fg-1)" }}>
            {panel.make === "phone"
              ? m.settingsDevicesExpiredPhone()
              : PANEL_WORDS[panel.make].thing === "command"
                ? m.settingsDevicesExpiredCommand()
                : m.settingsDevicesExpiredLink()}
          </div>
          <div style={{ fontSize: "var(--text-sm)", color: "var(--fg-2)" }}>
            {panel.make === "phone"
              ? m.settingsDevicesExpiredPhoneReady()
              : m.settingsDevicesExpiredComputerReady()}
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy === "link"}
          onClick={() => onMake(panel.make)}
        >
          {m.settingsDevicesMakeNewOne()}
        </Button>
      </div>
    );
  if (panel.state === "app" || panel.make === "phone")
    return (
      <PhonePanel
        panel={panel}
        now={now}
        busy={busy}
        firewall={homeFirewallOf(addresses)}
        onStop={onStop}
        onDone={onDone}
        onPhoneStep={onPhoneStep}
      />
    );
  return (
    <OpenLink
      key={panel.invite.id}
      invite={panel.invite}
      make={panel.make}
      now={now}
      startCopied={panel.copied === true}
      firewall={panelForAnotherComputer(panel) ? homeFirewallOf(addresses) : undefined}
      onStop={onStop}
    />
  );
}

type OpenLinkProps = {
  invite: DeviceInvite;
  make: DevicePanelMake;
  now: number;
  firewall: HomeFirewall | undefined;
  /** The section's Copy button already copied it, so the panel opens reading Copied. */
  startCopied?: boolean;
  onStop: () => void;
};

function OpenLink(props: OpenLinkProps) {
  const words = PANEL_WORDS[props.make];
  return (
    <div className="fm-devices-panel" data-panel-state="open" data-panel-holds={words.thing}>
      <SectionLabel>{words.label}</SectionLabel>
      <LinkBody {...props} />
    </div>
  );
}

/**
 * A phone's panel (components/devices/PhoneView): two steps, one code at a
 * time. Getting the app shows a code the phone's camera opens the App Store
 * listing with; joining shows the one-use link's code. The step row stays
 * mounted across both, so the arrows keep focus as the step changes.
 */
function PhonePanel({
  panel,
  now,
  busy,
  firewall,
  onStop,
  onDone,
  onPhoneStep,
}: {
  panel: Extract<LinkPanel, { state: "app" | "open" }>;
  now: number;
  busy: DevicesTabViewProps["busy"];
  firewall: HomeFirewall | undefined;
  onStop: () => void;
  onDone: () => void;
  onPhoneStep: (step: PhoneStep) => void;
}) {
  const step: PhoneStep = panel.state === "app" ? "app" : "join";
  const id = useId();
  return (
    <div
      className="fm-devices-panel"
      data-panel-state={panel.state}
      data-panel-holds="link"
      data-phone-step={step}
    >
      <SectionLabel>{PANEL_WORDS.phone.label}</SectionLabel>
      <PhoneSteps
        step={step}
        panelId={id}
        busy={busy === "link"}
        onStep={(next) => {
          if (next !== step && busy !== "link") onPhoneStep(next);
        }}
      />
      <div role="tabpanel" id={id} aria-labelledby={`${id}-${step}`}>
        {panel.state === "app" ? (
          <>
            <div className="fm-devices-panel-say">{m.settingsDevicesPanelPhoneAppScan()}</div>
            <PhoneCode link={APP_STORE_PAGE} label={m.settingsDevicesPhoneAppCodeLabel()} />
            <div className="fm-devices-panel-foot">
              <Button size="sm" disabled={busy === "link"} onClick={() => onPhoneStep("join")}>
                {m.settingsDevicesPanelPhoneHaveApp()}
              </Button>
              <Button variant="ghost" size="sm" onClick={onDone}>
                {m.settingsDevicesCancel()}
              </Button>
            </div>
          </>
        ) : (
          <LinkBody
            key={panel.invite.id}
            invite={panel.invite}
            make="phone"
            now={now}
            startCopied={panel.copied === true}
            firewall={firewall}
            onStop={onStop}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The phone panel's step row: one tablist and one Tab stop, as a task
 * card's tab strip is (docs/keyboard.md); the arrows move to the other step
 * and show it, and a step behind the current one reads done.
 */
function PhoneSteps({
  step,
  panelId,
  busy,
  onStep,
}: {
  step: PhoneStep;
  panelId: string;
  busy: boolean;
  onStep: (step: PhoneStep) => void;
}) {
  const steps: { id: PhoneStep; label: string }[] = [
    { id: "app", label: m.settingsDevicesPanelPhoneStepApp() },
    { id: "join", label: m.settingsDevicesPanelPhoneStepJoin() },
  ];
  const at = steps.findIndex((each) => each.id === step);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Right-to-left languages draw the first step on the right, so the arrows follow the drawing.
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    const to =
      event.key === forward || event.key === "ArrowDown" || event.key === "End"
        ? steps.length - 1
        : event.key === back || event.key === "ArrowUp" || event.key === "Home"
          ? 0
          : null;
    if (to === null) return;
    event.preventDefault();
    const button = buttons.current[to];
    if (button) focusWithRing(button);
    const target = steps[to];
    if (target) onStep(target.id);
  };
  return (
    <div
      role="tablist"
      aria-label={m.settingsDevicesPanelPhoneSteps()}
      className="fm-devices-steps"
      data-phone-steps=""
      onKeyDown={onKeyDown}
    >
      {steps.map((each, index) => {
        const done = index < at;
        return (
          <Fragment key={each.id}>
            {index > 0 && <span className="fm-devices-step-rule" aria-hidden="true" />}
            <button
              ref={(node) => {
                buttons.current[index] = node;
              }}
              type="button"
              role="tab"
              id={`${panelId}-${each.id}`}
              aria-controls={panelId}
              aria-selected={each.id === step}
              aria-busy={busy && each.id !== step ? true : undefined}
              tabIndex={each.id === step ? 0 : -1}
              className="fm-devices-step"
              data-step={each.id}
              data-done={done ? "" : undefined}
              onClick={() => onStep(each.id)}
            >
              <span className="fm-devices-step-mark" aria-hidden="true">
                {done ? (
                  <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
                    <path
                      d="M2.5 6.2 5 8.5 9.5 3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  formatNumber(index + 1)
                )}
              </span>
              {each.label}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

/** An open link's or command's words, code, Copy, clock and Stop it. */
function LinkBody({ invite, make, now, firewall, startCopied, onStop }: OpenLinkProps) {
  const here = useHereAs();
  const words = PANEL_WORDS[make];
  const text = invite.command?.text ?? invite.link;
  const [copied, copyText] = useCopied(startCopied);
  const copy = () => copyText(text);
  return (
    <>
      <div className="fm-devices-panel-say">{here(words.say.join(" "))}</div>
      {make === "phone" && (
        <>
          <div className="fm-devices-panel-say">{here(phoneRouteWords(invite.link))}</div>
          <PhoneCode link={invite.link} />
        </>
      )}
      {firewall && <FirewallLine firewall={firewall} />}
      <div className="fm-devices-panel-line">
        <code className="fm-devices-link" data-device-link="">
          {text}
        </code>
        <Button size="sm" onClick={() => void copy()}>
          {copied === "copied" ? m.settingsDevicesCopied() : words.copy}
        </Button>
      </div>
      <div className="fm-devices-panel-foot">
        <span className="fm-devices-count">
          {m.settingsDevicesWorksOnce({ left: linkTimeLeft(invite.expiresAt, now) })}
        </span>
        <Button variant="ghost" size="sm" onClick={onStop}>
          {m.settingsDevicesStopIt()}
        </Button>
      </div>
      {copied === "failed" && (
        <SettingError
          error={
            words.thing === "command"
              ? m.settingsDevicesCopyCommandFailed()
              : m.settingsDevicesCopyLinkFailed()
          }
        />
      )}
    </>
  );
}

/**
 * A Copy button's state: Copied for a moment after the copy, or failed when
 * the clipboard refused it, which stays so the person copies it themselves.
 */
export function useCopied(
  startCopied = false,
): ["copied" | "failed" | null, (text: string) => Promise<void>] {
  const [copied, setCopied] = useState<"copied" | "failed" | null>(startCopied ? "copied" : null);
  useEffect(() => {
    if (copied !== "copied") return;
    const reset = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(reset);
  }, [copied]);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  };
  return [copied, copy];
}
