// 把悬浮球 Kotlin 服务注入 `tauri android init` 生成的 Android 工程：
// 1) 拷贝 OverlayService.kt  2) 补 AndroidManifest 权限与 Service 声明  3) MainActivity 自动启动悬浮球
// 用法：node scripts/apply-android-overlay.mjs
import { copyFileSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const gen = join(process.cwd(), "src-tauri", "gen", "android");
if (!existsSync(gen)) {
  console.error("未找到 src-tauri/gen/android，请先运行 pnpm tauri android init");
  process.exit(1);
}

const mainSrc = join(gen, "app", "src", "main", "java", "com", "orderflow", "app");
copyFileSync(join(process.cwd(), "android-overlay", "OverlayService.kt"), join(mainSrc, "OverlayService.kt"));
console.log("OverlayService.kt 已拷贝");

// 1) AndroidManifest.xml：权限 + Service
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

// 2.5) 修补 WryActivity：androidx.activity 1.9+ 在构造函数里已恢复 SavedState，
//      模板再把 savedInstanceState 传给 super.onCreate 会触发双重恢复崩溃。
//      不再向下传 state（本应用无状态恢复需求），彻底绕开该崩溃。
const wryActivity = join(
  gen, "app", "src", "main", "java", "com", "orderflow", "app", "WryActivity.kt"
);
if (existsSync(wryActivity)) {
  let wry = readFileSync(wryActivity, "utf8");
  if (wry.includes("super.onCreate(savedInstanceState)")) {
    wry = wry.replace(
      "super.onCreate(savedInstanceState)",
      "super.onCreate(null)"
    );
    writeFileSync(wryActivity, wry);
    console.log("WryActivity.kt 已修补（兼容 androidx.activity 1.9+ 双重恢复）");
  } else {
    console.log("WryActivity.kt 无需修补（已兼容）");
  }
} else {
  console.log("未找到 WryActivity.kt，跳过修补");
}

// 3) 强制 androidx.activity 1.8.2：新版本把 SavedState 恢复提前到构造函数，
//    与 tauri 模板的 WryActivity 冲突（启动即崩溃 "SavedStateRegistry was already restored"）
//    注意：必须追加到文件末尾（import 必须保持在最顶部）
const gradleKts = join(gen, "app", "build.gradle.kts");
let gradle = readFileSync(gradleKts, "utf8");
if (!gradle.includes("androidx.activity:activity:1.8.2")) {
  gradle += `

configurations.all {
    resolutionStrategy {
        force("androidx.activity:activity:1.8.2")
        force("androidx.activity:activity-ktx:1.8.2")
        force("androidx.activity:activity-compose:1.8.2")
        // 注意：不要固定 androidx.savedstate —— lifecycle 2.8+ 需要 savedstate 1.3，
        // 固定 1.2.1 会导致 NoClassDefFoundError: SavedStateWriter
    }
}
`;
  writeFileSync(gradleKts, gradle);
  console.log("build.gradle.kts 已追加 androidx.activity 强制版本");
} else {
  console.log("androidx.activity 版本已固定，跳过");
}
const mainActivity = join(mainSrc, "MainActivity.kt");
let kt = readFileSync(mainActivity, "utf8");
if (!kt.includes("OverlayService")) {
  kt = kt.replace(
    /override fun onCreate\(savedInstanceState: Bundle\?\)\s*\{/,
    `override fun onCreate(savedInstanceState: Bundle?) {
        // 崩溃记录：任何启动异常写入 crash.txt 并弹 Toast（注册在 super 调用之前，
        // 但注意不能在此处重复调用 super.onCreate —— 模板方法体已有一次调用）
        val prevHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            runCatching {
                val f = java.io.File(getExternalFilesDir(null), "crash.txt")
                f.appendText("\\n==== crash at " + System.currentTimeMillis() + " ====\\n" + android.util.Log.getStackTraceString(e))
                android.widget.Toast.makeText(
                    this@MainActivity,
                    "启动出错：" + (e.message ?: e.javaClass.simpleName) + "（详情见 crash.txt）",
                    android.widget.Toast.LENGTH_LONG
                ).show()
            }
            prevHandler?.uncaughtException(t, e)
        }
        runCatching {
            val prefs = getSharedPreferences("orderflow", MODE_PRIVATE)
            if (prefs.getString("serverUrl", "").isNullOrEmpty()) {
                val input = android.widget.EditText(this); input.hint = "http://192.168.1.10:8787"
                val input2 = android.widget.EditText(this); input2.hint = "访问密码"
                val layout = android.widget.LinearLayout(this).apply {
                    orientation = android.widget.LinearLayout.VERTICAL
                    setPadding(48, 24, 48, 0)
                }
                layout.addView(input)
                layout.addView(input2)
                android.app.AlertDialog.Builder(this)
                    .setTitle("连接服务端")
                    .setView(layout)
                    .setPositiveButton("保存并启动悬浮球") { d, _ ->
                        prefs.edit()
                            .putString("serverUrl", input.text.toString().trim())
                            .putString("password", input2.text.toString().trim())
                            .apply()
                        d.dismiss()
                        startForegroundService(android.content.Intent(this, OverlayService::class.java))
                    }
                    .setNegativeButton("稍后", null)
                    .show()
            } else {
                startForegroundService(android.content.Intent(this, OverlayService::class.java))
            }
        }`
  );
  writeFileSync(mainActivity, kt);
  console.log("MainActivity.kt 已更新");
} else {
  console.log("MainActivity.kt 已包含悬浮球启动逻辑，跳过");
}

