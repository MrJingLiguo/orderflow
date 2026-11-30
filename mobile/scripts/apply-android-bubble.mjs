// 把悬浮球注入 `expo prebuild -p android` 生成的安卓工程：
// 1) 拷贝 Kotlin 文件（悬浮球前台服务 + RN 原生模块/包）
// 2) AndroidManifest 补权限与 Service 声明
// 3) MainApplication 注册原生包
// 用法：node scripts/apply-android-bubble.mjs
import { copyFileSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const android = join(process.cwd(), "android");
if (!existsSync(android)) {
  console.error("未找到 android/ 目录，请先运行 npx expo prebuild -p android");
  process.exit(1);
}

const mainSrc = join(android, "app", "src", "main", "java", "com", "orderflow", "app");
const bubbleSrc = join(process.cwd(), "android-bubble");

// 1) 拷贝 Kotlin 文件
for (const file of ["FloatingBubbleService.kt", "OrderFlowBubbleModule.kt", "OrderFlowBubblePackage.kt"]) {
  copyFileSync(join(bubbleSrc, file), join(mainSrc, file));
  console.log(`${file} 已拷贝`);
}

// 2) AndroidManifest.xml：权限 + Service
const manifestPath = join(android, "app", "src", "main", "AndroidManifest.xml");
let manifest = readFileSync(manifestPath, "utf8");
const permissions = ["SYSTEM_ALERT_WINDOW", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_SPECIAL_USE", "POST_NOTIFICATIONS"];
for (const perm of permissions) {
  const tag = `android.permission.${perm}`;
  if (!manifest.includes(tag)) {
    manifest = manifest.replace("</manifest>", `    <uses-permission android:name="${tag}" />\n</manifest>`);
  }
}
if (!manifest.includes("FloatingBubbleService")) {
  manifest = manifest.replace(
    "</application>",
    `            <service
                android:name=".FloatingBubbleService"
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

// 4) AndroidManifest.xml（main，对 release 生效）：允许明文 HTTP
//    Android 9+ release 默认拦截 http:// 请求；app.json 的 usesCleartextTraffic 在
//    Expo 58 的 prebuild 里不落盘，这里直接在 <application> 标签上补属性。
const mainManifestPath = join(android, "app", "src", "main", "AndroidManifest.xml");
let mainManifest = readFileSync(mainManifestPath, "utf8");
if (!mainManifest.includes("usesCleartextTraffic")) {
  mainManifest = mainManifest.replace(
    "<application",
    '<application android:usesCleartextTraffic="true"'
  );
  writeFileSync(mainManifestPath, mainManifest);
  console.log("main AndroidManifest.xml 已允许明文 HTTP");
} else {
  console.log("manifest 已含 cleartext，跳过");
}
const mainAppPath = join(android, "app", "src", "main", "java", "com", "orderflow", "app", "MainApplication.kt");
let mainApp = readFileSync(mainAppPath, "utf8");
if (!mainApp.includes("OrderFlowBubblePackage")) {
  mainApp = mainApp.replace(
    /(packages\s*\.apply\s*\{)/,
    "$1\n            add(OrderFlowBubblePackage())"
  );
  // 兜底：找不到 .apply 块时尝试 listOf( 形式
  if (!mainApp.includes("OrderFlowBubblePackage")) {
    mainApp = mainApp.replace(
      /(packages\s*(?::[^=]+)?\s*=\s*listOf\()/,
      "$1\n            OrderFlowBubblePackage(),"
    );
  }
  writeFileSync(mainAppPath, mainApp);
  console.log("MainApplication.kt 已注册 OrderFlowBubblePackage");
} else {
  console.log("MainApplication.kt 已注册，跳过");
}
