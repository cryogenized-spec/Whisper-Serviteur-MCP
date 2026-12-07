package org.serviteur.whisper

class NativeWhisper {
    companion object { init { System.loadLibrary("serviteur_whisper") } }
    external fun open(path: String): Long
    external fun close(handle: Long)
    external fun run(handle: Long, samples: FloatArray, threads: Int): ByteArray?
}
