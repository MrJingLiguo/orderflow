package com.orderflow.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

// 配色（对齐 Web 端）
private const val C_BG = "#F2F3EE"
private const val C_CARD = "#FBFBF8"
private const val C_INK = "#20241F"
private const val C_INK2 = "#565B53"
private const val C_INK3 = "#8A8F85"
private const val C_LINE = "#E0E2DA"
private const val C_ACCENT = "#B97E10"
private const val C_ACCENT_SOFT = "#F5E8CF"

private fun dpOf(ctx: Activity, v: Int): Int = (v * ctx.resources.displayMetrics.density).toInt()

private fun cardBg(ctx: Activity, color: String = C_CARD, radius: Float = 12f): GradientDrawable =
    GradientDrawable().apply {
        setColor(Color.parseColor(color))
        cornerRadius = dpOf(ctx, radius.toInt()).toFloat()
    }

private fun tvOf(ctx: Activity, text: String, size: Float, color: String, bold: Boolean = false): TextView =
    TextView(ctx).apply {
        this.text = text
        textSize = size
        setTextColor(Color.parseColor(color))
        if (bold) typeface = Typeface.DEFAULT_BOLD
    }

// ---------- 服务端 API ----------

object Api {
    var serverUrl = ""
    var password = ""
    var token = ""

    fun load(ctx: Activity) {
        val p = ctx.getSharedPreferences("orderflow", Activity.MODE_PRIVATE)
        serverUrl = p.getString("serverUrl", "") ?: ""
        password = p.getString("password", "") ?: ""
        token = p.getString("token", "") ?: ""
    }

    fun save(ctx: Activity) {
        ctx.getSharedPreferences("orderflow", Activity.MODE_PRIVATE).edit()
            .putString("serverUrl", serverUrl)
            .putString("password", password)
            .putString("token", token)
            .apply()
    }

    fun http(method: String, path: String, body: String?): Pair<Int, String> {
        val conn = URL("$serverUrl$path").openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 5000
        conn.readTimeout = 8000
        if (token.isNotEmpty()) conn.setRequestProperty("Authorization", "Bearer $token")
        if (body != null) {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.outputStream.write(body.toByteArray())
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.let { BufferedReader(InputStreamReader(it)).use { r -> r.readText() } } ?: ""
        val setCookie = conn.getHeaderField("Set-Cookie")
        if (setCookie != null) token = setCookie.split(";").firstOrNull()?.removePrefix("sid=") ?: token
        return code to text
    }

    fun login(): Boolean {
        val (code, text) = http("POST", "/api/auth/login", """{"password":${JSONObject.quote(password)}}""")
        if (code == 200) {
            token = runCatching { JSONObject(text).getString("token") }.getOrDefault(token)
            return true
        }
        return false
    }

    fun ensureLogin(): Boolean {
        if (token.isEmpty()) return login()
        val (code, _) = http("GET", "/api/projects", null)
        return if (code == 401) login() else true
    }

    fun projects(): JSONArray {
        val (_, text) = http("GET", "/api/projects?status=open", null)
        return runCatching { JSONArray(text) }.getOrDefault(JSONArray())
    }

    fun tasks(projectId: String, done: Boolean): JSONArray {
        val (_, text) = http("GET", "/api/tasks?projectId=$projectId&done=$done", null)
        return runCatching { JSONArray(text) }.getOrDefault(JSONArray())
    }

    fun completeTask(id: String): Boolean = http("PATCH", "/api/tasks/$id", """{"done":true}""").first in 200..299

    fun reopenTask(id: String): Boolean = http("PATCH", "/api/tasks/$id", """{"done":false}""").first in 200..299

    fun addTask(projectId: String, title: String): Boolean =
        http("POST", "/api/tasks", """{"projectId":${JSONObject.quote(projectId)},"title":${JSONObject.quote(title)}}""").first in 200..299

    fun completedTasks(): JSONArray {
        val out = JSONArray()
        for (i in 0 until projects().length()) {
            val p = projects.getJSONObject(i)
            val tasks = tasks(p.getString("id"), true)
            for (j in 0 until tasks.length()) {
                val t = tasks.getJSONObject(j)
                t.put("_project", p.getString("name"))
                out.put(t)
            }
        }
        return out
    }
}

/**
 * 安卓端主界面（原生，参照 Voltip：底部三标签 —— 待办 / 记录 / 设置）。
 */
class MainActivity : AppCompatActivity() {
    private lateinit var contentFrame: LinearLayout
    private var tabButtons = mutableListOf<Button>()

    @SuppressLint("SetTextI18n")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Api.load(this)

        // 崩溃记录
        val prevHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            runCatching {
                java.io.File(getExternalFilesDir(null), "crash.txt")
                    .appendText("\n==== crash ====\n" + android.util.Log.getStackTraceString(e))
                Toast.makeText(this, "启动出错：" + (e.message ?: e.javaClass.simpleName), Toast.LENGTH_LONG).show()
            }
            prevHandler?.uncaughtException(t, e)
        }

        if (Api.serverUrl.isEmpty() || Api.password.isEmpty()) {
            showFirstSetup()
            return
        }
        buildUi()
        startOverlay()
        thread { Api.ensureLogin() }
    }

    private fun startOverlay() {
        runCatching { startForegroundService(Intent(this, OverlayService::class.java)) }
    }

    private fun stopOverlay() {
        runCatching { OverlayService.stop(this) }
    }

    // ---------- 首次配置 ----------

    private fun showFirstSetup() {
        val pad = dpOf(this@MainActivity, 20)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor(C_BG))
            setPadding(pad, pad * 2, pad, pad)
        }
        root.addView(tvOf(this@MainActivity, "订单跟进清单", 20f, C_INK, true))
        root.addView(tvOf(this@MainActivity, "填入服务端地址即可使用，例如 http://192.168.1.10:8787", 13f, C_INK2).apply { setPadding(0, dpOf(this@MainActivity, 6), 0, dpOf(this@MainActivity, 14)) })
        val urlInput = EditText(this).apply {
            hint = "http://192.168.1.10:8787"
            setText(Api.serverUrl)
            setSingleLine(true)
            background = cardBg(this@MainActivity, "#FFFFFF", 8f)
            setPadding(dpOf(this@MainActivity, 12), dpOf(this@MainActivity, 10), dpOf(this@MainActivity, 12), dpOf(this@MainActivity, 10))
        }
        val pwInput = EditText(this).apply {
            hint = "访问密码"
            setText(Api.password)
            setSingleLine(true)
            background = cardBg(this@MainActivity, "#FFFFFF", 8f)
            setPadding(dpOf(this@MainActivity, 12), dpOf(this@MainActivity, 10), dpOf(this@MainActivity, 12), dpOf(this@MainActivity, 10))
        }
        root.addView(urlInput)
        root.addView(pwInput, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dpOf(this@MainActivity, 10) })
        val msg = tvOf(this@MainActivity, "", 12.5f, C_INK2).apply { setPadding(0, dpOf(this@MainActivity, 8), 0, 0) }
        root.addView(msg)
        val go = Button(this).apply {
            text = "开始使用"
            setOnClickListener {
                val u = urlInput.text.toString().trim()
                val pw = pwInput.text.toString().trim()
                if (!u.startsWith("http")) { msg.text = "请填写 http:// 开头的地址"; msg.setTextColor(Color.parseColor(C_DANGER)); return@setOnClickListener }
                msg.text = "正在连接…"; msg.setTextColor(Color.parseColor(C_INK2))
                go.isEnabled = false
                thread {
                    Api.serverUrl = u; Api.password = pw
                    if (Api.login()) {
                        Api.save(this@MainActivity)
                        runOnUiThread {
                            startOverlay()
                            buildUi()
                        }
                    } else {
                        runOnUiThread {
                            msg.text = "连接失败：请检查地址与访问密码"
                            msg.setTextColor(Color.parseColor(C_DANGER))
                            go.isEnabled = true
                        }
                    }
                }
            }
        }
        root.addView(go, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dpOf(this@MainActivity, 12) })
        setContentView(root)
    }

    // ---------- 主界面骨架 ----------

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor(C_BG))
        }
        contentFrame = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(contentFrame, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        // 底部标签栏
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor(C_CARD))
        }
        val tabs = listOf("待办" to "todos", "记录" to "history", "设置" to "settings")
        for ((label, key) in tabs) {
            val b = Button(this).apply {
                text = label
                textSize = 14f
                setBackgroundColor(Color.TRANSPARENT)
                setTextColor(Color.parseColor(if (key == "todos") C_ACCENT else C_INK3))
                setOnClickListener { switchTab(key) }
            }
            tabButtons.add(b)
            bar.addView(b, LinearLayout.LayoutParams(0, dpOf(this@MainActivity, 52), 1f))
        }
        root.addView(bar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dpOf(this@MainActivity, 56)))
        setContentView(root)
        switchTab("todos")
    }

    private fun switchTab(key: String) {
        contentFrame.removeAllViews()
        tabButtons.forEachIndexed { i, b ->
            val active = tabs[i].second == key
            b.setTextColor(Color.parseColor(if (active) C_ACCENT else C_INK3))
        }
        when (key) {
            "todos" -> showTodosTab()
            "history" -> showHistoryTab()
            "settings" -> showSettingsTab()
        }
    }

    private val tabs = listOf("待办" to "todos", "记录" to "history", "设置" to "settings")

    private fun sectionTitle(text: String): TextView =
        tvOf(this@MainActivity, text, 18f, C_INK, true).apply { setPadding(dpOf(this@MainActivity, 16), dpOf(this@MainActivity, 16), dpOf(this@MainActivity, 16), dpOf(this@MainActivity, 8)) }

    private fun refreshButton(onClick: () -> Unit): Button =
        Button(this).apply {
            text = "刷新"
            textSize = 13f
            setOnClickListener { onClick() }
        }

    // ---------- 待办 ----------

    private fun showTodosTab() {
        val pad = dpOf(this@MainActivity, 16)
        val root = ScrollView(this).apply { setBackgroundColor(Color.parseColor(C_BG)) }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, dpOf(this@MainActivity, 80)) }
        root.addView(list)
        contentFrame.addView(root, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.MATCH_PARENT))

        val headerRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        headerRow.addView(sectionTitle("进行中的项目"))
        headerRow.addView(refreshButton { switchTab("todos") }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { gravity = Gravity.END })
        list.addView(headerRow)

        val loading = tvOf(this@MainActivity, "加载中…", 13f, C_INK3)
        list.addView(loading)

        thread {
            if (!Api.ensureLogin()) {
                runOnUiThread { list.removeAllViews(); list.addView(tvOf(this@MainActivity, "登录失败：请在「设置」检查服务端地址与密码", 13f, C_DANGER)) }
                return@thread
            }
            val projects = Api.projects()
            runOnUiThread {
                list.removeAllViews()
                list.addView(headerRow)
                if (projects.length() == 0) {
                    list.addView(tvOf(this@MainActivity, "没有进行中的项目：点「设置」旁的刷新或先在服务端新建。", 13f, C_INK3))
                    return@runOnUiThread
                }
                var anyShown = false
                for (i in 0 until projects.length()) {
                    val p = projects.getJSONObject(i)
                    val pid = p.getString("id")
                    val undone = Api.tasks(pid, false)
                    val done = Api.tasks(pid, true)
                    if (undone.length() == 0 && done.length() == 0) continue
                    anyShown = true

                    // 项目卡片
                    val card = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        background = cardBg(this@MainActivity)
                        setPadding(dpOf(this@MainActivity, 14), dpOf(this@MainActivity, 12), dpOf(this@MainActivity, 14), dpOf(this@MainActivity, 12))
                    }
                    card.addView(tvOf(this@MainActivity, p.getString("name"), 16f, C_INK, true))
                    p.optString("description", "").takeIf { it.isNotEmpty() }?.let {
                        card.addView(tvOf(this@MainActivity, it, 12.5f, C_INK2).apply { setPadding(0, dpOf(this@MainActivity, 2), 0, 0) })
                    }
                    card.addView(tvOf(this@MainActivity, "$undone 待办 · 已完成 $done", 12f, C_INK3).apply { setPadding(0, dpOf(this@MainActivity, 2), 0, dpOf(this@MainActivity, 6)) })
                    for (j in 0 until undone.length()) {
                        val t = undone.getJSONObject(j)
                        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
                        val doneBtn = Button(this).apply {
                            text = "完成"
                            textSize = 11f
                            setOnClickListener { thread { Api.completeTask(t.getString("id")); runOnUiThread { switchTab("todos") } } }
                        }
                        row.addView(doneBtn, LinearLayout.LayoutParams(dpOf(this@MainActivity, 58), LinearLayout.LayoutParams.WRAP_CONTENT))
                        row.addView(tvOf(this@MainActivity, t.getString("title"), 14f, C_INK), LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
                        card.addView(row)
                    }
                    if (done.length() > 0) {
                        card.addView(tvOf(this@MainActivity, "已完成（${done.length()}）— 到「记录」查看", 12f, C_INK3).apply { setPadding(0, dpOf(this@MainActivity, 8), 0, 0) })
                    }
                    list.addView(card, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dpOf(this@MainActivity, 12) })
                }
                if (!anyShown) list.addView(tvOf(this@MainActivity, "没有项目内容。", 13f, C_INK3))
            }
        }
    }

    // ---------- 记录 ----------

    private fun showHistoryTab() {
        val pad = dpOf(this@MainActivity, 16)
        val root = ScrollView(this).apply { setBackgroundColor(Color.parseColor(C_BG)) }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, dpOf(this@MainActivity, 80)) }
        root.addView(list)
        contentFrame.addView(root, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.MATCH_PARENT))

        val headerRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        headerRow.addView(sectionTitle("已完成记录"))
        headerRow.addView(refreshButton { switchTab("history") }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { gravity = Gravity.END })
        list.addView(headerRow)
        val loading = tvOf(this@MainActivity, "加载中…", 13f, C_INK3)
        list.addView(loading)

        thread {
            if (!Api.ensureLogin()) {
                runOnUiThread { list.removeAllViews(); list.addView(tvOf(this@MainActivity, "登录失败", 13f, C_DANGER)) }
                return@thread
            }
            val done = Api.completedTasks()
            runOnUiThread {
                list.removeAllViews()
                list.addView(headerRow)
                if (done.length() == 0) {
                    list.addView(tvOf(this@MainActivity, "还没有已完成的待办。", 13f, C_INK3))
                    return@runOnUiThread
                }
                for (i in 0 until done.length()) {
                    val t = done.getJSONObject(i)
                    val card = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        background = cardBg(this@MainActivity)
                        setPadding(dpOf(this@MainActivity, 14), dpOf(this@MainActivity, 10), dpOf(this@MainActivity, 14), dpOf(this@MainActivity, 10))
                    }
                    card.addView(tvOf(this@MainActivity, t.getString("title"), 14f, C_INK3).apply { typeface = Typeface.DEFAULT })
                    card.addView(tvOf(this@MainActivity, "项目：${t.getString("_project")} · 完成于 ${t.optString("completedAt", "").replace("T", " ").take(16)}", 11.5f, C_INK3))
                    card.addView(Button(this).apply {
                        text = "撤销完成"
                        textSize = 11f
                        setOnClickListener { thread { Api.reopenTask(t.getString("id")); runOnUiThread { switchTab("history") } } }
                    }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dpOf(this@MainActivity, 4) })
                    list.addView(card, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dpOf(this@MainActivity, 10) })
                }
            }
        }
    }

    // ---------- 设置 ----------

    private fun showSettingsTab() {
        val pad = dpOf(this@MainActivity, 16)
        val root = ScrollView(this).apply { setBackgroundColor(Color.parseColor(C_BG)) }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, dpOf(this@MainActivity, 80)) }
        root.addView(list)
        contentFrame.addView(root, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.MATCH_PARENT))

        list.addView(sectionTitle("设置"))

        fun row(label: String, value: String, onClick: () -> Unit) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = cardBg(this@MainActivity)
                setPadding(dpOf(this@MainActivity, 14), dpOf(this@MainActivity, 10), dpOf(this@MainActivity, 14), dpOf(this@MainActivity, 10))
                setOnClickListener { onClick() }
            }
            card.addView(tvOf(this@MainActivity, label, 14f, C_INK))
            card.addView(tvOf(this@MainActivity, value, 12f, C_INK3))
            list.addView(card, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dpOf(this@MainActivity, 8) })
        }

        row("服务端地址", Api.serverUrl) {
            val input = EditText(this).apply { setText(Api.serverUrl); setSingleLine(true) }
            AlertDialog.Builder(this)
                .setTitle("服务端地址")
                .setView(input)
                .setPositiveButton("保存") { _, _ ->
                    Api.serverUrl = input.text.toString().trim(); Api.token = ""; Api.save(this); switchTab("settings")
                }
                .setNegativeButton("取消", null)
                .show()
        }
        row("访问密码", "•".repeat(Api.password.length)) {
            val input = EditText(this).apply { setText(Api.password); setSingleLine(true) }
            AlertDialog.Builder(this)
                .setTitle("访问密码")
                .setView(input)
                .setPositiveButton("保存") { _, _ ->
                    Api.password = input.text.toString().trim(); Api.token = ""; Api.save(this); switchTab("settings")
                }
                .setNegativeButton("取消", null)
                .show()
        }
        row("悬浮球", "运行中 · 点按停止") {
            stopOverlay(); switchTab("settings"); Toast.makeText(this, "悬浮球已停止，重新进入应用可再次开启", Toast.LENGTH_SHORT).show()
        }
        row("关于", "订单跟进清单 · 数据保存在服务端") {
            Toast.makeText(this, "Rust + React + Tauri 2 构建的原生安卓端", Toast.LENGTH_SHORT).show()
        }
    }

    private companion object {
        const val C_DANGER = "#A33A2C"
        fun thread(block: () -> Unit) = kotlin.concurrent.thread(block = block)
    }
}
