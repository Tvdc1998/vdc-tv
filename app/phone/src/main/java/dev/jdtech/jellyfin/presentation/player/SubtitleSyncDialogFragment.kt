package com.vdc.tv.presentation.player

import android.app.Dialog
import android.os.Bundle
import android.view.LayoutInflater
import android.widget.Button
import android.widget.TextView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.fragment.app.DialogFragment
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.vdc.tv.R
import com.vdc.tv.player.local.R as PlayerLocalR
import com.vdc.tv.player.local.presentation.PlayerViewModel

class SubtitleSyncDialogFragment(private val viewModel: PlayerViewModel) : DialogFragment() {
    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        return activity?.let { activity ->
            val inflater = LayoutInflater.from(activity)
            val view = inflater.inflate(R.layout.dialog_subtitle_sync, null)

            val btnMinus = view.findViewById<Button>(R.id.btn_minus)
            val btnPlus = view.findViewById<Button>(R.id.btn_plus)
            val tvDelayValue = view.findViewById<TextView>(R.id.tv_delay_value)

            fun updateText(delay: Double) {
                tvDelayValue.text = activity.getString(PlayerLocalR.string.subtitle_delay_value, delay)
            }

            var currentDelay = viewModel.uiState.value.subtitleDelay
            updateText(currentDelay)

            btnMinus.setOnClickListener {
                currentDelay -= 0.1
                viewModel.setSubtitleDelay(currentDelay)
                updateText(currentDelay)
            }

            btnPlus.setOnClickListener {
                currentDelay += 0.1
                viewModel.setSubtitleDelay(currentDelay)
                updateText(currentDelay)
            }

            MaterialAlertDialogBuilder(activity)
                .setTitle(activity.getString(PlayerLocalR.string.subtitle_sync))
                .setView(view)
                .setPositiveButton(activity.getString(android.R.string.ok)) { dialog, _ ->
                    dialog.dismiss()
                }
                .create()
        } ?: throw IllegalStateException("Activity cannot be null")
    }

    override fun onDestroy() {
        super.onDestroy()
        // Fix for hiding the system bars on API < 30
        activity?.window?.let {
            WindowCompat.getInsetsController(it, it.decorView).apply {
                systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            }
        }
    }
}
