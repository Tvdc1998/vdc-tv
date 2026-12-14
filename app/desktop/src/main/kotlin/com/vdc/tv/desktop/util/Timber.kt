package com.vdc.tv.desktop.util

/**
 * Lightweight Timber stub for JVM desktop environment.
 * Replaces com.jakewharton.timber:timber without requiring Android classes/AAR.
 */
object Timber {

    abstract class Tree {
        abstract fun log(priority: Int, tag: String?, message: String, t: Throwable?)

        open fun v(message: String, vararg args: Any?) = log(2, null, format(message, args), null)
        open fun v(t: Throwable?, message: String, vararg args: Any?) = log(2, null, format(message, args), t)
        open fun v(t: Throwable?) = log(2, null, "", t)

        open fun d(message: String, vararg args: Any?) = log(3, null, format(message, args), null)
        open fun d(t: Throwable?, message: String, vararg args: Any?) = log(3, null, format(message, args), t)
        open fun d(t: Throwable?) = log(3, null, "", t)

        open fun i(message: String, vararg args: Any?) = log(4, null, format(message, args), null)
        open fun i(t: Throwable?, message: String, vararg args: Any?) = log(4, null, format(message, args), t)
        open fun i(t: Throwable?) = log(4, null, "", t)

        open fun w(message: String, vararg args: Any?) = log(5, null, format(message, args), null)
        open fun w(t: Throwable?, message: String, vararg args: Any?) = log(5, null, format(message, args), t)
        open fun w(t: Throwable?) = log(5, null, "", t)

        open fun e(message: String, vararg args: Any?) = log(6, null, format(message, args), null)
        open fun e(t: Throwable?, message: String, vararg args: Any?) = log(6, null, format(message, args), t)
        open fun e(t: Throwable?) = log(6, null, "", t)

        open fun wtf(message: String, vararg args: Any?) = log(7, null, format(message, args), null)
        open fun wtf(t: Throwable?, message: String, vararg args: Any?) = log(7, null, format(message, args), t)
        open fun wtf(t: Throwable?) = log(7, null, "", t)

        private fun format(message: String, args: Array<out Any?>): String {
            return if (args.isNotEmpty()) String.format(message, *args) else message
        }
    }

    open class DebugTree : Tree() {
        override fun log(priority: Int, tag: String?, message: String, t: Throwable?) {
            val level = when (priority) {
                2 -> "VERBOSE"
                3 -> "DEBUG"
                4 -> "INFO"
                5 -> "WARN"
                6 -> "ERROR"
                7 -> "ASSERT"
                else -> "LOG"
            }
            val prefix = if (tag != null) "[$level/$tag]" else "[$level]"
            if (priority >= 6) {
                System.err.println("$prefix $message")
                t?.printStackTrace(System.err)
            } else {
                println("$prefix $message")
                t?.printStackTrace(System.out)
            }
        }
    }

    private val forest = mutableListOf<Tree>()

    init {
        // Default to stdout debug tree if no custom tree planted
        forest.add(DebugTree())
    }

    fun plant(tree: Tree) {
        forest.clear()
        forest.add(tree)
    }

    fun uproot(tree: Tree) {
        forest.remove(tree)
    }

    fun uprootAll() {
        forest.clear()
    }

    fun v(message: String, vararg args: Any?) = forest.forEach { it.v(message, *args) }
    fun v(t: Throwable?, message: String, vararg args: Any?) = forest.forEach { it.v(t, message, *args) }
    fun v(t: Throwable?) = forest.forEach { it.v(t) }

    fun d(message: String, vararg args: Any?) = forest.forEach { it.d(message, *args) }
    fun d(t: Throwable?, message: String, vararg args: Any?) = forest.forEach { it.d(t, message, *args) }
    fun d(t: Throwable?) = forest.forEach { it.d(t) }

    fun i(message: String, vararg args: Any?) = forest.forEach { it.i(message, *args) }
    fun i(t: Throwable?, message: String, vararg args: Any?) = forest.forEach { it.i(t, message, *args) }
    fun i(t: Throwable?) = forest.forEach { it.i(t) }

    fun w(message: String, vararg args: Any?) = forest.forEach { it.w(message, *args) }
    fun w(t: Throwable?, message: String, vararg args: Any?) = forest.forEach { it.w(t, message, *args) }
    fun w(t: Throwable?) = forest.forEach { it.w(t) }

    fun e(message: String, vararg args: Any?) = forest.forEach { it.e(message, *args) }
    fun e(t: Throwable?, message: String, vararg args: Any?) = forest.forEach { it.e(t, message, *args) }
    fun e(t: Throwable?) = forest.forEach { it.e(t) }

    fun wtf(message: String, vararg args: Any?) = forest.forEach { it.wtf(message, *args) }
    fun wtf(t: Throwable?, message: String, vararg args: Any?) = forest.forEach { it.wtf(t, message, *args) }
    fun wtf(t: Throwable?) = forest.forEach { it.wtf(t) }
}
