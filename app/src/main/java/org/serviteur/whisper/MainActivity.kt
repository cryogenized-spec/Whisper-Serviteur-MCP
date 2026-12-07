package org.serviteur.whisper

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.*
import java.io.File

class MainActivity : Activity() {
    private var audio: Uri? = null
    private var model: Uri? = null
    private lateinit var audioLabel: TextView
    private lateinit var modelLabel: TextView
    private lateinit var status: TextView
    private lateinit var start: Button
    private lateinit var export: Button
    private lateinit var exportPartial: Button
    private val handler = Handler(Looper.getMainLooper())
    private val refresh = object : Runnable {
        override fun run() {
            status.text = if (TranscriptionService.running) TranscriptionService.status else File(filesDir, "status.txt").takeIf { it.exists() }?.readText() ?: "Ready"
            start.isEnabled = !TranscriptionService.running && audio != null && model != null
            export.isEnabled = !TranscriptionService.running && File(filesDir, "transcript.txt").exists()
            exportPartial.isEnabled = !TranscriptionService.running && File(filesDir, "transcript-partial.txt").exists()
            handler.postDelayed(this, 1000)
        }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("selection", MODE_PRIVATE)
        audio = prefs.getString("audio", null)?.let(Uri::parse)
        model = prefs.getString("model", null)?.let(Uri::parse)
        val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32, 48, 32, 32) }
        fun label(value: String, size: Float = 16f): TextView = TextView(this).apply { text = value; textSize = size; column.addView(this) }
        fun button(value: String, action: () -> Unit): Button = Button(this).apply { text = value; setOnClickListener { action() }; column.addView(this) }
        label("Whisper Serviteur", 28f)
        label("Offline meeting transcription • CPU preview")
        label("Choose a multilingual whisper.cpp GGML model (.bin), then an original audio file. Audio is never uploaded.")
        button("Select model") { pick(11, "*/*") }
        modelLabel = label(model?.lastPathSegment ?: "No model selected")
        button("Select original audio") { pick(12, "audio/*") }
        audioLabel = label(audio?.lastPathSegment ?: "No audio selected")
        start = button("Transcribe locally") {
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 20)
            }
            startForegroundService(Intent(this, TranscriptionService::class.java).putExtra("audio", audio.toString()).putExtra("model", model.toString()))
        }
        button("Cancel after current inference window") { if (TranscriptionService.running) startService(Intent(this, TranscriptionService::class.java).setAction("cancel")) }
        status = label("Ready")
        export = button("Export last complete transcript") { save(13) }
        exportPartial = button("Export partial transcript") { save(14) }
        label("Preview: single active job; no speaker labels, automatic recovery or GPU acceleration yet. A new job replaces the previous partial output.")
        setContentView(ScrollView(this).apply { addView(column) })
    }
    private fun pick(code: Int, mime: String) {
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), code)
    }
    private fun save(code: Int) {
        startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("text/plain").putExtra(Intent.EXTRA_TITLE, if (code == 13) "meeting-transcript.txt" else "meeting-transcript-partial.txt"), code)
    }
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        try {
            if (requestCode == 11 || requestCode == 12) {
                contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                val key = if (requestCode == 11) "model" else "audio"
                getSharedPreferences("selection", MODE_PRIVATE).edit().putString(key, uri.toString()).apply()
                if (requestCode == 11) { model = uri; modelLabel.text = uri.lastPathSegment }
                else { audio = uri; audioLabel.text = uri.lastPathSegment }
            } else if (requestCode == 13 || requestCode == 14) {
                val file = File(filesDir, if (requestCode == 13) "transcript.txt" else "transcript-partial.txt")
                contentResolver.openOutputStream(uri, "wt")!!.use { out -> file.inputStream().use { it.copyTo(out) } }
                Toast.makeText(this, "Transcript exported", Toast.LENGTH_LONG).show()
            }
        } catch (e: Exception) { Toast.makeText(this, e.message ?: "File operation failed", Toast.LENGTH_LONG).show() }
    }
    override fun onStart() { super.onStart(); handler.post(refresh) }
    override fun onStop() { handler.removeCallbacks(refresh); super.onStop() }
}
