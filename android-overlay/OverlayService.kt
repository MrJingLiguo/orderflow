package com.orderflow.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.abs

/**
 * 待办悬浮球：前台服务 + TYPE_APPLICATION_OVERLAY 悬浮窗。
 * 交互（对齐 Voltip）：拖拽跟手 → 松手吸附最近边缘 →
 * 拖到屏幕边缘可半隐成把手（点把手/向内拉恢复，上下拖调位置）→
 * 空闲 N 秒自动收起 → 点击展开待办卡片（勾选完成 / 快速添加）。
 */
class OverlayService : Service() {
    private lateinit var wm: WindowManager
    private var bubble: LinearLayout? = null
    private var bubbleParams: WindowManager.LayoutParams? = null
    private var handle: TextView? = null
    private var handleParams: WindowManager.LayoutParams? = null
    private var card: LinearLayout? = null
    private var cardParams: WindowManager.LayoutParams? = null
    private val handler = Handler(Looper.getMainLooper())

    private var serverUrl = ""
    private var password = ""
    private var cookie = ""
    private var collapsed = false
    private var collapsedSide = "left"
    private val idleMillis by lazy {
        val v = getSharedPreferences("orderflow", MODE_PRIVATE).getString("idleSeconds", "15") ?: "15"
        (v.toLongOrNull() ?: 15L) * 1000
    }

    private val idleRunnable = Runnable { collapseToEdge() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        startForegroundNotification()
        val prefs = getSharedPreferences("orderflow", MODE_PRIVATE)
        serverUrl = prefs.getString("serverUrl", "") ?: ""
        password = prefs.getString("password", "") ?: ""
        showBubble()
        resetIdleTimer()
        Thread { loginAndRefresh() }.start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        removeIfExists(bubble)
        removeIfExists(card)
        removeIfExists(handle)
        super.onDestroy()
    }

    private fun removeIfExists(v: View?) {
        v?.let { runCatching { wm.removeView(it) } }
    }

    private fun startForegroundNotification() {
        val channelId = "orderflow_overlay"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(channelId, "待办悬浮球", NotificationManager.IMPORTANCE_MIN)
            getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
        }
        val stopIntent = Intent(this, OverlayService::class.java).setAction(ACTION_STOP)
        val stopPi = PendingIntent.getService(this, 1, stopIntent, PendingIntent.FLAG_IMMUTABLE)
        val mainIntent = Intent(this, Class.forName("com.orderflow.app.MainActivity"))
        val mainPi = PendingIntent.getActivity(this, 0, mainIntent, PendingIntent.FLAG_IMMUTABLE)
        val notification: Notification =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, channelId)
                    .setContentTitle("待办悬浮球运行中")
                    .setContentText("点这里关闭悬浮球")
                    .setContentIntent(stopPi)
                    .setSmallIcon(android.R.drawable.ic_menu_myplaces)
                    .setOngoing(true)
                    .build()
            } else {
                Notification.Builder(this)
                    .setContentTitle("待办悬浮球运行中")
                    .setContentIntent(mainPi)
                    .setSmallIcon(android.R.drawable.ic_menu_myplaces)
                    .setOngoing(true)
                    .build()
            }
        startForeground(NOTIFY_ID, notification)
    }

    // ---------- 悬浮球 ----------

    private fun overlayFlags(): Int =
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS

    private fun bubbleParams(): WindowManager.LayoutParams {
        val dm = resources.displayMetrics
        val size = dp(56)
        return WindowManager.LayoutParams(
            size, size,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            overlayFlags(),
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = dm.widthPixels - size - dp(8)
            y = dp(160)
        }
    }

    private fun roundedBg(color: String, radiusDp: Float): android.graphics.drawable.GradientDrawable =
        android.graphics.drawable.GradientDrawable().apply {
            setColor(Color.parseColor(color))
            cornerRadius = dp(radiusDp.toInt()).toFloat()
        }

    private fun showBubble() {
        if (bubble != null) return
        val size = dp(56)
        val ball = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = roundedBg("#EE20241F", 28f)
        }
        val count = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 20f
            gravity = Gravity.CENTER
            text = "…"
        }
        val label = TextView(this).apply {
            setTextColor(Color.parseColor("#E9C46A"))
            textSize = 9f
            gravity = Gravity.CENTER
            text = "待催办"
        }
        ball.addView(count)
        ball.addView(label)

        bubbleParams = bubbleParams()
        var downX = 0f; var downY = 0f
        var startX = 0; var startY = 0
        var dragged = false

        ball.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX; downY = event.rawY
                    bubbleParams?.let { startX = it.x; startY = it.y }
                    dragged = false
                    resetIdleTimer()
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - downX).toInt()
                    val dy = (event.rawY - downY).toInt()
                    if (abs(dx) > dp(6) || abs(dy) > dp(6)) dragged = true
                    if (dragged) {
                        bubbleParams?.let {
                            it.x = startX + dx
                            it.y = startY + dy
                            wm.updateViewLayout(ball, it)
                        }
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!dragged) {
                        toggleCard()
                    } else {
                        bubbleParams?.let { snapOnRelease(ball, it) }
                    }
                    true
                }
                else -> false
            }
        }

        bubble = ball
        wm.addView(ball, bubbleParams)
        Thread { loginAndRefresh() }.start()
    }

    /** 松手后：吸附最近边缘；拖到屏幕边缘则半隐成把手。 */
    private fun snapOnRelease(ball: View, params: WindowManager.LayoutParams) {
        val dm = resources.displayMetrics
        val centerX = params.x + ball.width / 2
        val side = if (centerX < dm.widthPixels / 2) "left" else "right"
        collapsedSide = side
        if (params.y < -dp(4) || params.y + ball.height > dm.heightPixels + dp(4)) {
            collapseToEdge()
            return
        }
        params.x = if (side == "left") dp(8) else dm.widthPixels - ball.width - dp(8)
        wm.updateViewLayout(ball, params)
        saveEdge(side)
    }

    // ---------- 半隐把手 ----------

    private fun collapseToEdge() {
        removeIfExists(bubble); bubble = null
        removeIfExists(card); card = null
        val dm = resources.displayMetrics
        val side = getSharedPreferences("orderflow", MODE_PRIVATE).getString("edge", "right") ?: "right"
        collapsedSide = side
        val handleView = TextView(this).apply {
            text = "◀"
            setTextColor(Color.WHITE)
            textSize = 12f
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#CC20241F"))
            setPadding(dp(4), dp(8), dp(4), dp(8))
        }
        val p = WindowManager.LayoutParams(
            dp(18), dp(40),
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            overlayFlags(),
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = if (side == "left") 0 else dm.widthPixels - dp(18)
            y = dm.heightPixels / 2
        }
        var downY = 0f; var startY = 0; var moved = false
        handleView.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> { downY = event.rawY; startY = p.y; moved = false; true }
                MotionEvent.ACTION_MOVE -> {
                    val dy = (event.rawY - downY).toInt()
                    if (abs(dy) > dp(6)) moved = true
                    if (moved) { p.y = startY + dy; wm.updateViewLayout(handleView, p) }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) restoreFromEdge() else saveHandleY(p.y)
                    true
                }
                else -> false
            }
        }
        handle = handleView
        handleParams = p
        collapsed = true
        wm.addView(handleView, p)
    }

    private fun saveHandleY(y: Int) {
        getSharedPreferences("orderflow", MODE_PRIVATE).edit().putInt("handleY", y).apply()
    }

    private fun saveEdge(side: String) {
        getSharedPreferences("orderflow", MODE_PRIVATE).edit().putString("edge", side).apply()
    }

    private fun restoreFromEdge() {
        removeIfExists(handle); handle = null
        collapsed = false
        showBubble()
    }

    // ---------- 空闲自动收起 ----------

    private fun resetIdleTimer() {
        handler.removeCallbacks(idleRunnable)
        handler.postDelayed(idleRunnable, idleMillis)
    }

    // ---------- 待办卡片 ----------

    private fun toggleCard() {
        if (card != null) {
            removeIfExists(card); card = null
            resetIdleTimer()
            return
        }
        val dm = resources.displayMetrics
        val width = minOf(dp(280), dm.widthPixels - dp(24))
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#FBFBF8", 16f)
            setPadding(dp(14), dp(12), dp(14), dp(12))
        }
        val title = TextView(this).apply {
            text = "待催办"
            setTextColor(Color.parseColor("#20241F"))
            textSize = 15f
        }
        layout.addView(title)

        // 项目选择：添加待办时必须选一个进行中的项目
        val spinner = android.widget.Spinner(this).apply { }
        val spinnerAdapter = android.widget.ArrayAdapter(
            this, android.R.layout.simple_spinner_dropdown_item, mutableListOf("加载项目中…")
        )
        spinner.adapter = spinnerAdapter
        layout.addView(spinner, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(40)))

        val scroll = ScrollView(this).apply { }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll.addView(list)
        layout.addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(210)))

        val input = EditText(this).apply {
            hint = "新待办内容（所属项目见上方选择）"
            textSize = 13f
            setSingleLine(true)
        }
        layout.addView(input, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        var selectedProjectId: String? = null
        spinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, pos: Int, id: Long) {
                selectedProjectId = if (pos >= 0 && projectPairs.isNotEmpty()) projectPairs[pos].first else null
            }
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) { }
        }

        val addBtn = Button(this).apply {
            text = "添加待办"
            textSize = 13f
            setOnClickListener {
                val text = input.text.toString().trim()
                val pid = selectedProjectId
                if (text.isEmpty()) return@setOnClickListener
                if (pid == null) {
                    Toast.makeText(this@OverlayService, "请先选择项目", Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }
                Thread {
                    if (apiPost("/api/tasks", """{"projectId":"$pid","title":${JSONObject.quote(text)}}""")) {
                        handler.post {
                            Toast.makeText(this@OverlayService, "已添加", Toast.LENGTH_SHORT).show()
                            input.text.clear()
                            loginAndRefresh()
                        }
                    } else {
                        handler.post { Toast.makeText(this@OverlayService, "添加失败", Toast.LENGTH_SHORT).show() }
                    }
                }.start()
            }
        }
        layout.addView(addBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        val loading = TextView(this).apply { text = "加载中…"; textSize = 12f }
        list.addView(loading)

        cardParams = WindowManager.LayoutParams(
            width, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            overlayFlags(),
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            // 卡片固定在屏幕内居中显示，避免贴边气泡坐标把卡片裁出屏幕
            x = maxOf(dp(8), (dm.widthPixels - width) / 2)
            y = dp(80)
        }
        card = layout
        wm.addView(layout, cardParams)

        Thread {
            loginAndRefresh()
            val arr = fetchTodos()
            val projects = fetchProjects()
            handler.post {
                list.removeAllViews()
                // 填充项目选择器（供添加待办选择）
                spinnerAdapter.clear()
                if (projects.isEmpty()) {
                    spinnerAdapter.add("（无进行中的项目）")
                    selectedProjectId = null
                } else {
                    for (pair in projects) {
                        spinnerAdapter.add(pair.second)
                    }
                    selectedProjectId = projects[0].first
                    spinner.setSelection(0)
                }
                spinnerAdapter.notifyDataSetChanged()
                if (arr.length() == 0) {
                    list.addView(TextView(this).apply { text = "没有未完成的待办"; textSize = 12f })
                }
                for (i in 0 until arr.length()) {
                    val t = arr.getJSONObject(i)
                    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(6), 0, dp(6)) }
                    val btn = Button(this).apply {
                        text = "完成"
                        textSize = 11f
                        setOnClickListener {
                            Thread {
                                apiPatch("/api/tasks/${t.getString("id")}", """{"done":true}""")
                                handler.post { loginAndRefresh() }
                            }.start()
                        }
                    }
                    row.addView(btn, LinearLayout.LayoutParams(dp(56), LinearLayout.LayoutParams.WRAP_CONTENT))
                    val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
                    col.addView(TextView(this).apply {
                        text = t.getString("title")
                        textSize = 13f
                        setTextColor(Color.parseColor("#20241F"))
                    })
                    col.addView(TextView(this).apply {
                        text = t.optString("_project", "")
                        textSize = 10f
                        setTextColor(Color.parseColor("#8A8F85"))
                    })
                    row.addView(col, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
                    list.addView(row)
                }
            }
        }.start()
    }

    // ---------- 服务端 HTTP ----------

    private fun http(method: String, path: String, body: String?): Pair<Int, String> {
        val conn = URL("$serverUrl$path").openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 5000
        conn.readTimeout = 8000
        if (cookie.isNotEmpty()) conn.setRequestProperty("Cookie", cookie)
        if (body != null) {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.outputStream.write(body.toByteArray())
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.let { BufferedReader(InputStreamReader(it)).use { r -> r.readText() } } ?: ""
        val setCookie = conn.getHeaderField("Set-Cookie")
        if (setCookie != null) cookie = setCookie.split(";").firstOrNull() ?: cookie
        return code to text
    }

    private fun loginAndRefresh() {
        if (serverUrl.isEmpty() || password.isEmpty()) return
        val (code, _) = http("POST", "/api/auth/login", """{"password":${JSONObject.quote(password)}}""")
        if (code != 200) return
        val (_, text) = http("GET", "/api/projects?status=open", null)
        val projects = runCatching { JSONArray(text) }.getOrDefault(JSONArray())
        var count = 0
        val titles = StringBuilder()
        for (i in 0 until projects.length()) {
            val pid = projects.getJSONObject(i).getString("id")
            val (_, ttext) = http("GET", "/api/tasks?projectId=$pid&done=false", null)
            val tasks = runCatching { JSONArray(ttext) }.getOrDefault(JSONArray())
            count += tasks.length()
            for (j in 0 until tasks.length()) {
                if (titles.isNotEmpty()) titles.append("\n")
                titles.append(tasks.getJSONObject(j).getString("title"))
            }
        }
        handler.post {
            bubble?.let { ball ->
                val tv = (ball.getChildAt(0) as? TextView)
                tv?.text = if (count > 99) "99+" else count.toString()
            }
        }
        latestTodos = collectTodos(projects)
    }

    private var latestTodos: JSONArray = JSONArray()
    private var projectPairs: List<Pair<String, String>> = emptyList()

    private fun fetchProjects(): List<Pair<String, String>> {
        val (_, text) = http("GET", "/api/projects?status=open", null)
        val arr = runCatching { JSONArray(text) }.getOrDefault(JSONArray())
        val out = mutableListOf<Pair<String, String>>()
        for (i in 0 until arr.length()) {
            out.add(arr.getJSONObject(i).getString("id") to arr.getJSONObject(i).getString("name"))
        }
        projectPairs = out
        return out
    }

    private fun collectTodos(projects: JSONArray): JSONArray {
        val out = JSONArray()
        for (i in 0 until projects.length()) {
            val pid = projects.getJSONObject(i).getString("id")
            val pname = projects.getJSONObject(i).getString("name")
            val (_, ttext) = http("GET", "/api/tasks?projectId=$pid&done=false", null)
            val tasks = runCatching { JSONArray(ttext) }.getOrDefault(JSONArray())
            for (j in 0 until tasks.length()) {
                val t = tasks.getJSONObject(j)
                t.put("_project", pname)
                out.put(t)
            }
        }
        return out
    }

    private fun fetchTodos(): JSONArray {
        val (_, text) = http("GET", "/api/projects?status=open", null)
        val projects = runCatching { JSONArray(text) }.getOrDefault(JSONArray())
        return collectTodos(projects)
    }

    private fun firstOpenProjectId(): String? {
        val (_, text) = http("GET", "/api/projects?status=open", null)
        val arr = runCatching { JSONArray(text) }.getOrDefault(JSONArray())
        return if (arr.length() > 0) arr.getJSONObject(0).getString("id") else null
    }

    private fun apiPost(path: String, body: String): Boolean = http("POST", path, body).first in 200..299
    private fun apiPatch(path: String, body: String): Boolean = http("PATCH", path, body).first in 200..299

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    companion object {
        const val ACTION_STOP = "com.orderflow.app.STOP_OVERLAY"
        const val NOTIFY_ID = 42

        fun start(context: android.content.Context) {
            context.startForegroundService(Intent(context, OverlayService::class.java))
        }

        fun stop(context: android.content.Context) {
            context.startService(Intent(context, OverlayService::class.java).setAction(ACTION_STOP))
        }
    }
}
