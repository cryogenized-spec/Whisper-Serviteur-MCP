#include <jni.h>
#include <whisper.h>
#include <algorithm>
#include <cstdint>
#include <sstream>
#include <string>
#include <vector>

extern "C" JNIEXPORT jlong JNICALL
Java_org_serviteur_whisper_NativeWhisper_open(JNIEnv* env, jobject, jstring path) {
    const char* p = env->GetStringUTFChars(path, nullptr);
    if (!p) return 0;
    auto params = whisper_context_default_params();
    params.use_gpu = false;
    auto* ctx = whisper_init_from_file_with_params(p, params);
    env->ReleaseStringUTFChars(path, p);
    return reinterpret_cast<jlong>(ctx);
}

extern "C" JNIEXPORT void JNICALL
Java_org_serviteur_whisper_NativeWhisper_close(JNIEnv*, jobject, jlong handle) {
    if (handle) whisper_free(reinterpret_cast<whisper_context*>(handle));
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_org_serviteur_whisper_NativeWhisper_run(JNIEnv* env, jobject, jlong handle, jfloatArray samples, jint threads) {
    auto* ctx = reinterpret_cast<whisper_context*>(handle);
    if (!ctx) return nullptr;
    const auto n = env->GetArrayLength(samples);
    std::vector<float> pcm(n);
    env->GetFloatArrayRegion(samples, 0, n, pcm.data());
    if (env->ExceptionCheck()) return nullptr;
    auto p = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    p.n_threads = std::max(1, int(threads));
    p.language = "auto";
    p.translate = false;
    p.no_context = true;
    p.print_progress = false;
    p.print_realtime = false;
    p.print_timestamps = false;
    p.print_special = false;
    if (whisper_full(ctx, p, pcm.data(), n) != 0) return nullptr;
    std::ostringstream out;
    for (int i = 0; i < whisper_full_n_segments(ctx); ++i) {
        std::string t = whisper_full_get_segment_text(ctx, i);
        for (char& c : t) if (c == '\n' || c == '\r' || c == '\t') c = ' ';
        out << whisper_full_get_segment_t0(ctx, i) * 10 << '\t'
            << whisper_full_get_segment_t1(ctx, i) * 10 << '\t' << t << '\n';
    }
    const std::string result = out.str();
    auto bytes = env->NewByteArray(static_cast<jsize>(result.size()));
    if (bytes) env->SetByteArrayRegion(bytes, 0, static_cast<jsize>(result.size()), reinterpret_cast<const jbyte*>(result.data()));
    return bytes;
}
