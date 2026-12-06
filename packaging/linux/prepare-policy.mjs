import { chmod, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * Stage the files fpm reads beside the app, independently of the checkout's
 * file mode: the system policy, and the packages' command launcher with the
 * version it answers to --version (packaging/linux/launcher/infinitary).
 */
export default async function preparePolicy(context) {
  if (context.electronPlatformName !== "linux") return;
  const root = context.packager.projectDir;
  const policy = "app.infinitary.secrets.approve.policy";
  const staged = join(root, "packaging/generated/linux", policy);
  await mkdir(dirname(staged), { recursive: true });
  await copyFile(join(root, "packaging/linux/polkit", policy), staged);
  await chmod(staged, 0o644);

  const launcher = join(root, "packaging/generated/linux/launcher/infinitary");
  const template = await readFile(join(root, "packaging/linux/launcher/infinitary"), "utf8");
  if (!template.includes("@VERSION@")) throw new Error("the launcher template names no @VERSION@");
  await mkdir(dirname(launcher), { recursive: true });
  await writeFile(launcher, template.replaceAll("@VERSION@", context.packager.appInfo.version));
  await chmod(launcher, 0o755);
}
