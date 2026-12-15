package com.vdc.webtv

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import java.io.IOException

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.decorView.setBackgroundColor(Color.parseColor("#09090D"))

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#09090D"))
            isFocusable = true
            isFocusableInTouchMode = true
            overScrollMode = View.OVER_SCROLL_NEVER

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                allowFileAccess = true
                useWideViewPort = true
                loadWithOverviewMode = true
                textZoom = 100
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                cacheMode = WebSettings.LOAD_DEFAULT
            }
            setInitialScale(0)

            webChromeClient =
                object : WebChromeClient() {
                    // Player errors are logged by the web app; forward them to logcat
                    // so playback problems are visible in Android Studio.
                    override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                        Log.d("WebTV", "${message.message()} (${message.sourceId()}:${message.lineNumber()})")
                        return true
                    }
                }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?,
                ): WebResourceResponse? {
                    val uri = request?.url ?: return null
                    if (uri.host != ASSET_HOST) return null
                    val rawPath = (uri.path ?: "/index.html").trimStart('/')
                    val assetPath = "web/" + rawPath.ifEmpty { "index.html" }
                    return try {
                        val stream = assets.open(assetPath)
                        WebResourceResponse(mimeTypeFor(assetPath), "UTF-8", stream)
                    } catch (_: IOException) {
                        null
                    }
                }
            }
        }

        WebView.setWebContentsDebuggingEnabled(true)
        setContentView(webView)
        webView.requestFocus()
        webView.loadUrl("http://$ASSET_HOST/index.html")

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    webView.evaluateJavascript(
                        "(function(){var e=new KeyboardEvent('keydown',{key:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true});window.dispatchEvent(e);document.dispatchEvent(e);})();",
                        null,
                    )
                }
            },
        )
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
            onBackPressedDispatcher.onBackPressed()
            return true
        }
        val mapped = mapRemoteKey(event.keyCode)
        if (mapped != null) {
            if (event.action == KeyEvent.ACTION_DOWN) {
                dispatchJsKey(mapped.first, mapped.second)
            }
            // Consume both down and up so the WebView does not also run its own
            // native focus navigation on top of the app's spatial focus manager.
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    /** Android TV / Chromecast remote keys mapped to DOM keyboard keys. */
    private fun mapRemoteKey(keyCode: Int): Pair<String, Int>? =
        when (keyCode) {
            KeyEvent.KEYCODE_DPAD_UP -> "ArrowUp" to 38
            KeyEvent.KEYCODE_DPAD_DOWN -> "ArrowDown" to 40
            KeyEvent.KEYCODE_DPAD_LEFT -> "ArrowLeft" to 37
            KeyEvent.KEYCODE_DPAD_RIGHT -> "ArrowRight" to 39
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> "Enter" to 13
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "MediaPlayPause" to 85
            KeyEvent.KEYCODE_MEDIA_PLAY -> "MediaPlay" to 126
            KeyEvent.KEYCODE_MEDIA_PAUSE -> "MediaPause" to 127
            KeyEvent.KEYCODE_MEDIA_STOP -> "MediaStop" to 86
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "MediaFastForward" to 90
            KeyEvent.KEYCODE_MEDIA_REWIND -> "MediaRewind" to 89
            else -> null
        }

    private fun dispatchJsKey(key: String, keyCode: Int) {
        val js =
            "(function(){var e=new KeyboardEvent('keydown',{key:'$key',keyCode:$keyCode,which:$keyCode,bubbles:true,cancelable:true});document.dispatchEvent(e);})();"
        webView.evaluateJavascript(js, null)
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        webView.requestFocus()
    }

    override fun onPause() {
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    private fun mimeTypeFor(path: String): String {
        val lower = path.lowercase()
        return when {
            lower.endsWith(".html") -> "text/html"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
            lower.endsWith(".css") -> "text/css"
            lower.endsWith(".json") -> "application/json"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".xml") -> "application/xml"
            else -> "application/octet-stream"
        }
    }

    companion object {
        private const val ASSET_HOST = "vdc.local"
    }
}
