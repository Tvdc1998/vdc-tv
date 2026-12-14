package com.vdc.tv.desktop.stub

import com.vdc.tv.desktop.util.Timber

/**
 * Stub for Android WorkManager.
 *
 * On desktop, background tasks would use Kotlin coroutines with
 * CoroutineScope tied to the application lifecycle.
 *
 * TODO: Replace with a coroutine-based scheduler that can run
 *       periodic sync tasks (user data sync, image pre-fetching, etc.)
 */
class DesktopWorkManager {

    data class WorkRequest(
        val id: String,
        val workerClass: String,
        val inputData: Map<String, Any> = emptyMap(),
    )

    private val pendingWork = mutableListOf<WorkRequest>()

    /**
     * Stub: would enqueue a background task.
     */
    fun enqueue(request: WorkRequest) {
        pendingWork.add(request)
        Timber.i("Desktop WorkManager stub: enqueued ${request.workerClass} (id=${request.id})")
        // TODO: Launch a coroutine to execute the work
    }

    /**
     * Stub: would begin unique work (like Android's beginUniqueWork).
     */
    fun beginUniqueWork(uniqueName: String, request: WorkRequest) {
        // Remove existing work with the same name
        pendingWork.removeAll { it.id == uniqueName }
        val namedRequest = request.copy(id = uniqueName)
        pendingWork.add(namedRequest)
        Timber.i("Desktop WorkManager stub: unique work '$uniqueName' enqueued")
    }

    /**
     * Stub: would cancel all work.
     */
    fun cancelAll() {
        pendingWork.clear()
        Timber.i("Desktop WorkManager stub: all work cancelled")
    }
}
