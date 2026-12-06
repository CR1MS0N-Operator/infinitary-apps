import type { DeviceView } from "@shared/devices";
import {
  PACKAGE_INSTALL_ORDER,
  PACKAGE_KEPT_COPY,
  SYSTEM_PACKAGE_HELLO,
} from "../connection/cardCompatibility";
import type { WorkDeviceVersion } from "../connection/connectionTypes";
import { listsChange } from "../connection/contractChanges";

/**
 * Whether the update order over its connection may meet a Linux system
 * package with no copy of its own to replace (`system-package-hello`): `true`
 * when its work said so in its hello, `"maybe"` when its Linux work is older
 * than that hello and could be either. Another user on this Mac runs this
 * Mac's own app, and one added by its address updates over Remote Login,
 * which installs the package itself.
 */
export function systemPackageOf(
  device: DeviceView,
  version: WorkDeviceVersion | undefined,
): DeviceView["systemPackage"] {
  if (!version || device.remoteLogin || (device.onThisMac && device.user)) return undefined;
  if (version.systemPackage) return canKeepOwnCopy(version) ? undefined : true;
  if (device.system === "linux" && !listsChange(version.changes, SYSTEM_PACKAGE_HELLO))
    return "maybe";
  return undefined;
}

/** Its list entry's `systemPackage`, present only when it has one. */
export function systemPackageFact(
  device: DeviceView,
  version: WorkDeviceVersion | undefined,
): Pick<DeviceView, "systemPackage"> {
  const systemPackage = systemPackageOf(device, version);
  return systemPackage ? { systemPackage } : {};
}

/**
 * A Linux worker of its own may keep no copy and restart unchanged after
 * the update order; one whose hello said it keeps none certainly does.
 */
export function mayKeepNoCopy(device: DeviceView, version: WorkDeviceVersion | undefined): boolean {
  return (
    (device.system === "linux" && !(device.onThisMac && device.user)) ||
    systemPackageOf(device, version) === true
  );
}

/**
 * Whether a computer takes the package install order over its connection
 * (`package-install-order`): its work runs from Infinitary's Ubuntu package,
 * says so, and lists the change.
 */
export function takesPackageOrder(
  device: DeviceView,
  version: WorkDeviceVersion | undefined,
  copyRefused = false,
): boolean {
  return (
    device.system === "linux" &&
    !device.remoteLogin &&
    version?.systemPackage === true &&
    (copyRefused || !canKeepOwnCopy(version)) &&
    version.packageKind === "deb" &&
    listsChange(version.changes, PACKAGE_INSTALL_ORDER)
  );
}

/**
 * Its list entry's package route beyond `systemPackage`: `packageOrder` for
 * one that takes the package install order, or for one that may run its
 * system package and does not, `packageLine`, the line that updates that
 * package there by hand, once this Mac knows it (`PackageLines.lineOf`),
 * with `packageLineUbuntu` when that line is a guess.
 */
export function packageRouteFact(
  device: DeviceView,
  version: WorkDeviceVersion | undefined,
  line: () => { line: string; ubuntu?: true } | undefined,
): Pick<DeviceView, "packageOrder" | "packageLine" | "packageLineUbuntu" | "keepsOwnCopy"> {
  if (
    version?.keepsOwnCopy &&
    !version.systemPackage &&
    listsChange(version.changes, PACKAGE_KEPT_COPY)
  )
    return { keepsOwnCopy: true };
  if (takesPackageOrder(device, version)) return { packageOrder: true };
  if (!systemPackageOf(device, version)) return {};
  const known = line();
  if (!known) return {};
  return { packageLine: known.line, ...(known.ubuntu ? { packageLineUbuntu: true } : {}) };
}

export function canKeepOwnCopy(version: WorkDeviceVersion): boolean {
  return version.canKeepCopy === true && listsChange(version.changes, PACKAGE_KEPT_COPY);
}
