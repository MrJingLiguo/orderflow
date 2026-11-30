# 安卓端 GitHub Actions 云端打包：踩坑记录与经验总结

> 项目：订单跟进清单（Tauri 2 + Rust + React，安卓端原生 Kotlin 界面 + 悬浮球前台服务）
> 仓库：https://github.com/MrJingLiguo/orderflow
> 工作流：`.github/workflows/android-apk.yml`（push main / 手动触发，云端打包 debug APK）

本文记录从零到成功打出 APK 的过程中遇到的每一个坑、错误表现、根因与最终解法。适用于任何
"Tauri 2 + 自定义 Kotlin 注入 + GitHub Actions 云端打包安卓"的项目。

---

## 一、CI 环境类

### 坑 1：`android-actions/setup-android` 安装 `tools` 包失败

- **表现**：`Failed to find package 'tools'` → `sdkmanager` 退出码 1 → 整个 job 失败。
- **根因**：`tools` 是已被 Google 废弃的旧版 SDK 工具包，新版 `sdkmanager` 无法安装它；
  该 Action 的旧版本仍会尝试安装。
- **解法**：**直接删掉这一步**。GitHub 的 `ubuntu-latest` runner 已经预装了完整的
  Android SDK（含 platform-tools、platforms、build-tools），只需要用
  `nttld/setup-ndk@v1` 单独装 NDK（`add-to-path: false`，之后把 `NDK_HOME` 传给后续步骤）。

### 坑 2：国内镜像配置混进仓库，CI 反而挂掉

- **表现**：`failed to download from https://rsproxy.cn/... got 502`——GitHub 海外 runner
  走国内 crates 镜像反而 502。
- **根因**：本地开发为了加速在 `.cargo/config.toml` 里配置了 rsproxy 镜像，并把它提交进了仓库，
  CI 也被迫走镜像。
- **解法**：`git rm --cached .cargo/config.toml` 并加入 `.gitignore`；镜像配置挪到本机用户级
  `%USERPROFILE%\.cargo\config.toml`（不入库）。**环境差异类文件一律不入仓库**。
- **经验**：`.gitignore` 不只是忽略产物，还要忽略"本机加速配置"。

### 坑 3：Windows PowerShell 写文件带 BOM，破坏下游解析

- **表现**：`readObjectStart: expect { or n, but found ﻿` —— electron-builder 解析
  package.json 失败；后来 Tauri exe 也因 main.mjs 带 BOM 启动即崩溃。
- **根因**：Windows PowerShell 5 的 `Set-Content -Encoding UTF8` 会写入 UTF-8 BOM；
  Electron 的 ESM 加载器与 electron-builder 的 JSON 解析都不接受 BOM。
- **解法**：凡是用脚本改过的文件，用 Node 重写一次去 BOM；或干脆全程用 Node 写文件。
- **经验**：`Get-Content | Set-Content` 管道还会把 UTF-8 中文按 GBK 读写导致**乱码损坏**，
  本项目曾因此重写过一整个测试文件。二进制/多语言文件一律用 Node `fs` 读写。

---

## 二、Tauri 2 安卓构建类

### 坑 4：`no library targets found in package`

- **表现**：`cargo build --lib --target aarch64-linux-android` 报
  `error: no library targets found in package`。
- **根因**：Tauri 2 的安卓构建要求 Cargo 包有 **lib 目标**（cdylib，给安卓 JNI 加载），
  `tauri android init` 的官方模板自带，但手写工程容易漏。
- **解法**：Cargo.toml 增加：
  ```toml
  [lib]
  name = "orderflow_lib"
  crate-type = ["staticlib", "cdylib", "rlib"]
  ```
  并把应用逻辑从 `main.rs` 移到 `lib.rs` 的 `pub fn run()`，`main.rs` 只剩薄入口。

### 坑 5：桌面专属 API 在安卓目标下编译失败

- **表现**：`could not find menu in tauri`、`unminimize not found`、
  `set_pinned not found` 等——全是托盘/菜单/窗口管理相关。
- **根因**：托盘（`tauri::tray`、`tauri::menu`）、窗口置顶/最小化都是**桌面专属能力**，
  Tauri 源码里用 `#[cfg(desktop)]` 门控；安卓目标编译时这些模块不存在，
  而我们的代码在公共路径上引用了它们。
- **解法**：
  - 导入加门控：`#[cfg(desktop)] use tauri::menu::{...};`
  - 函数加门控：`show_main`、`handle_tray_event`、`set_pinned`、`rebuild_tray_menu`、
    `build_tray`（安卓版空实现）、`open_main`（安卓版空实现）
  - `setup` / `on_window_event` 里的桌面逻辑用 `#[cfg(desktop)] { ... }` 块包裹
- **经验**：写跨平台 Tauri 代码时，从第一天就按"桌面专属 = cfg(desktop)"分层，
  不要事后补。

### 坑 6：`missing the tauri::mobile_entry_point macro usage`

- **表现**：Rust 编译全部通过，so 文件也生成了，但 Gradle 校验 so 时报
  `failed to validate library: does not include required runtime symbols`。
- **根因**：安卓通过 JNI 加载 Rust 库，`tauri::mobile_entry_point!()` 宏负责生成
  这个 JNI 入口符号。漏掉宏则 so 里没有入口，Gradle 插件校验直接失败。
- **解法**：
  ```rust
  #[cfg_attr(mobile, tauri::mobile_entry_point)]
  pub fn run() { ... }
  ```
- **经验**：这是 Tauri 1→2 迁移文档里明确写的，但手写工程极易漏。看到
  "required runtime symbols" 就查这个宏。

---

## 三、AndroidX 版本类（本项目最大的坑）

### 坑 7：`SavedStateRegistry was already restored`（启动即崩溃）

- **表现**：APK 装上、点图标 → 放大一下就缩小（Activity 启动即崩）。
  logcat 堆栈：`IllegalStateException: SavedStateRegistry was already restored`
  at `androidx.activity.ComponentActivity.onCreate` → `WryActivity.onCreate`。
- **根因**：**androidx.activity 1.9+ 把 SavedState 恢复提前到了 Activity 构造函数**，
  而 Tauri 生成的 `WryActivity` 模板仍是 1.8 时代的写法（构造 + onCreate 各恢复一次
  的兼容写法已失效）。新版构造函数恢复一次后，`onCreate` 里的恢复再执行就抛
  "already restored"。GitHub runner 解析到的恰恰是最新版。
- **踩坑过程**（值得记住的弯路）：
  1. 先试 `super.onCreate(null)`——无效，`performRestore` 只要已恢复就抛，与参数无关；
  2. 再试 gradle `force("androidx.activity:activity:1.8.2")`——单独用有效（见坑 8 的条件），
     但当时又叠加了 `force("androidx.savedstate:savedstate:1.2.1")`，引发坑 9。
- **解法（最终版）**：`resolutionStrategy.force("androidx.activity:activity:1.8.2")`
  （见坑 9 的写法注意），让 SavedState 恢复回到"onCreate 里一次"的旧语义。

### 坑 8：强制版本块的**文件位置**导致语法错误

- **表现**：`build.gradle.kts:9: Expecting an element`，所有 `import` 行报错。
- **根因**：把 `configurations.all { ... }` 块**插到了文件开头**，把 `import` 语句挤到了
  代码区之后——Kotlin 脚本强制 import 必须在最顶部。
- **解法**：追加到**文件末尾**（import 保持原位）。
- **经验**：给生成文件打补丁时，先搞清它的结构（import 在哪、代码块边界），
  "追加到末尾"几乎总是比"插入到开头"安全。

### 坑 9：叠加 `force("androidx.savedstate:savedstate:1.2.1")` 引发新崩溃

- **表现**：修好坑 7 后换来了 `NoClassDefFoundError: SavedStateWriter`。
- **根因**：androidx.lifecycle 2.8+ 需要 savedstate 1.3 才有 `SavedStateWriter` 类；
  强制降到 1.2.1 造成 activity/lifecycle/savedstate 三者版本不一致。
- **解法**：**删掉 savedstate 的 force，只保留 activity 的 force**。
- **经验（教训核心）**：
  - **不要"一个异常加一条 force 规则"**。AndroidX 组件之间有严格的版本配套关系
    （activity ↔ lifecycle ↔ savedstate），单独强制某一个极易制造新的不一致。
  - 首选顺序：①修自己的代码根因 → ②用一个经过验证的版本组合 → ③实在不行才 force
    单个组件并跑通全链路验证。
  - force 块的条件判断不要互相耦合（我们曾用"是否包含 activity:1.8.2"来决定整个块
    是否写入，导致规则写一半漏一半）。

### 坑 10：`NoClassDefFoundError: SavedStateWriter`（坑 9 的错误表现，单列提醒）

如果同时看到坑 7 和坑 9 两种错误交替出现，说明 force 块的写入逻辑有条件耦合问题——
检查脚本里 `includes(...)` 判断的是哪个字符串。

---

## 四、Kotlin 注入代码类

### 坑 11：`import` 插到 `package` 之前

- **表现**：`MainActivity.kt` 整个文件编译失败（大量 Unresolved）。
- **根因**：注入脚本把 `import android.content.Intent` 加到了 `package` 声明之前。
- **解法**：注入代码里**全部使用全限定类名**（`android.content.Intent(...)`、
  `android.widget.EditText(this)` 等），完全不依赖 import。
- **经验**：给未知结构的 Kotlin 文件注入代码时，全限定名是最稳的选择。

### 坑 12：`Unresolved reference 'EditText'`

- **表现**：`MainActivity.kt:12:29 Unresolved reference 'EditText'`。
- **根因**：坑 11 的姊妹坑——代码里用了短名 `EditText(this)` 但没有对应 import。
- **解法**：同上，全限定名。

### 坑 13：`Unresolved reference 'go'`（变量自引用）

- **表现**：`val go = Button(this).apply { ...; go.isEnabled = false; ... }` 里报
  `Unresolved reference 'go'`。
- **根因**：在变量**自己的初始化器**里引用了变量本身——Kotlin 局部 val 初始化时
  变量尚未进入作用域。
- **解法**：先声明再挂监听：
  ```kotlin
  val go = Button(this).apply { text = "开始使用" }
  go.setOnClickListener { ... go.isEnabled = false ... }  // 此时 go 已初始化
  ```

### 坑 14：`Function invocation 'projects()' expected`

- **表现**：`val p = projects.getJSONObject(i)` 报错，提示 `projects()` 是函数。
- **根因**：循环内把**成员函数名**当对象用了（漏了先存数组变量）：
  ```kotlin
  for (i in 0 until projects().length()) {
      val p = projects.getJSONObject(i)   // ← projects 是函数不是对象
  ```
- **解法**：先存再遍历：
  ```kotlin
  val projects = projects()
  for (i in 0 until projects.length()) { ... }
  ```
- **经验**：函数名与局部变量名不要混用同一标识符。

### 坑 15：`this` 在嵌套作用域里指向错误（本项目 40+ 个编译错误的根源）

- **表现**：成片的 `Argument type mismatch: actual type is 'TextView', but 'Activity' was expected`。
- **根因**：工具函数（`tvOf(ctx: Activity, ...)` 等）需要 Activity 上下文，
  但大量调用点写在 `apply {}` 块或对话框回调里——那些作用域里 `this` 是
  LinearLayout / TextView / Dialog，不是 Activity。
- **解法**：统一替换为 `this@MainActivity`（显式标签引用，永远正确）：
  ```kotlin
  tvOf(this@MainActivity, ...)、cardBg(this@MainActivity, ...)、dpOf(this@MainActivity, ...)
  ```
- **经验**：
  - 跨作用域调用需要外部接收者的工具函数时，**从一开始就用带标签的引用**
    （`this@ClassName`），不要裸写 `this`。
  - 一旦发现成片的同类类型错误，用脚本全局替换一次即可修完。

---

## 五、注入脚本结构性问题

### 坑 16：正则替换方法头 + 自带 super 调用 = 双重 `super.onCreate()`

- **表现**：修完所有编译错误后，运行时仍崩溃
  （`SavedStateRegistry was already restored`）——这也是坑 7 的半个根因。
- **根因**：注入脚本用正则只替换 `onCreate` 的**方法头**，替换文本里又**自带一行
  `super.onCreate(savedInstanceState)`**；而 Tauri 模板原方法体里本来就有这一行。
  结果方法体里出现了两次 `super.onCreate` 调用，第二次触发
  `performRestore` 的"已恢复"异常。
- **解法**：注入时**不再自带 super 调用**，只注入崩溃记录器与悬浮球启动逻辑，
  模板原有的 `enableEdgeToEdge()` + `super.onCreate(...)` 原样保留在后面。
- **经验**：给生成代码"替换方法头注入逻辑"时，注入文本里**绝不要包含 super 调用**，
  并确认原方法体保留了它。

### 坑 17：`app.relaunch() + app.quit()` 被关闭拦截逻辑挡住

- **表现**：点「重新设置服务端地址」后，后台进程每点一次多一个，但桌面无窗口。
- **根因**：小窗的"点关闭 = 隐藏"拦截逻辑同样拦住了 `app.quit()`，旧实例退不出去、
  新实例又被 relaunch 拉起。
- **解法**：改为**同一实例内重置**：清空配置 → 隐藏小窗 → 直接打开配置窗口；
  配置保存事件里判断"首次配置"来重建小窗。
- **经验**：有"关闭拦截"的窗口应用，重置/重启逻辑必须走实例内状态切换。

---

## 六、运行时类

### 坑 18：手机上"没有进行中的项目"，但服务端明明有

- **表现**：应用能启动、能登录，但待办列表为空。
- **根因**：手机保存的服务端地址是**另一台服务器**（云服务器，数据与本地不同）。
  多环境（本机开发 / 云服务器）切换时，应用配置里存的是旧环境地址。
- **解法**：确认目标环境的数据；用 adb 直接改应用配置
  （`adb push prefs.xml` + `run-as cp` 到 `shared_prefs/`）后重启应用。
- **经验**：排查"数据不对"问题时，**第一步先确认连的是哪个环境**。

### 坑 19：MIUI 禁止 adb 启动新安装的应用

- **表现**：`adb shell am start` 报 `Activity class ... does not exist`（实际存在），
  手动点图标却能看到崩溃。
- **根因**：小米 MIUI 的安全策略——通过 adb 安装的第三方应用，必须**手动点开一次**
  之后才允许 adb 启动。
- **解法**：手动点一次图标即可；之后 adb 一切正常。
- **经验**：小米设备调试时，新装应用先手动打开一次。

---

## 七、流程与工具经验（汇总）

1. **日志是唯一真相**：本项目多轮修复中，盲猜的方案全部失败或引出新坑
   （super.onCreate(null)、savedstate force），靠 logcat 堆栈和 CI 的 `e:` 错误行
   定位的修复全部一次成功。**先拿日志，再改代码。**
2. **CI 的 Kotlin 错误行格式**：`e: file:///.../XXX.kt:行:列 错误信息`，
   在 Actions 日志里搜 `e: ` 即可拿到全部精确位置。
3. **本机没有安卓环境时**，每一个编译错误都要一轮 CI（约 5 分钟），
   所以"一次提交修所有已知错误"比"逐个试"重要得多——拿到全部 `e:` 行后集中修。
4. **GitHub Artifacts 有历史堆积**：Actions 页面里旧失败运行也可能有 Artifacts，
   下载时务必核对运行的 commit SHA 与标题，否则会装到旧产物（本项目实测踩过：
   装了三次旧 APK 才发现）。
5. **验证产物是否为新版的技巧**：给新代码加一个可检索的特征字符串
   （如新的类名/文案），安装后 `adb pull base.apk` 用字符串搜索验证。
6. **adb 抓安卓崩溃**：`adb logcat -d | grep 'FATAL EXCEPTION' -A 20`；
   MIUI 设备 adb 启动受限时，让用户手动点图标，日志照样能抓到。
7. **工作流触发**：push 到 main 自动打包 + `workflow_dispatch` 手动打包双通道；
   修正类小提交也会触发完整打包，节奏可控。

---

## 八、最终可用的关键配置片段

### 强制版本（如仍需兼容旧模板时使用，写在 build.gradle.kts 末尾）

```kotlin
configurations.all {
    resolutionStrategy {
        force("androidx.activity:activity:1.8.2")
        force("androidx.activity:activity-ktx:1.8.2")
        force("androidx.activity:activity-compose:1.8.2")
        // 不要 force savedstate —— lifecycle 2.8+ 需要 savedstate 1.3
    }
}
```

### 安卓入口（lib.rs）

```rust
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() { ... }
```

### Cargo.toml

```toml
[lib]
name = "orderflow_lib"
crate-type = ["staticlib", "cdylib", "rlib"]
```

### GitHub Actions 安卓步骤（精简版）

```yaml
- uses: dtolnay/rust-toolchain@stable
  with: { targets: aarch64-linux-android }
- uses: nttld/setup-ndk@v1
  id: ndk
  with: { ndk-version: r27c, add-to-path: false }
- env: { NDK_HOME: ${{ steps.ndk.outputs.ndk-path }} }
  run: pnpm tauri android init
- run: node scripts/apply-android-overlay.mjs
- env: { NDK_HOME: ${{ steps.ndk.outputs.ndk-path }} }
  run: pnpm tauri android build --debug --apk --target aarch64
```

（不需要 `android-actions/setup-android`——runner 已预装 SDK。）
