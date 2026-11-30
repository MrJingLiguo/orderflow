package com.orderflow.app

import android.content.Context
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/** 悬浮桥模块：设置页开关启停悬浮球；登录后同步配置给悬浮球（SharedPreferences 共享）。 */
class OrderFlowBubbleModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName() = "OrderFlowBubble"

    @ReactMethod
    fun start(promise: Promise) {
        try {
            if (!Settings.canDrawOverlays(reactContext)) {
                promise.reject("OVERLAY_PERMISSION_DENIED", "需要在系统设置中允许「显示在其他应用上层」")
                return
            }
            FloatingBubbleService.start(reactContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("START_FAILED", e.message)
        }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        try {
            FloatingBubbleService.stop(reactContext)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("STOP_FAILED", e.message)
        }
    }

    @ReactMethod
    fun status(promise: Promise) {
        val prefs = reactContext.getSharedPreferences("orderflow", Context.MODE_PRIVATE)
        val running = FloatingBubbleService.isRunning
        val configured = !prefs.getString("serverUrl", "").isNullOrEmpty()
        val map = com.facebook.react.bridge.Arguments.createMap()
        map.putBoolean("running", running)
        map.putBoolean("configured", configured)
        map.putBoolean("overlayPermission", Settings.canDrawOverlays(reactContext))
        promise.resolve(map)
    }

    /** RN 端登录成功后同步配置：悬浮球服务与 RN 应用共享同一 SharedPreferences。 */
    @ReactMethod
    fun saveConfig(serverUrl: String, password: String, token: String, promise: Promise) {
        try {
            reactContext.getSharedPreferences("orderflow", Context.MODE_PRIVATE).edit()
                .putString("serverUrl", serverUrl.trim())
                .putString("password", password)
                .putString("token", token)
                .apply()
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SAVE_FAILED", e.message)
        }
    }
}
