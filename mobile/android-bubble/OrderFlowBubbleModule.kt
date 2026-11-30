package com.orderflow.app

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/** 悬浮球原生模块：设置页里的开关通过它启动/停止悬浮球服务。 */
class OrderFlowBubbleModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName() = "OrderFlowBubble"

    @ReactMethod
    fun start(promise: Promise) {
        try {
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
        promise.resolve(true)
    }
}
