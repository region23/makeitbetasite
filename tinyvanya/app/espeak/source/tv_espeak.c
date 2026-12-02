/* SPDX-License-Identifier: GPL-3.0-or-later (links eSpeak NG). Copyright 2026 Tiny Vanya authors. Built by build.sh. */
/* Text -> eSpeak NG IPA phonemes, exactly as phonemizer's EspeakWrapper.text_to_phonemes calls it:
   UTF-8 text, phoneme mode ('_' << 8) | 0x02, one call per clause, clauses joined by a space. */
#include <stdlib.h>
#include <string.h>
#include <espeak-ng/speak_lib.h>

static char *result = NULL;

int tv_init(const char *data_path, const char *voice) {
    if (espeak_Initialize(AUDIO_OUTPUT_SYNCHRONOUS, 0, data_path, 0) <= 0) return -1;
    return espeak_SetVoiceByName(voice) == EE_OK ? 0 : -2;
}

const char *tv_phonemize(const char *text) {
    size_t size = 0, cap = 256;
    free(result);
    result = malloc(cap);
    result[0] = 0;
    const void *ptr = text;
    while (ptr != NULL) {
        const char *ph = espeak_TextToPhonemes(&ptr, espeakCHARS_UTF8, ('_' << 8) | 0x02);
        if (ph && ph[0]) {
            size_t n = strlen(ph);
            while (size + n + 2 > cap) { cap *= 2; result = realloc(result, cap); }
            if (size) result[size++] = ' ';
            memcpy(result + size, ph, n);
            size += n;
            result[size] = 0;
        }
    }
    return result;
}

const char *tv_version(void) { return espeak_Info(NULL); }
