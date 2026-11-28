// 安卓端注入脚本（在 CI 的 `tauri android init` 之后运行）：
// 1) 用完整的原生 MainActivity 覆盖模板（参照 Voltip：弃用 WebView，底部三标签原生界面）
// 2) 拷贝悬浮球 Kotlin 服务
// 3) AndroidManifest 补充悬浮窗/前台服务权限与 Service 声明
// 用法：node scripts/apply-android-overlay.mjs
import { copyFileSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const gen = join(process.cwd(), "src-tauri", "gen", "android");
if (!existsSync(gen)) {
  console.error("未找到 src-tauri/gen/android，请先运行 pnpm tauri android init");
  process.exit(1);
}

const mainSrc = join(gen, "app", "src", "main", "java", "com", "orderflow", "app");

// 1) 覆盖 MainActivity：原生三标签界面（待办/记录/设置）
copyFileSync(join(process.cwd(), "android-overlay", "MainActivity.kt"), join(mainSrc, "MainActivity.kt"));
console.log("MainActivity.kt 已覆盖（原生界面）");

// 2) 拷贝悬浮球服务
copyFileSync(join(process.cwd(), "android-overlay", "OverlayService.kt"), join(mainSrc, "OverlayService.kt"));
console.log("OverlayService.kt 已拷贝");

// 3) AndroidManifest.xml：权限 + Service
const manifestPath = join(gen, "app", "src", "main", "AndroidManifest.xml");
let manifest = readFileSync(manifestPath, "utf8");
if (!manifest.includes("SYSTEM_ALERT_WINDOW")) {
  manifest = manifest.replace(
    "</manifest>",
    `    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
</manifest>`
  );
}
if (!manifest.includes("OverlayService")) {
  manifest = manifest.replace(
    "</application>",
    `            <service
                android:name=".OverlayService"
                android:exported="false"
                android:foregroundServiceType="specialUse">
                <property
                    android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                    android:value="todo_floating_ball" />
            </service>
</application>`
  );
}
writeFileSync(manifestPath, manifest);
console.log("AndroidManifest.xml 已更新");
