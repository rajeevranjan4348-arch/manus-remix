import { Capacitor, registerPlugin } from '@capacitor/core';

export type AppLaunchResult =
  | { status: 'launched'; appName: string; packageName?: string }
  | { status: 'not_installed'; appName: string }
  | { status: 'ambiguous'; appName: string; matches?: string[] }
  | { status: 'no_launch_intent'; appName: string }
  | { status: 'unsupported'; appName: string };

interface AppLauncherPlugin {
  launchApp(options: { appName: string }): Promise<AppLaunchResult>;
}

const AppLauncher = registerPlugin<AppLauncherPlugin>('AppLauncher');

/** Invokes the native launcher only on the installed Android shell. */
export async function launchInstalledAndroidApp(appName: string): Promise<AppLaunchResult> {
  const cleanName = appName.trim();
  if (!cleanName || cleanName.length > 100 || /[\u0000-\u001f]/.test(cleanName)) {
    throw new Error('Invalid application name.');
  }
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return { status: 'unsupported', appName: cleanName };
  }
  return AppLauncher.launchApp({ appName: cleanName });
}
