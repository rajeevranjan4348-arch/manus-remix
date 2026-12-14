import fs from 'node:fs';
import path from 'node:path';

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
const appId = 'com.rajeevranjan.manusremix';
const packagePath = appId.replace(/\./g, '/');
const pluginPackage = appId + '.plugins';
const pluginDir = path.join('android/app/src/main/java', packagePath, 'plugins');
const activityPath = path.join('android/app/src/main/java', packagePath, 'MainActivity.java');

if (!fs.existsSync(manifestPath)) throw new Error('AndroidManifest.xml not found. Run Capacitor add/sync first.');
fs.mkdirSync(pluginDir, { recursive: true });

const kotlin = `package ${pluginPackage}

import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import java.util.Locale

@CapacitorPlugin(name = "AppLauncher")
class AppLauncherPlugin : Plugin() {
    private fun normalize(value: String): String =
        Normalizer.normalize(value, Normalizer.Form.NFKC)
            .lowercase(Locale.ROOT)
            .replace(Regex("[^\\\\p{L}\\\\p{N}]"), "")

    @PluginMethod
    fun launchApp(call: PluginCall) {
        val requestedName = call.getString("appName")?.trim().orEmpty()
        if (requestedName.isBlank() || requestedName.length > 100 ||
            requestedName.any { it.isISOControl() }) {
            call.reject("Invalid application name", "INVALID_APP_NAME")
            return
        }

        try {
            val pm = context.packageManager
            val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val candidates = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentActivities(launcherIntent, PackageManager.ResolveInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentActivities(launcherIntent, 0)
            }

            val installed = candidates.mapNotNull { info ->
                val activity = info.activityInfo ?: return@mapNotNull null
                val label = info.loadLabel(pm)?.toString()?.trim().orEmpty()
                if (label.isBlank() || activity.packageName == context.packageName) null
                else Triple(label, activity.packageName, activity.name)
            }.distinctBy { it.second }

            val key = normalize(requestedName)
            val exact = installed.filter { normalize(it.first) == key }
            val matches = if (exact.isNotEmpty()) exact else installed.filter {
                normalize(it.first).startsWith(key) || key.startsWith(normalize(it.first))
            }

            if (matches.isEmpty()) {
                call.resolve(JSObjectCompat.result("not_installed", requestedName))
                return
            }
            if (matches.size > 1) {
                val names = JSONArray()
                matches.take(8).forEach { names.put(it.first) }
                val result = JSObjectCompat.result("ambiguous", requestedName)
                result.put("matches", names)
                call.resolve(result)
                return
            }

            val match = matches.single()
            val launchIntent = pm.getLaunchIntentForPackage(match.second)
            if (launchIntent == null) {
                call.resolve(JSObjectCompat.result("no_launch_intent", match.first))
                return
            }
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(launchIntent)
            val result = JSObjectCompat.result("launched", match.first)
            result.put("packageName", match.second)
            call.resolve(result)
        } catch (error: Exception) {
            call.reject("Unable to launch application safely", "APP_LAUNCH_FAILED", error)
        }
    }
}

private object JSObjectCompat {
    fun result(status: String, appName: String) =
        com.getcapacitor.JSObject().apply {
            put("status", status)
            put("appName", appName)
        }
}
`;
fs.writeFileSync(path.join(pluginDir, 'AppLauncherPlugin.kt'), kotlin);

if (!fs.existsSync(activityPath)) {
  throw new Error('MainActivity.java not found. Inspect the generated Android package path before continuing.');
}
let activity = fs.readFileSync(activityPath, 'utf8');
if (!activity.includes('AppLauncherPlugin')) {
  activity = activity.replace(
    /import com\.getcapacitor\.BridgeActivity;?/,
    'import com.getcapacitor.BridgeActivity;\nimport ' + pluginPackage + '.AppLauncherPlugin;'
  );
  activity = activity.replace(
    /public class MainActivity extends BridgeActivity\\s*\\{/,
    'public class MainActivity extends BridgeActivity {\n    @Override\n    public void onCreate(android.os.Bundle savedInstanceState) {\n        registerPlugin(AppLauncherPlugin.class);\n        super.onCreate(savedInstanceState);\n    }'
  );
  fs.writeFileSync(activityPath, activity);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('android.intent.category.LAUNCHER')) {
  manifest = manifest.replace(
    '<application',
    '    <queries>\n        <intent>\n            <action android:name="android.intent.action.MAIN" />\n            <category android:name="android.intent.category.LAUNCHER" />\n        </intent>\n    </queries>\n    <application'
  );
}
fs.writeFileSync(manifestPath, manifest);
console.log('Android app launcher plugin injected.');
