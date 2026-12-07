package org.serviteur.whisper

import android.app.*
import android.content.Intent
import android.net.Uri
import android.os.IBinder
import android.os.PowerManager
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors

class TranscriptionService : Service() {
    companion object {
        @Volatile var running = false
        @Volatile var cancel = false
        @Volatile var status = "Ready"
        const val CHANNEL = "transcription"
        const val ID = 42
        fun timestamp(ms: Long): String = String.format(Locale.ROOT, "%02d:%02d:%02d.%03d", ms / 3600000, ms / 60000 % 60, ms / 1000 % 60, ms % 1000)
    }
    private val executor = Executors.newSingleThreadExecutor()
    override fun onBind(intent: Intent?): IBinder? = null
    private fun notification(message: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, TranscriptionService::class.java).setAction("cancel"), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("Whisper Serviteur").setContentText(message).setContentIntent(open)
            .setOngoing(true).addAction(Notification.Action.Builder(null, "Cancel", stop).build()).build()
    }
    private fun report(message: String) {
        status = message
        File(filesDir, "status.txt").writeText(message)
        getSystemService(NotificationManager::class.java).notify(ID, notification(message))
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "cancel") { cancel = true; if (!running) stopSelf(); return START_NOT_STICKY }
        if (running) return START_NOT_STICKY
        val source = intent?.getStringExtra("audio")
        val model = intent?.getStringExtra("model")
        if (source == null || model == null) { stopSelf(); return START_NOT_STICKY }
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Offline transcription", NotificationManager.IMPORTANCE_LOW))
        running = true; cancel = false
        startForeground(ID, notification("Preparing model"))
        executor.execute {
            val lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "WhisperServiteur:transcription")
            val output = File(filesDir, "transcript-partial.txt")
            try {
                lock.acquire()
                report("Preparing model")
                val models = File(filesDir, "models").apply { mkdirs() }
                val modelFile = File(models, "selected.bin")
                val temp = File(models, "selected.tmp")
                contentResolver.openInputStream(Uri.parse(model))!!.use { input ->
                    temp.outputStream().use { out -> input.copyTo(out) }
                }
                check(temp.renameTo(modelFile)) { "Could not store selected model" }
                if (cancel) error("Cancelled")
                val native = NativeWhisper()
                val handle = native.open(modelFile.absolutePath)
                check(handle != 0L) { "Whisper could not open the model" }
                try {
                    output.bufferedWriter(Charsets.UTF_8).use { writer ->
                        AudioDecoder.decode(this, Uri.parse(source), { cancel }) { pcm, start, duration ->
                            if (!cancel) {
                                report("Transcribing " + timestamp(start) + if (duration > 0) " / " + timestamp(duration) else "")
                                val result = native.run(handle, pcm, Runtime.getRuntime().availableProcessors().coerceIn(1, 4))
                                    ?: error("Whisper inference failed")
                                val end = start + pcm.size * 1000L / 16000
                                result.toString(Charsets.UTF_8).lineSequence().filter { it.isNotBlank() }.forEach { line ->
                                    val parts = line.split('\t', limit = 3)
                                    if (parts.size == 3) {
                                        val t0 = (start + parts[0].toLong()).coerceIn(start, end)
                                        val t1 = (start + parts[1].toLong()).coerceIn(t0, end)
                                        writer.write("[${timestamp(t0)} – ${timestamp(t1)}] ${parts[2].trim()}\n")
                                    }
                                }
                                writer.flush()
                            }
                        }
                    }
                    if (cancel) report("Cancelled — partial transcript retained")
                    else {
                        check(output.renameTo(File(filesDir, "transcript.txt"))) { "Could not finalize transcript" }
                        report("Complete — transcript ready to export")
                    }
                } finally { native.close(handle) }
            } catch (e: Throwable) {
                report(if (cancel) "Cancelled — partial transcript may be available" else "Failed: " + (e.message ?: e.javaClass.simpleName))
            } finally {
                if (lock.isHeld) lock.release()
                running = false
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }
    override fun onDestroy() { cancel = true; executor.shutdown(); super.onDestroy() }
}
