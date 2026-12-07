package org.serviteur.whisper

import android.content.Context
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import java.nio.ByteOrder

/** Original source is opened read-only. Only bounded, in-memory PCM windows are created. */
object AudioDecoder {
    fun decode(context: Context, uri: Uri, cancelled: () -> Boolean, window: (FloatArray, Long, Long) -> Unit) {
        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            extractor.setDataSource(context, uri, null)
            val track = (0 until extractor.trackCount).firstOrNull {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
            } ?: error("No audio track found")
            extractor.selectTrack(track)
            val format = extractor.getTrackFormat(track)
            val durationUs = if (format.containsKey(MediaFormat.KEY_DURATION)) format.getLong(MediaFormat.KEY_DURATION) else 0L
            var rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            var encoding = AudioFormat.ENCODING_PCM_16BIT
            format.setInteger(MediaFormat.KEY_PCM_ENCODING, encoding)
            val decoder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
            codec = decoder
            decoder.configure(format, null, null, 0)
            decoder.start()
            val info = MediaCodec.BufferInfo()
            var inputDone = false
            var outputDone = false
            var phase = 0L
            var sum = 0.0
            var count = 0
            var offset = 0L
            val buffer = FloatArray(60 * 16000)
            var used = 0
            fun emit(value: Float) {
                buffer[used++] = value
                if (used == buffer.size) {
                    window(buffer, offset * 1000 / 16000, durationUs / 1000)
                    offset += used
                    used = 0
                }
            }
            while (!outputDone && !cancelled()) {
                if (!inputDone) {
                    val idx = decoder.dequeueInputBuffer(10000)
                    if (idx >= 0) {
                        val input = decoder.getInputBuffer(idx)!!
                        input.clear()
                        val size = extractor.readSampleData(input, 0)
                        if (size < 0) {
                            decoder.queueInputBuffer(idx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            decoder.queueInputBuffer(idx, 0, size, extractor.sampleTime, 0)
                            extractor.advance()
                        }
                    }
                }
                when (val idx = decoder.dequeueOutputBuffer(info, 10000)) {
                    MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val f = decoder.outputFormat
                        rate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                        channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                        encoding = if (f.containsKey(MediaFormat.KEY_PCM_ENCODING)) f.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT
                        require(rate > 0 && channels > 0)
                        require(encoding == AudioFormat.ENCODING_PCM_16BIT || encoding == AudioFormat.ENCODING_PCM_FLOAT) { "Unsupported decoded PCM format" }
                        phase = 0; sum = 0.0; count = 0
                    }
                    else -> if (idx >= 0) {
                        try {
                            val b = decoder.getOutputBuffer(idx)!!.order(ByteOrder.LITTLE_ENDIAN)
                            b.position(info.offset); b.limit(info.offset + info.size)
                            val bytes = if (encoding == AudioFormat.ENCODING_PCM_FLOAT) 4 else 2
                            while (b.remaining() >= channels * bytes && !cancelled()) {
                                var mono = 0.0
                                repeat(channels) {
                                    mono += if (bytes == 4) b.getFloat().toDouble() else b.getShort() / 32768.0
                                }
                                mono /= channels
                                sum += mono; count++
                                phase += 16000
                                if (phase >= rate) {
                                    val value = (sum / count).coerceIn(-1.0, 1.0).toFloat()
                                    while (phase >= rate) { emit(value); phase -= rate }
                                    sum = 0.0; count = 0
                                }
                            }
                            outputDone = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                        } finally { decoder.releaseOutputBuffer(idx, false) }
                    }
                }
            }
            if (!cancelled() && used > 0) window(buffer.copyOf(used), offset * 1000 / 16000, durationUs / 1000)
        } finally {
            codec?.let { runCatching { it.stop() }; it.release() }
            extractor.release()
        }
    }
}
