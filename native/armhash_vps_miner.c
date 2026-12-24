#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#define _POSIX_C_SOURCE 200809L
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <pthread.h>
#include <time.h>
#include <unistd.h>
#include <errno.h>

#ifdef __linux__
#include <sched.h>
#include <sys/mman.h>
#include <sys/resource.h>
#endif

#if defined(__x86_64__) || defined(_M_X64) || defined(__SSE2__)
#include <immintrin.h>
#endif

#if defined(__aarch64__) || defined(__ARM_NEON)
#include <arm_neon.h>
#endif

static inline uint32_t rotr32(uint32_t x, int n) {
    return (x >> n) | (x << (32 - n));
}

static inline uint32_t rotl32(uint32_t x, int n) {
    return (x << n) | (x >> (32 - n));
}

static inline uint32_t load_be32(const uint8_t *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}

static inline uint32_t load_le32(const uint8_t *p) {
    uint32_t v;
    memcpy(&v, p, 4);
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_BIG_ENDIAN__
    return __builtin_bswap32(v);
#else
    return v;
#endif
}

static inline void store_le32(uint8_t *p, uint32_t v) {
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_BIG_ENDIAN__
    v = __builtin_bswap32(v);
#endif
    memcpy(p, &v, 4);
}

static const uint32_t SHA256_K[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
};

static const uint32_t SHA256_IV[8] = {
    0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
    0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
};

static inline void sha256_compress_words(uint32_t state[8], uint32_t w[64]) {
    for (int i = 16; i < 64; i++) {
        uint32_t w15 = w[i - 15];
        uint32_t s0 = rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >> 3);
        uint32_t w2 = w[i - 2];
        uint32_t s1 = rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }

    uint32_t a = state[0], b = state[1], c = state[2], d = state[3];
    uint32_t e = state[4], f = state[5], g = state[6], h = state[7];

    for (int i = 0; i < 64; i++) {
        uint32_t S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
        uint32_t ch = (e & f) ^ ((~e) & g);
        uint32_t temp1 = h + S1 + ch + SHA256_K[i] + w[i];
        uint32_t S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
        uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        uint32_t temp2 = S0 + maj;

        h = g;
        g = f;
        f = e;
        e = d + temp1;
        d = c;
        c = b;
        b = a;
        a = temp1 + temp2;
    }

    state[0] += a; state[1] += b; state[2] += c; state[3] += d;
    state[4] += e; state[5] += f; state[6] += g; state[7] += h;
}

#if defined(__AVX2__)
#define AVX2_ROTR32(x, r) _mm256_or_si256(_mm256_srli_epi32((x), (r)), _mm256_slli_epi32((x), 32 - (r)))
static inline void sha256_compress_8x_avx2(__m256i st[8], __m256i w[16]) {
    __m256i a = st[0], b = st[1], c = st[2], d = st[3];
    __m256i e = st[4], f = st[5], g = st[6], h = st[7];

    for (int i = 0; i < 64; i++) {
        __m256i wi;
        if (i < 16) {
            wi = w[i];
        } else {
            __m256i w15 = w[(i - 15) & 15];
            __m256i s0 = _mm256_xor_si256(
                _mm256_xor_si256(AVX2_ROTR32(w15, 7), AVX2_ROTR32(w15, 18)),
                _mm256_srli_epi32(w15, 3)
            );
            __m256i w2 = w[(i - 2) & 15];
            __m256i s1 = _mm256_xor_si256(
                _mm256_xor_si256(AVX2_ROTR32(w2, 17), AVX2_ROTR32(w2, 19)),
                _mm256_srli_epi32(w2, 10)
            );
            wi = _mm256_add_epi32(
                _mm256_add_epi32(w[i & 15], s0),
                _mm256_add_epi32(w[(i - 7) & 15], s1)
            );
            w[i & 15] = wi;
        }

        __m256i S1 = _mm256_xor_si256(
            _mm256_xor_si256(AVX2_ROTR32(e, 6), AVX2_ROTR32(e, 11)),
            AVX2_ROTR32(e, 25)
        );
        __m256i ch = _mm256_xor_si256(_mm256_and_si256(e, f), _mm256_andnot_si256(e, g));
        __m256i temp1 = _mm256_add_epi32(
            _mm256_add_epi32(h, S1),
            _mm256_add_epi32(_mm256_add_epi32(ch, _mm256_set1_epi32((int)SHA256_K[i])), wi)
        );
        __m256i S0 = _mm256_xor_si256(
            _mm256_xor_si256(AVX2_ROTR32(a, 2), AVX2_ROTR32(a, 13)),
            AVX2_ROTR32(a, 22)
        );
        __m256i maj = _mm256_xor_si256(
            _mm256_and_si256(a, b),
            _mm256_and_si256(_mm256_xor_si256(a, b), c)
        );
        __m256i temp2 = _mm256_add_epi32(S0, maj);

        h = g;
        g = f;
        f = e;
        e = _mm256_add_epi32(d, temp1);
        d = c;
        c = b;
        b = a;
        a = _mm256_add_epi32(temp1, temp2);
    }

    st[0] = _mm256_add_epi32(st[0], a);
    st[1] = _mm256_add_epi32(st[1], b);
    st[2] = _mm256_add_epi32(st[2], c);
    st[3] = _mm256_add_epi32(st[3], d);
    st[4] = _mm256_add_epi32(st[4], e);
    st[5] = _mm256_add_epi32(st[5], f);
    st[6] = _mm256_add_epi32(st[6], g);
    st[7] = _mm256_add_epi32(st[7], h);
}
#undef AVX2_ROTR32
#elif defined(__aarch64__) && defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
#define NEON_ROTR32(x, r) vsriq_n_u32(vshlq_n_u32((x), 32 - (r)), (x), (r))
static inline void sha256_compress_4x_neon(uint32x4_t st[8], uint32x4_t w[16]) {
    uint32x4_t a = st[0], b = st[1], c = st[2], d = st[3];
    uint32x4_t e = st[4], f = st[5], g = st[6], h = st[7];

    for (int i = 0; i < 64; i++) {
        uint32x4_t wi;
        if (i < 16) {
            wi = w[i];
        } else {
            uint32x4_t w15 = w[(i - 15) & 15];
            uint32x4_t s0 = veorq_u32(
                veorq_u32(NEON_ROTR32(w15, 7), NEON_ROTR32(w15, 18)),
                vshrq_n_u32(w15, 3)
            );
            uint32x4_t w2 = w[(i - 2) & 15];
            uint32x4_t s1 = veorq_u32(
                veorq_u32(NEON_ROTR32(w2, 17), NEON_ROTR32(w2, 19)),
                vshrq_n_u32(w2, 10)
            );
            wi = vaddq_u32(
                vaddq_u32(w[i & 15], s0),
                vaddq_u32(w[(i - 7) & 15], s1)
            );
            w[i & 15] = wi;
        }

        uint32x4_t S1 = veorq_u32(
            veorq_u32(NEON_ROTR32(e, 6), NEON_ROTR32(e, 11)),
            NEON_ROTR32(e, 25)
        );
        uint32x4_t ch = vbslq_u32(e, f, g);
        uint32x4_t temp1 = vaddq_u32(
            vaddq_u32(h, S1),
            vaddq_u32(vaddq_u32(ch, vdupq_n_u32(SHA256_K[i])), wi)
        );
        uint32x4_t S0 = veorq_u32(
            veorq_u32(NEON_ROTR32(a, 2), NEON_ROTR32(a, 13)),
            NEON_ROTR32(a, 22)
        );
        uint32x4_t maj = vbslq_u32(veorq_u32(a, b), c, a);
        uint32x4_t temp2 = vaddq_u32(S0, maj);

        h = g;
        g = f;
        f = e;
        e = vaddq_u32(d, temp1);
        d = c;
        c = b;
        b = a;
        a = vaddq_u32(temp1, temp2);
    }

    st[0] = vaddq_u32(st[0], a);
    st[1] = vaddq_u32(st[1], b);
    st[2] = vaddq_u32(st[2], c);
    st[3] = vaddq_u32(st[3], d);
    st[4] = vaddq_u32(st[4], e);
    st[5] = vaddq_u32(st[5], f);
    st[6] = vaddq_u32(st[6], g);
    st[7] = vaddq_u32(st[7], h);
}
#undef NEON_ROTR32
#endif

static inline void sha256_compress_block(uint32_t state[8], const uint8_t *blk) {
    uint32_t w[64];
    for (int i = 0; i < 16; i++) {
        w[i] = load_be32(blk + i * 4);
    }
    sha256_compress_words(state, w);
}

static void sha256_finalize_state(uint32_t state[8], const uint8_t *tail, size_t tail_len, uint64_t total_bits) {
    uint8_t pad[128];
    size_t total_pad = tail_len < 56 ? 64 : 128;
    memset(pad, 0, total_pad);
    if (tail_len > 0) memcpy(pad, tail, tail_len);
    pad[tail_len] = 0x80;
    for (int i = 0; i < 8; i++) {
        pad[total_pad - 1 - i] = (uint8_t)((total_bits >> (i * 8)) & 0xffu);
    }
    sha256_compress_block(state, pad);
    if (total_pad == 128) sha256_compress_block(state, pad + 64);
}

static inline void sha256_state_to_bytes(const uint32_t state[8], uint8_t out[32]) {
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
    for (int i = 0; i < 8; i++) {
        uint32_t be = __builtin_bswap32(state[i]);
        memcpy(out + i * 4, &be, 4);
    }
#else
    for (int i = 0; i < 8; i++) {
        uint32_t v = state[i];
        out[i * 4] = (uint8_t)((v >> 24) & 0xffu);
        out[i * 4 + 1] = (uint8_t)((v >> 16) & 0xffu);
        out[i * 4 + 2] = (uint8_t)((v >> 8) & 0xffu);
        out[i * 4 + 3] = (uint8_t)(v & 0xffu);
    }
#endif
}

static inline void sha256_hdr80_with_midstate_words(const uint32_t mid[8], uint32_t w0, uint32_t w1, uint32_t w2, uint32_t nonce_le, uint8_t out[32]) {
    uint32_t st[8];
    uint32_t w[64];
    memcpy(st, mid, 32);
    w[0] = w0;
    w[1] = w1;
    w[2] = w2;
    w[3] = __builtin_bswap32(nonce_le);
    w[4] = 0x80000000u;
    for (int i = 5; i < 15; i++) w[i] = 0u;
    w[15] = 640u;
    sha256_compress_words(st, w);
    sha256_state_to_bytes(st, out);
}

static inline void sha256_hdr80_with_midstate(const uint32_t mid[8], const uint8_t tail16[16], uint8_t out[32]) {
    uint32_t st[8];
    uint32_t w[64];
    memcpy(st, mid, 32);
    w[0] = load_be32(tail16);
    w[1] = load_be32(tail16 + 4);
    w[2] = load_be32(tail16 + 8);
    w[3] = load_be32(tail16 + 12);
    w[4] = 0x80000000u;
    for (int i = 5; i < 15; i++) w[i] = 0u;
    w[15] = 640u;
    sha256_compress_words(st, w);
    sha256_state_to_bytes(st, out);
}

static void hmac_sha256_64key_32msg(const uint8_t key[64], const uint8_t msg[32], uint8_t out[32]) {
    uint8_t ipad[64], opad[64];
    for (int i = 0; i < 64; i++) {
        ipad[i] = key[i] ^ 0x36u;
        opad[i] = key[i] ^ 0x5cu;
    }

    uint32_t st[8];
    uint32_t w[64];
    memcpy(st, SHA256_IV, 32);
    sha256_compress_block(st, ipad);

    for (int i = 0; i < 8; i++) w[i] = load_be32(msg + i * 4);
    w[8] = 0x80000000u;
    for (int i = 9; i < 15; i++) w[i] = 0u;
    w[15] = 768u;
    sha256_compress_words(st, w);

    for (int i = 0; i < 8; i++) w[i] = st[i];
    w[8] = 0x80000000u;
    for (int i = 9; i < 15; i++) w[i] = 0u;
    w[15] = 768u;

    memcpy(st, SHA256_IV, 32);
    sha256_compress_block(st, opad);
    sha256_compress_words(st, w);
    sha256_state_to_bytes(st, out);
}

static void pbkdf2_sha256_32pass_iter1(const uint8_t pass[32], const uint8_t *salt, size_t salt_len, uint8_t *dk, size_t dk_len) {
    uint8_t ipad[64], opad[64];
    for (int i = 0; i < 32; i++) {
        ipad[i] = pass[i] ^ 0x36u;
        opad[i] = pass[i] ^ 0x5cu;
    }
    memset(ipad + 32, 0x36, 32);
    memset(opad + 32, 0x5c, 32);

    uint32_t inner_mid[8], outer_mid[8];
    memcpy(inner_mid, SHA256_IV, 32);
    sha256_compress_block(inner_mid, ipad);
    memcpy(outer_mid, SHA256_IV, 32);
    sha256_compress_block(outer_mid, opad);

    size_t salt_off = 0;
    while (salt_off + 64 <= salt_len) {
        sha256_compress_block(inner_mid, salt + salt_off);
        salt_off += 64;
    }
    size_t salt_rem = salt_len - salt_off;
    uint64_t inner_bits = (uint64_t)(64 + salt_len + 4) * 8ULL;
    uint32_t blocks = (uint32_t)((dk_len + 31) / 32);

    if (salt_rem < 52) {
        uint8_t pad[64];
        memset(pad, 0, sizeof(pad));
        if (salt_rem > 0) memcpy(pad, salt + salt_off, salt_rem);
        pad[salt_rem + 4] = 0x80u;
        for (int b = 0; b < 8; b++) {
            pad[63 - b] = (uint8_t)((inner_bits >> (b * 8)) & 0xffu);
        }

        uint32_t base_w[16];
        for (int k = 0; k < 16; k++) {
            base_w[k] = load_be32(pad + k * 4);
        }
        size_t w_idx = salt_rem >> 2;
        uint32_t shift_bits = (uint32_t)((salt_rem & 3u) * 8u);
        uint32_t i = 1u;

#if defined(__AVX2__)
        if (blocks >= 8u) {
            const __m256i bswap_mask = _mm256_set_epi8(
                12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3,
                12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3
            );
            const __m256i lane_offs = _mm256_set_epi32(7, 6, 5, 4, 3, 2, 1, 0);
            __m256i in_init[8], out_init[8], base_wv[16];
            for (int j = 0; j < 8; j++) {
                in_init[j] = _mm256_set1_epi32((int)inner_mid[j]);
                out_init[j] = _mm256_set1_epi32((int)outer_mid[j]);
            }
            for (int k = 0; k < 16; k++) {
                base_wv[k] = _mm256_set1_epi32((int)base_w[k]);
            }

            while (i + 7u <= blocks && (size_t)(i - 1u) * 32u + 256u <= dk_len) {
                __m256i st[8], w[16];
                for (int j = 0; j < 8; j++) st[j] = in_init[j];
                for (int k = 0; k < 16; k++) w[k] = base_wv[k];

                __m256i idx_vec = _mm256_add_epi32(_mm256_set1_epi32((int)i), lane_offs);
                if (shift_bits == 0u) {
                    w[w_idx] = idx_vec;
                } else {
                    w[w_idx] = _mm256_or_si256(w[w_idx], _mm256_srli_epi32(idx_vec, (int)shift_bits));
                    w[w_idx + 1u] = _mm256_or_si256(w[w_idx + 1u], _mm256_slli_epi32(idx_vec, (int)(32u - shift_bits)));
                }
                sha256_compress_8x_avx2(st, w);

                for (int j = 0; j < 8; j++) w[j] = st[j];
                w[8] = _mm256_set1_epi32((int)0x80000000u);
                for (int j = 9; j < 15; j++) w[j] = _mm256_setzero_si256();
                w[15] = _mm256_set1_epi32(768);
                for (int j = 0; j < 8; j++) st[j] = out_init[j];
                sha256_compress_8x_avx2(st, w);

                __m256i r0 = _mm256_shuffle_epi8(st[0], bswap_mask);
                __m256i r1 = _mm256_shuffle_epi8(st[1], bswap_mask);
                __m256i r2 = _mm256_shuffle_epi8(st[2], bswap_mask);
                __m256i r3 = _mm256_shuffle_epi8(st[3], bswap_mask);
                __m256i r4 = _mm256_shuffle_epi8(st[4], bswap_mask);
                __m256i r5 = _mm256_shuffle_epi8(st[5], bswap_mask);
                __m256i r6 = _mm256_shuffle_epi8(st[6], bswap_mask);
                __m256i r7 = _mm256_shuffle_epi8(st[7], bswap_mask);

                __m256i t0 = _mm256_unpacklo_epi32(r0, r1);
                __m256i t1 = _mm256_unpackhi_epi32(r0, r1);
                __m256i t2 = _mm256_unpacklo_epi32(r2, r3);
                __m256i t3 = _mm256_unpackhi_epi32(r2, r3);
                __m256i t4 = _mm256_unpacklo_epi32(r4, r5);
                __m256i t5 = _mm256_unpackhi_epi32(r4, r5);
                __m256i t6 = _mm256_unpacklo_epi32(r6, r7);
                __m256i t7 = _mm256_unpackhi_epi32(r6, r7);

                __m256i u0 = _mm256_unpacklo_epi64(t0, t2);
                __m256i u1 = _mm256_unpackhi_epi64(t0, t2);
                __m256i u2 = _mm256_unpacklo_epi64(t1, t3);
                __m256i u3 = _mm256_unpackhi_epi64(t1, t3);
                __m256i u4 = _mm256_unpacklo_epi64(t4, t6);
                __m256i u5 = _mm256_unpackhi_epi64(t4, t6);
                __m256i u6 = _mm256_unpacklo_epi64(t5, t7);
                __m256i u7 = _mm256_unpackhi_epi64(t5, t7);

                uint8_t *dst = dk + (size_t)(i - 1u) * 32u;
                _mm256_storeu_si256((__m256i *)(dst + 0u),   _mm256_permute2x128_si256(u0, u4, 0x20));
                _mm256_storeu_si256((__m256i *)(dst + 32u),  _mm256_permute2x128_si256(u1, u5, 0x20));
                _mm256_storeu_si256((__m256i *)(dst + 64u),  _mm256_permute2x128_si256(u2, u6, 0x20));
                _mm256_storeu_si256((__m256i *)(dst + 96u),  _mm256_permute2x128_si256(u3, u7, 0x20));
                _mm256_storeu_si256((__m256i *)(dst + 128u), _mm256_permute2x128_si256(u0, u4, 0x31));
                _mm256_storeu_si256((__m256i *)(dst + 160u), _mm256_permute2x128_si256(u1, u5, 0x31));
                _mm256_storeu_si256((__m256i *)(dst + 192u), _mm256_permute2x128_si256(u2, u6, 0x31));
                _mm256_storeu_si256((__m256i *)(dst + 224u), _mm256_permute2x128_si256(u3, u7, 0x31));

                i += 8u;
            }
        }
#elif defined(__aarch64__) && defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
        if (blocks >= 4u) {
            const uint32x4_t lane_offs = {0u, 1u, 2u, 3u};
            uint32x4_t in_init[8], out_init[8], base_wv[16];
            for (int j = 0; j < 8; j++) {
                in_init[j] = vdupq_n_u32(inner_mid[j]);
                out_init[j] = vdupq_n_u32(outer_mid[j]);
            }
            for (int k = 0; k < 16; k++) {
                base_wv[k] = vdupq_n_u32(base_w[k]);
            }

            while (i + 3u <= blocks && (size_t)(i - 1u) * 32u + 128u <= dk_len) {
                uint32x4_t st[8], w[16];
                for (int j = 0; j < 8; j++) st[j] = in_init[j];
                for (int k = 0; k < 16; k++) w[k] = base_wv[k];

                uint32x4_t idx_vec = vaddq_u32(vdupq_n_u32(i), lane_offs);
                if (shift_bits == 0u) {
                    w[w_idx] = idx_vec;
                } else {
                    w[w_idx] = vorrq_u32(w[w_idx], vshlq_u32(idx_vec, vdupq_n_s32(-(int32_t)shift_bits)));
                    w[w_idx + 1u] = vorrq_u32(w[w_idx + 1u], vshlq_u32(idx_vec, vdupq_n_s32((int32_t)(32u - shift_bits))));
                }
                sha256_compress_4x_neon(st, w);

                for (int j = 0; j < 8; j++) w[j] = st[j];
                w[8] = vdupq_n_u32(0x80000000u);
                for (int j = 9; j < 15; j++) w[j] = vdupq_n_u32(0u);
                w[15] = vdupq_n_u32(768u);
                for (int j = 0; j < 8; j++) st[j] = out_init[j];
                sha256_compress_4x_neon(st, w);

                uint32x4_t r0 = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(st[0])));
                uint32x4_t r1 = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(st[1])));
                uint32x4_t r2 = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(st[2])));
                uint32x4_t r3 = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(st[3])));
                uint32x4_t r4 = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(st[4])));
                uint32x4_t r5 = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(st[5])));
                uint32x4_t r6 = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(st[6])));
                uint32x4_t r7 = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(st[7])));

                uint32x4_t t0 = vtrn1q_u32(r0, r1);
                uint32x4_t t1 = vtrn2q_u32(r0, r1);
                uint32x4_t t2 = vtrn1q_u32(r2, r3);
                uint32x4_t t3 = vtrn2q_u32(r2, r3);
                uint32x4_t t4 = vtrn1q_u32(r4, r5);
                uint32x4_t t5 = vtrn2q_u32(r4, r5);
                uint32x4_t t6 = vtrn1q_u32(r6, r7);
                uint32x4_t t7 = vtrn2q_u32(r6, r7);

                uint8_t *dst = dk + (size_t)(i - 1u) * 32u;
                vst1q_u8(dst + 0u,   vreinterpretq_u8_u64(vtrn1q_u64(vreinterpretq_u64_u32(t0), vreinterpretq_u64_u32(t2))));
                vst1q_u8(dst + 16u,  vreinterpretq_u8_u64(vtrn1q_u64(vreinterpretq_u64_u32(t4), vreinterpretq_u64_u32(t6))));
                vst1q_u8(dst + 32u,  vreinterpretq_u8_u64(vtrn1q_u64(vreinterpretq_u64_u32(t1), vreinterpretq_u64_u32(t3))));
                vst1q_u8(dst + 48u,  vreinterpretq_u8_u64(vtrn1q_u64(vreinterpretq_u64_u32(t5), vreinterpretq_u64_u32(t7))));
                vst1q_u8(dst + 64u,  vreinterpretq_u8_u64(vtrn2q_u64(vreinterpretq_u64_u32(t0), vreinterpretq_u64_u32(t2))));
                vst1q_u8(dst + 80u,  vreinterpretq_u8_u64(vtrn2q_u64(vreinterpretq_u64_u32(t4), vreinterpretq_u64_u32(t6))));
                vst1q_u8(dst + 96u,  vreinterpretq_u8_u64(vtrn2q_u64(vreinterpretq_u64_u32(t1), vreinterpretq_u64_u32(t3))));
                vst1q_u8(dst + 112u, vreinterpretq_u8_u64(vtrn2q_u64(vreinterpretq_u64_u32(t5), vreinterpretq_u64_u32(t7))));

                i += 4u;
            }
        }
#endif

        for (; i <= blocks; i++) {
            uint32_t st[8];
            uint32_t w[64];
            memcpy(st, inner_mid, 32);
            memcpy(w, base_w, 64);
            if (shift_bits == 0u) {
                w[w_idx] = i;
            } else {
                w[w_idx] = base_w[w_idx] | (i >> shift_bits);
                w[w_idx + 1u] = base_w[w_idx + 1u] | (i << (32u - shift_bits));
            }
            sha256_compress_words(st, w);

            for (int j = 0; j < 8; j++) w[j] = st[j];
            w[8] = 0x80000000u;
            for (int j = 9; j < 15; j++) w[j] = 0u;
            w[15] = 768u;

            memcpy(st, outer_mid, 32);
            sha256_compress_words(st, w);

            size_t out_off = (size_t)(i - 1) * 32;
            if (out_off + 32 <= dk_len) {
                sha256_state_to_bytes(st, dk + out_off);
            } else {
                uint8_t tmp[32];
                sha256_state_to_bytes(st, tmp);
                memcpy(dk + out_off, tmp, dk_len - out_off);
            }
        }
        return;
    }

    for (uint32_t i = 1; i <= blocks; i++) {
        uint8_t tail[128];
        if (salt_rem > 0) memcpy(tail, salt + salt_off, salt_rem);
        uint8_t idx_buf[4] = {
            (uint8_t)((i >> 24) & 0xffu),
            (uint8_t)((i >> 16) & 0xffu),
            (uint8_t)((i >> 8) & 0xffu),
            (uint8_t)(i & 0xffu)
        };
        uint32_t st[8];
        memcpy(st, inner_mid, 32);
        size_t tail_len = salt_rem;
        if (tail_len + 4 >= 64) {
            size_t take = 64 - tail_len;
            memcpy(tail + tail_len, idx_buf, take);
            sha256_compress_block(st, tail);
            size_t rem = 4 - take;
            if (rem > 0) memcpy(tail, idx_buf + take, rem);
            tail_len = rem;
        } else {
            memcpy(tail + tail_len, idx_buf, 4);
            tail_len += 4;
        }
        sha256_finalize_state(st, tail, tail_len, inner_bits);

        uint32_t w[64];
        for (int j = 0; j < 8; j++) w[j] = st[j];
        w[8] = 0x80000000u;
        for (int j = 9; j < 15; j++) w[j] = 0u;
        w[15] = 768u;

        memcpy(st, outer_mid, 32);
        sha256_compress_words(st, w);

        size_t out_off = (size_t)(i - 1) * 32;
        size_t want = dk_len - out_off;
        if (want > 32) want = 32;
        uint8_t tmp[32];
        sha256_state_to_bytes(st, tmp);
        memcpy(dk + out_off, tmp, want);
    }
}

typedef struct {
    union {
        _Alignas(64) uint8_t u8[4096];
        _Alignas(64) uint32_t u32[1024];
    } B;
    _Alignas(64) uint32_t X[1024];
    _Alignas(64) uint32_t S[24576];
    uint32_t *V;
    uint32_t sOff0;
    uint32_t sOff1;
    uint32_t sOff2;
    uint32_t pwxW;
    uint8_t hdr_prefix[64];
    uint32_t hdr_midstate[8];
    int has_hdr_midstate;
} yespower_ctx_t;

static yespower_ctx_t *alloc_yespower_ctx(void) {
    yespower_ctx_t *ctx = NULL;
    if (posix_memalign((void **)&ctx, 64, sizeof(yespower_ctx_t)) != 0 || !ctx) {
        return NULL;
    }
    memset(ctx, 0, sizeof(yespower_ctx_t));

    size_t v_bytes = (size_t)2048u * 1024u * sizeof(uint32_t);
    if (posix_memalign((void **)&ctx->V, 64, v_bytes) != 0 || !ctx->V) {
        free(ctx);
        return NULL;
    }
#ifdef __linux__
#ifdef MADV_HUGEPAGE
    (void)madvise(ctx->V, v_bytes, MADV_HUGEPAGE);
#endif
#ifdef MADV_WILLNEED
    (void)madvise(ctx->V, v_bytes, MADV_WILLNEED);
#endif
#endif
    memset(ctx->V, 0, v_bytes);
    return ctx;
}

static void free_yespower_ctx(yespower_ctx_t *ctx) {
    if (!ctx) return;
    free(ctx->V);
    free(ctx);
}

static inline void ensure_hdr_midstate(yespower_ctx_t *ctx, const uint8_t hdr[80]) {
    if (!ctx->has_hdr_midstate || memcmp(ctx->hdr_prefix, hdr, 64) != 0) {
        memcpy(ctx->hdr_prefix, hdr, 64);
        memcpy(ctx->hdr_midstate, SHA256_IV, 32);
        sha256_compress_block(ctx->hdr_midstate, ctx->hdr_prefix);
        ctx->has_hdr_midstate = 1;
    }
}

/* B[0..15] is already stored in diagonal layout (X0, X1, X2, X3) */
static inline void salsa20_2(uint32_t B[16]) {
#if defined(__x86_64__) || defined(_M_X64) || defined(__SSE2__)
    __m128i b0 = _mm_loadu_si128((const __m128i *)(B + 0));
    __m128i b1 = _mm_loadu_si128((const __m128i *)(B + 4));
    __m128i b2 = _mm_loadu_si128((const __m128i *)(B + 8));
    __m128i b3 = _mm_loadu_si128((const __m128i *)(B + 12));

    __m128i x0 = b0, x1 = b1, x2 = b2, x3 = b3;
    __m128i t;

#define SSE_ROTL32(v, r) _mm_or_si128(_mm_slli_epi32((v), (r)), _mm_srli_epi32((v), 32 - (r)))
    /* Column round */
    t = _mm_add_epi32(x0, x3); x1 = _mm_xor_si128(x1, SSE_ROTL32(t, 7));
    t = _mm_add_epi32(x1, x0); x2 = _mm_xor_si128(x2, SSE_ROTL32(t, 9));
    t = _mm_add_epi32(x2, x1); x3 = _mm_xor_si128(x3, SSE_ROTL32(t, 13));
    t = _mm_add_epi32(x3, x2); x0 = _mm_xor_si128(x0, SSE_ROTL32(t, 18));

    /* Shuffle diagonals into rows */
    x3 = _mm_shuffle_epi32(x3, _MM_SHUFFLE(0, 3, 2, 1));
    x2 = _mm_shuffle_epi32(x2, _MM_SHUFFLE(1, 0, 3, 2));
    x1 = _mm_shuffle_epi32(x1, _MM_SHUFFLE(2, 1, 0, 3));

    /* Row round */
    t = _mm_add_epi32(x0, x1); x3 = _mm_xor_si128(x3, SSE_ROTL32(t, 7));
    t = _mm_add_epi32(x3, x0); x2 = _mm_xor_si128(x2, SSE_ROTL32(t, 9));
    t = _mm_add_epi32(x2, x3); x1 = _mm_xor_si128(x1, SSE_ROTL32(t, 13));
    t = _mm_add_epi32(x1, x2); x0 = _mm_xor_si128(x0, SSE_ROTL32(t, 18));

    /* Un-shuffle back */
    x3 = _mm_shuffle_epi32(x3, _MM_SHUFFLE(2, 1, 0, 3));
    x2 = _mm_shuffle_epi32(x2, _MM_SHUFFLE(1, 0, 3, 2));
    x1 = _mm_shuffle_epi32(x1, _MM_SHUFFLE(0, 3, 2, 1));
#undef SSE_ROTL32

    _mm_storeu_si128((__m128i *)(B + 0),  _mm_add_epi32(b0, x0));
    _mm_storeu_si128((__m128i *)(B + 4),  _mm_add_epi32(b1, x1));
    _mm_storeu_si128((__m128i *)(B + 8),  _mm_add_epi32(b2, x2));
    _mm_storeu_si128((__m128i *)(B + 12), _mm_add_epi32(b3, x3));
#elif defined(__aarch64__) || defined(__ARM_NEON)
    uint32x4_t b0 = vld1q_u32(B + 0);
    uint32x4_t b1 = vld1q_u32(B + 4);
    uint32x4_t b2 = vld1q_u32(B + 8);
    uint32x4_t b3 = vld1q_u32(B + 12);

    uint32x4_t x0 = b0, x1 = b1, x2 = b2, x3 = b3;
    uint32x4_t t;

#define NEON_ROTL32(v, r) vsriq_n_u32(vshlq_n_u32((v), (r)), (v), 32 - (r))
    t = vaddq_u32(x0, x3); x1 = veorq_u32(x1, NEON_ROTL32(t, 7));
    t = vaddq_u32(x1, x0); x2 = veorq_u32(x2, NEON_ROTL32(t, 9));
    t = vaddq_u32(x2, x1); x3 = veorq_u32(x3, NEON_ROTL32(t, 13));
    t = vaddq_u32(x3, x2); x0 = veorq_u32(x0, NEON_ROTL32(t, 18));

    x3 = vextq_u32(x3, x3, 1);
    x2 = vextq_u32(x2, x2, 2);
    x1 = vextq_u32(x1, x1, 3);

    t = vaddq_u32(x0, x1); x3 = veorq_u32(x3, NEON_ROTL32(t, 7));
    t = vaddq_u32(x3, x0); x2 = veorq_u32(x2, NEON_ROTL32(t, 9));
    t = vaddq_u32(x2, x3); x1 = veorq_u32(x1, NEON_ROTL32(t, 13));
    t = vaddq_u32(x1, x2); x0 = veorq_u32(x0, NEON_ROTL32(t, 18));

    x3 = vextq_u32(x3, x3, 3);
    x2 = vextq_u32(x2, x2, 2);
    x1 = vextq_u32(x1, x1, 1);
#undef NEON_ROTL32

    vst1q_u32(B + 0,  vaddq_u32(b0, x0));
    vst1q_u32(B + 4,  vaddq_u32(b1, x1));
    vst1q_u32(B + 8,  vaddq_u32(b2, x2));
    vst1q_u32(B + 12, vaddq_u32(b3, x3));
#else
    uint32_t x0 = B[0],  x5 = B[1],  x10 = B[2],  x15 = B[3];
    uint32_t x4 = B[4],  x9 = B[5],  x14 = B[6],  x3  = B[7];
    uint32_t x8 = B[8],  x13 = B[9], x2  = B[10], x7  = B[11];
    uint32_t x12 = B[12], x1 = B[13], x6 = B[14], x11 = B[15];

    x4 ^= rotl32(x0 + x12, 7);   x8 ^= rotl32(x4 + x0, 9);
    x12 ^= rotl32(x8 + x4, 13);  x0 ^= rotl32(x12 + x8, 18);

    x9 ^= rotl32(x5 + x1, 7);    x13 ^= rotl32(x9 + x5, 9);
    x1 ^= rotl32(x13 + x9, 13);  x5 ^= rotl32(x1 + x13, 18);

    x14 ^= rotl32(x10 + x6, 7);  x2 ^= rotl32(x14 + x10, 9);
    x6 ^= rotl32(x2 + x14, 13);  x10 ^= rotl32(x6 + x2, 18);

    x3 ^= rotl32(x15 + x11, 7);  x7 ^= rotl32(x3 + x15, 9);
    x11 ^= rotl32(x7 + x3, 13);  x15 ^= rotl32(x11 + x7, 18);

    x1 ^= rotl32(x0 + x3, 7);    x2 ^= rotl32(x1 + x0, 9);
    x3 ^= rotl32(x2 + x1, 13);   x0 ^= rotl32(x3 + x2, 18);

    x6 ^= rotl32(x5 + x4, 7);    x7 ^= rotl32(x6 + x5, 9);
    x4 ^= rotl32(x7 + x6, 13);   x5 ^= rotl32(x4 + x7, 18);

    x11 ^= rotl32(x10 + x9, 7);  x8 ^= rotl32(x11 + x10, 9);
    x9 ^= rotl32(x8 + x11, 13);  x10 ^= rotl32(x9 + x8, 18);

    x12 ^= rotl32(x15 + x14, 7); x13 ^= rotl32(x12 + x15, 9);
    x14 ^= rotl32(x13 + x12, 13); x15 ^= rotl32(x14 + x13, 18);

    B[0] += x0;  B[1] += x5;  B[2] += x10;  B[3] += x15;
    B[4] += x4;  B[5] += x9;  B[6] += x14;  B[7] += x3;
    B[8] += x8;  B[9] += x13; B[10] += x2;  B[11] += x7;
    B[12] += x12; B[13] += x1; B[14] += x6; B[15] += x11;
#endif
}

static inline void blockmix_salsa(uint32_t B[32]) {
#if defined(__x86_64__) || defined(_M_X64) || defined(__SSE2__)
    __m128i x0 = _mm_loadu_si128((const __m128i *)(B + 16));
    __m128i x1 = _mm_loadu_si128((const __m128i *)(B + 20));
    __m128i x2 = _mm_loadu_si128((const __m128i *)(B + 24));
    __m128i x3 = _mm_loadu_si128((const __m128i *)(B + 28));

#define SSE_ROTL32(v, r) _mm_or_si128(_mm_slli_epi32((v), (r)), _mm_srli_epi32((v), 32 - (r)))
#define SSE_SALSA20_2(v0, v1, v2, v3) do { \
    __m128i b0 = (v0), b1 = (v1), b2 = (v2), b3 = (v3), t; \
    t = _mm_add_epi32(v0, v3); v1 = _mm_xor_si128(v1, SSE_ROTL32(t, 7)); \
    t = _mm_add_epi32(v1, v0); v2 = _mm_xor_si128(v2, SSE_ROTL32(t, 9)); \
    t = _mm_add_epi32(v2, v1); v3 = _mm_xor_si128(v3, SSE_ROTL32(t, 13)); \
    t = _mm_add_epi32(v3, v2); v0 = _mm_xor_si128(v0, SSE_ROTL32(t, 18)); \
    v3 = _mm_shuffle_epi32(v3, _MM_SHUFFLE(0, 3, 2, 1)); \
    v2 = _mm_shuffle_epi32(v2, _MM_SHUFFLE(1, 0, 3, 2)); \
    v1 = _mm_shuffle_epi32(v1, _MM_SHUFFLE(2, 1, 0, 3)); \
    t = _mm_add_epi32(v0, v1); v3 = _mm_xor_si128(v3, SSE_ROTL32(t, 7)); \
    t = _mm_add_epi32(v3, v0); v2 = _mm_xor_si128(v2, SSE_ROTL32(t, 9)); \
    t = _mm_add_epi32(v2, v3); v1 = _mm_xor_si128(v1, SSE_ROTL32(t, 13)); \
    t = _mm_add_epi32(v1, v2); v0 = _mm_xor_si128(v0, SSE_ROTL32(t, 18)); \
    v3 = _mm_shuffle_epi32(v3, _MM_SHUFFLE(2, 1, 0, 3)); \
    v2 = _mm_shuffle_epi32(v2, _MM_SHUFFLE(1, 0, 3, 2)); \
    v1 = _mm_shuffle_epi32(v1, _MM_SHUFFLE(0, 3, 2, 1)); \
    v0 = _mm_add_epi32(b0, v0); \
    v1 = _mm_add_epi32(b1, v1); \
    v2 = _mm_add_epi32(b2, v2); \
    v3 = _mm_add_epi32(b3, v3); \
} while (0)

    x0 = _mm_xor_si128(x0, _mm_loadu_si128((const __m128i *)(B + 0)));
    x1 = _mm_xor_si128(x1, _mm_loadu_si128((const __m128i *)(B + 4)));
    x2 = _mm_xor_si128(x2, _mm_loadu_si128((const __m128i *)(B + 8)));
    x3 = _mm_xor_si128(x3, _mm_loadu_si128((const __m128i *)(B + 12)));
    SSE_SALSA20_2(x0, x1, x2, x3);
    _mm_storeu_si128((__m128i *)(B + 0), x0);
    _mm_storeu_si128((__m128i *)(B + 4), x1);
    _mm_storeu_si128((__m128i *)(B + 8), x2);
    _mm_storeu_si128((__m128i *)(B + 12), x3);

    x0 = _mm_xor_si128(x0, _mm_loadu_si128((const __m128i *)(B + 16)));
    x1 = _mm_xor_si128(x1, _mm_loadu_si128((const __m128i *)(B + 20)));
    x2 = _mm_xor_si128(x2, _mm_loadu_si128((const __m128i *)(B + 24)));
    x3 = _mm_xor_si128(x3, _mm_loadu_si128((const __m128i *)(B + 28)));
    SSE_SALSA20_2(x0, x1, x2, x3);
    _mm_storeu_si128((__m128i *)(B + 16), x0);
    _mm_storeu_si128((__m128i *)(B + 20), x1);
    _mm_storeu_si128((__m128i *)(B + 24), x2);
    _mm_storeu_si128((__m128i *)(B + 28), x3);
#undef SSE_SALSA20_2
#undef SSE_ROTL32
#elif defined(__aarch64__) || defined(__ARM_NEON)
    uint32x4_t x0 = vld1q_u32(B + 16);
    uint32x4_t x1 = vld1q_u32(B + 20);
    uint32x4_t x2 = vld1q_u32(B + 24);
    uint32x4_t x3 = vld1q_u32(B + 28);

#define NEON_ROTL32(v, r) vsriq_n_u32(vshlq_n_u32((v), (r)), (v), 32 - (r))
#define NEON_SALSA20_2(v0, v1, v2, v3) do { \
    uint32x4_t b0 = (v0), b1 = (v1), b2 = (v2), b3 = (v3), t; \
    t = vaddq_u32(v0, v3); v1 = veorq_u32(v1, NEON_ROTL32(t, 7)); \
    t = vaddq_u32(v1, v0); v2 = veorq_u32(v2, NEON_ROTL32(t, 9)); \
    t = vaddq_u32(v2, v1); v3 = veorq_u32(v3, NEON_ROTL32(t, 13)); \
    t = vaddq_u32(v3, v2); v0 = veorq_u32(v0, NEON_ROTL32(t, 18)); \
    v3 = vextq_u32(v3, v3, 1); \
    v2 = vextq_u32(v2, v2, 2); \
    v1 = vextq_u32(v1, v1, 3); \
    t = vaddq_u32(v0, v1); v3 = veorq_u32(v3, NEON_ROTL32(t, 7)); \
    t = vaddq_u32(v3, v0); v2 = veorq_u32(v2, NEON_ROTL32(t, 9)); \
    t = vaddq_u32(v2, v3); v1 = veorq_u32(v1, NEON_ROTL32(t, 13)); \
    t = vaddq_u32(v1, v2); v0 = veorq_u32(v0, NEON_ROTL32(t, 18)); \
    v3 = vextq_u32(v3, v3, 3); \
    v2 = vextq_u32(v2, v2, 2); \
    v1 = vextq_u32(v1, v1, 1); \
    v0 = vaddq_u32(b0, v0); \
    v1 = vaddq_u32(b1, v1); \
    v2 = vaddq_u32(b2, v2); \
    v3 = vaddq_u32(b3, v3); \
} while (0)

    x0 = veorq_u32(x0, vld1q_u32(B + 0));
    x1 = veorq_u32(x1, vld1q_u32(B + 4));
    x2 = veorq_u32(x2, vld1q_u32(B + 8));
    x3 = veorq_u32(x3, vld1q_u32(B + 12));
    NEON_SALSA20_2(x0, x1, x2, x3);
    vst1q_u32(B + 0, x0);
    vst1q_u32(B + 4, x1);
    vst1q_u32(B + 8, x2);
    vst1q_u32(B + 12, x3);

    x0 = veorq_u32(x0, vld1q_u32(B + 16));
    x1 = veorq_u32(x1, vld1q_u32(B + 20));
    x2 = veorq_u32(x2, vld1q_u32(B + 24));
    x3 = veorq_u32(x3, vld1q_u32(B + 28));
    NEON_SALSA20_2(x0, x1, x2, x3);
    vst1q_u32(B + 16, x0);
    vst1q_u32(B + 20, x1);
    vst1q_u32(B + 24, x2);
    vst1q_u32(B + 28, x3);
#undef NEON_SALSA20_2
#undef NEON_ROTL32
#else
    uint32_t X[16];
    memcpy(X, B + 16, 64);
    for (int i = 0; i < 2; i++) {
        uint32_t *dst = B + i * 16;
        for (int k = 0; k < 16; k++) X[k] ^= dst[k];
        salsa20_2(X);
        memcpy(dst, X, 64);
    }
#endif
}

#define PWX_STEP(XL, XH, YL, YH, WR_MODE) do { \
    uint32_t p0w = ((XL) & sMask) >> 2; \
    uint32_t p1w = ((XH) & sMask) >> 2; \
    const uint32_t *pS0 = S0 + p0w; \
    const uint32_t *pS1 = S1 + p1w; \
    uint64_t r0 = ((uint64_t)(XH) * (uint64_t)(XL) + ((uint64_t)pS0[0] | ((uint64_t)pS0[1] << 32))) ^ \
                  ((uint64_t)pS1[0] | ((uint64_t)pS1[1] << 32)); \
    uint64_t r1_64 = ((uint64_t)(YH) * (uint64_t)(YL) + ((uint64_t)pS0[2] | ((uint64_t)pS0[3] << 32))) ^ \
                     ((uint64_t)pS1[2] | ((uint64_t)pS1[3] << 32)); \
    (XL) = (uint32_t)r0; \
    (XH) = (uint32_t)(r0 >> 32); \
    (YL) = (uint32_t)r1_64; \
    (YH) = (uint32_t)(r1_64 >> 32); \
    if ((WR_MODE) == 1) { \
        uint32_t *ws = S0 + (w * 2u); \
        ws[0] = (XL); ws[1] = (XH); ws[2] = (YL); ws[3] = (YH); \
    } else if ((WR_MODE) == 2) { \
        uint32_t *ws = S1 + (w * 2u); \
        ws[0] = (XL); ws[1] = (XH); ws[2] = (YL); ws[3] = (YH); \
        w += 2u; \
    } \
} while (0)

#if defined(__x86_64__) || defined(_M_X64)
#define PWX_STEP_SSE_B(XREG, DST_PTR) do { \
    uint64_t q0_lane = (uint64_t)_mm_cvtsi128_si64(XREG); \
    uint32_t p0b = (uint32_t)q0_lane & 0x7ff0u; \
    uint32_t p1b = (uint32_t)(q0_lane >> 32) & 0x7ff0u; \
    __m128i hi32 = _mm_srli_epi64((XREG), 32); \
    __m128i prod = _mm_mul_epu32((XREG), hi32); \
    __m128i s0v = _mm_load_si128((const __m128i *)(S0b + p0b)); \
    __m128i s1v = _mm_load_si128((const __m128i *)(S1b + p1b)); \
    (XREG) = _mm_xor_si128(_mm_add_epi64(prod, s0v), s1v); \
    if ((DST_PTR) != NULL) { \
        _mm_store_si128((__m128i *)(DST_PTR), (XREG)); \
    } \
} while (0)
#elif defined(__SSE2__)
#define PWX_STEP_SSE(XREG, WR_MODE) do { \
    __m128i hi32 = _mm_srli_epi64((XREG), 32); \
    uint32_t x0_lane = (uint32_t)_mm_cvtsi128_si32(XREG); \
    uint32_t x1_lane = (uint32_t)_mm_cvtsi128_si32(hi32); \
    uint32_t p0w = (x0_lane & sMask) >> 2; \
    uint32_t p1w = (x1_lane & sMask) >> 2; \
    __m128i prod = _mm_mul_epu32((XREG), hi32); \
    __m128i s0v = _mm_load_si128((const __m128i *)(S0 + p0w)); \
    __m128i s1v = _mm_load_si128((const __m128i *)(S1 + p1w)); \
    (XREG) = _mm_xor_si128(_mm_add_epi64(prod, s0v), s1v); \
    if ((WR_MODE) == 1) { \
        _mm_store_si128((__m128i *)(S0 + (w * 2u)), (XREG)); \
    } else if ((WR_MODE) == 2) { \
        _mm_store_si128((__m128i *)(S1 + (w * 2u)), (XREG)); \
        w += 2u; \
    } \
} while (0)
#elif defined(__aarch64__) || defined(__ARM_NEON)
#define PWX_STEP_NEON_B(XREG, DST_PTR) do { \
    uint32_t x0_lane = vgetq_lane_u32((XREG), 0); \
    uint32_t x1_lane = vgetq_lane_u32((XREG), 1); \
    uint32_t p0b = x0_lane & 0x7ff0u; \
    uint32_t p1b = x1_lane & 0x7ff0u; \
    uint32x2_t lo = vuzp1_u32(vget_low_u32(XREG), vget_high_u32(XREG)); \
    uint32x2_t hi = vuzp2_u32(vget_low_u32(XREG), vget_high_u32(XREG)); \
    uint64x2_t prod = vmull_u32(lo, hi); \
    uint64x2_t s0v = vld1q_u64((const uint64_t *)(S0b + p0b)); \
    uint64x2_t s1v = vld1q_u64((const uint64_t *)(S1b + p1b)); \
    (XREG) = vreinterpretq_u32_u64(veorq_u64(vaddq_u64(prod, s0v), s1v)); \
    if ((DST_PTR) != NULL) { \
        vst1q_u32((uint32_t *)(DST_PTR), (XREG)); \
    } \
} while (0)
#endif

static inline void blockmix_pwxform(yespower_ctx_t * restrict ctx, uint32_t * restrict B, uint32_t r) {
    uint32_t * restrict S = ctx->S;
    uint32_t sOff0 = ctx->sOff0;
    uint32_t sOff1 = ctx->sOff1;
    uint32_t sOff2 = ctx->sOff2;
    uint32_t w = ctx->pwxW;

    uint32_t r1 = 2u * r;
    const uint32_t *last = B + (r1 - 1u) * 16u;

#if defined(__x86_64__) || defined(_M_X64)
    __m128i x0 = _mm_loadu_si128((const __m128i *)(last + 0));
    __m128i x1 = _mm_loadu_si128((const __m128i *)(last + 4));
    __m128i x2 = _mm_loadu_si128((const __m128i *)(last + 8));
    __m128i x3 = _mm_loadu_si128((const __m128i *)(last + 12));
    uint8_t * restrict Sb = (uint8_t *)S;
    uint8_t * restrict S0b = Sb + (sOff0 << 2);
    uint8_t * restrict S1b = Sb + (sOff1 << 2);
    uint8_t * restrict S2b = Sb + (sOff2 << 2);
    uint32_t wb = w << 3;

    for (uint32_t idx = 0; idx < r1; idx++) {
        uint32_t * restrict cur = B + idx * 16u;
        x0 = _mm_xor_si128(x0, _mm_loadu_si128((const __m128i *)(cur + 0)));
        x1 = _mm_xor_si128(x1, _mm_loadu_si128((const __m128i *)(cur + 4)));
        x2 = _mm_xor_si128(x2, _mm_loadu_si128((const __m128i *)(cur + 8)));
        x3 = _mm_xor_si128(x3, _mm_loadu_si128((const __m128i *)(cur + 12)));

        uint8_t * restrict w0 = S0b + wb;
        uint8_t * restrict w1 = S1b + wb;

        PWX_STEP_SSE_B(x0, w0 + 0);  PWX_STEP_SSE_B(x1, w1 + 0);  PWX_STEP_SSE_B(x2, w0 + 16); PWX_STEP_SSE_B(x3, w1 + 16);
        PWX_STEP_SSE_B(x0, w0 + 32); PWX_STEP_SSE_B(x1, w1 + 32); PWX_STEP_SSE_B(x2, NULL);    PWX_STEP_SSE_B(x3, NULL);
        PWX_STEP_SSE_B(x0, w0 + 48); PWX_STEP_SSE_B(x1, w1 + 48); PWX_STEP_SSE_B(x2, NULL);    PWX_STEP_SSE_B(x3, NULL);

        uint8_t *tmpS = S0b;
        S0b = S2b;
        S2b = S1b;
        S1b = tmpS;
        wb = (wb + 64u) & 0x7fffu;

        _mm_storeu_si128((__m128i *)(cur + 0),  x0);
        _mm_storeu_si128((__m128i *)(cur + 4),  x1);
        _mm_storeu_si128((__m128i *)(cur + 8),  x2);
        _mm_storeu_si128((__m128i *)(cur + 12), x3);
    }
    sOff0 = (uint32_t)((S0b - Sb) >> 2);
    sOff1 = (uint32_t)((S1b - Sb) >> 2);
    sOff2 = (uint32_t)((S2b - Sb) >> 2);
    w = wb >> 3;
#elif defined(__SSE2__)
    const uint32_t sMask = 0x7ff0u;
    __m128i x0 = _mm_loadu_si128((const __m128i *)(last + 0));
    __m128i x1 = _mm_loadu_si128((const __m128i *)(last + 4));
    __m128i x2 = _mm_loadu_si128((const __m128i *)(last + 8));
    __m128i x3 = _mm_loadu_si128((const __m128i *)(last + 12));

    for (uint32_t idx = 0; idx < r1; idx++) {
        uint32_t * restrict cur = B + idx * 16u;
        x0 = _mm_xor_si128(x0, _mm_loadu_si128((const __m128i *)(cur + 0)));
        x1 = _mm_xor_si128(x1, _mm_loadu_si128((const __m128i *)(cur + 4)));
        x2 = _mm_xor_si128(x2, _mm_loadu_si128((const __m128i *)(cur + 8)));
        x3 = _mm_xor_si128(x3, _mm_loadu_si128((const __m128i *)(cur + 12)));

        uint32_t * restrict S0 = S + sOff0;
        uint32_t * restrict S1 = S + sOff1;

        PWX_STEP_SSE(x0, 1); PWX_STEP_SSE(x1, 2); PWX_STEP_SSE(x2, 1); PWX_STEP_SSE(x3, 2);
        PWX_STEP_SSE(x0, 1); PWX_STEP_SSE(x1, 2); PWX_STEP_SSE(x2, 0); PWX_STEP_SSE(x3, 0);
        PWX_STEP_SSE(x0, 1); PWX_STEP_SSE(x1, 2); PWX_STEP_SSE(x2, 0); PWX_STEP_SSE(x3, 0);

        uint32_t tmpS = sOff0;
        sOff0 = sOff2;
        sOff2 = sOff1;
        sOff1 = tmpS;
        w &= 4095u;

        _mm_storeu_si128((__m128i *)(cur + 0),  x0);
        _mm_storeu_si128((__m128i *)(cur + 4),  x1);
        _mm_storeu_si128((__m128i *)(cur + 8),  x2);
        _mm_storeu_si128((__m128i *)(cur + 12), x3);
    }
#elif defined(__aarch64__) || defined(__ARM_NEON)
    uint32x4_t x0 = vld1q_u32(last + 0);
    uint32x4_t x1 = vld1q_u32(last + 4);
    uint32x4_t x2 = vld1q_u32(last + 8);
    uint32x4_t x3 = vld1q_u32(last + 12);
    uint8_t * restrict Sb = (uint8_t *)S;
    uint8_t * restrict S0b = Sb + (sOff0 << 2);
    uint8_t * restrict S1b = Sb + (sOff1 << 2);
    uint8_t * restrict S2b = Sb + (sOff2 << 2);
    uint32_t wb = w << 3;

    for (uint32_t idx = 0; idx < r1; idx++) {
        uint32_t * restrict cur = B + idx * 16u;
        x0 = veorq_u32(x0, vld1q_u32(cur + 0));
        x1 = veorq_u32(x1, vld1q_u32(cur + 4));
        x2 = veorq_u32(x2, vld1q_u32(cur + 8));
        x3 = veorq_u32(x3, vld1q_u32(cur + 12));

        uint8_t * restrict w0 = S0b + wb;
        uint8_t * restrict w1 = S1b + wb;

        PWX_STEP_NEON_B(x0, w0 + 0);  PWX_STEP_NEON_B(x1, w1 + 0);  PWX_STEP_NEON_B(x2, w0 + 16); PWX_STEP_NEON_B(x3, w1 + 16);
        PWX_STEP_NEON_B(x0, w0 + 32); PWX_STEP_NEON_B(x1, w1 + 32); PWX_STEP_NEON_B(x2, NULL);    PWX_STEP_NEON_B(x3, NULL);
        PWX_STEP_NEON_B(x0, w0 + 48); PWX_STEP_NEON_B(x1, w1 + 48); PWX_STEP_NEON_B(x2, NULL);    PWX_STEP_NEON_B(x3, NULL);

        uint8_t *tmpS = S0b;
        S0b = S2b;
        S2b = S1b;
        S1b = tmpS;
        wb = (wb + 64u) & 0x7fffu;

        vst1q_u32(cur + 0,  x0);
        vst1q_u32(cur + 4,  x1);
        vst1q_u32(cur + 8,  x2);
        vst1q_u32(cur + 12, x3);
    }
    sOff0 = (uint32_t)((S0b - Sb) >> 2);
    sOff1 = (uint32_t)((S1b - Sb) >> 2);
    sOff2 = (uint32_t)((S2b - Sb) >> 2);
    w = wb >> 3;
#else
    const uint32_t sMask = 0x7ff0u;
    uint32_t x0  = last[0],  x1  = last[1],  x2  = last[2],  x3  = last[3];
    uint32_t x4  = last[4],  x5  = last[5],  x6  = last[6],  x7  = last[7];
    uint32_t x8  = last[8],  x9  = last[9],  x10 = last[10], x11 = last[11];
    uint32_t x12 = last[12], x13 = last[13], x14 = last[14], x15 = last[15];

    for (uint32_t idx = 0; idx < r1; idx++) {
        uint32_t * restrict cur = B + idx * 16u;
        x0  ^= cur[0];  x1  ^= cur[1];  x2  ^= cur[2];  x3  ^= cur[3];
        x4  ^= cur[4];  x5  ^= cur[5];  x6  ^= cur[6];  x7  ^= cur[7];
        x8  ^= cur[8];  x9  ^= cur[9];  x10 ^= cur[10]; x11 ^= cur[11];
        x12 ^= cur[12]; x13 ^= cur[13]; x14 ^= cur[14]; x15 ^= cur[15];

        uint32_t * restrict S0 = S + sOff0;
        uint32_t * restrict S1 = S + sOff1;

        /* Round 0: writes all 4 quads */
        PWX_STEP(x0,  x1,  x2,  x3,  1);
        PWX_STEP(x4,  x5,  x6,  x7,  2);
        PWX_STEP(x8,  x9,  x10, x11, 1);
        PWX_STEP(x12, x13, x14, x15, 2);

        /* Round 1: writes quads 0 and 1 */
        PWX_STEP(x0,  x1,  x2,  x3,  1);
        PWX_STEP(x4,  x5,  x6,  x7,  2);
        PWX_STEP(x8,  x9,  x10, x11, 0);
        PWX_STEP(x12, x13, x14, x15, 0);

        /* Round 2: writes quads 0 and 1 */
        PWX_STEP(x0,  x1,  x2,  x3,  1);
        PWX_STEP(x4,  x5,  x6,  x7,  2);
        PWX_STEP(x8,  x9,  x10, x11, 0);
        PWX_STEP(x12, x13, x14, x15, 0);

        uint32_t tmpS = sOff0;
        sOff0 = sOff2;
        sOff2 = sOff1;
        sOff1 = tmpS;
        w &= 4095u;

        cur[0]  = x0;  cur[1]  = x1;  cur[2]  = x2;  cur[3]  = x3;
        cur[4]  = x4;  cur[5]  = x5;  cur[6]  = x6;  cur[7]  = x7;
        cur[8]  = x8;  cur[9]  = x9;  cur[10] = x10; cur[11] = x11;
        cur[12] = x12; cur[13] = x13; cur[14] = x14; cur[15] = x15;
    }
#endif

    ctx->sOff0 = sOff0;
    ctx->sOff1 = sOff1;
    ctx->sOff2 = sOff2;
    ctx->pwxW = w;

    salsa20_2(B + (r1 - 1u) * 16u);
}

static inline uint32_t yespower_wrap(uint32_t x, uint32_t i) {
    uint32_t n = 1u << (31 - __builtin_clz(i));
    return (x & (n - 1u)) + (i - n);
}

static inline void block_copy_vec(uint32_t * restrict dst, const uint32_t * restrict src, uint32_t n) {
#if defined(__AVX2__)
    for (uint32_t m = 0; m < n; m += 8u) {
        __m256i v = _mm256_loadu_si256((const __m256i *)(src + m));
        _mm256_storeu_si256((__m256i *)(dst + m), v);
    }
#elif defined(__SSE2__)
    for (uint32_t m = 0; m < n; m += 4u) {
        __m128i v = _mm_loadu_si128((const __m128i *)(src + m));
        _mm_storeu_si128((__m128i *)(dst + m), v);
    }
#elif defined(__aarch64__) || defined(__ARM_NEON)
    for (uint32_t m = 0; m < n; m += 4u) {
        vst1q_u32(dst + m, vld1q_u32(src + m));
    }
#else
    memcpy(dst, src, (size_t)n * sizeof(uint32_t));
#endif
}

static inline void block_xor_vec(uint32_t * restrict X, const uint32_t * restrict vj, uint32_t n) {
#if defined(__AVX2__)
    if (n >= 64u) {
        __builtin_prefetch((const char *)(vj + 0u), 0, 1);
        __builtin_prefetch((const char *)(vj + 16u), 0, 1);
        __builtin_prefetch((const char *)(vj + 32u), 0, 1);
        __builtin_prefetch((const char *)(vj + 48u), 0, 1);
    }
    uint32_t pre_limit = n > 64u ? (n - 64u) : 0u;
    uint32_t m = 0u;
    for (; m < pre_limit; m += 16u) {
        __builtin_prefetch((const char *)(vj + m + 64u), 0, 1);
        __m256i vx0 = _mm256_loadu_si256((const __m256i *)(X + m));
        __m256i vv0 = _mm256_loadu_si256((const __m256i *)(vj + m));
        _mm256_storeu_si256((__m256i *)(X + m), _mm256_xor_si256(vx0, vv0));
        __m256i vx1 = _mm256_loadu_si256((const __m256i *)(X + m + 8u));
        __m256i vv1 = _mm256_loadu_si256((const __m256i *)(vj + m + 8u));
        _mm256_storeu_si256((__m256i *)(X + m + 8u), _mm256_xor_si256(vx1, vv1));
    }
    for (; m < n; m += 8u) {
        __m256i vx = _mm256_loadu_si256((const __m256i *)(X + m));
        __m256i vv = _mm256_loadu_si256((const __m256i *)(vj + m));
        _mm256_storeu_si256((__m256i *)(X + m), _mm256_xor_si256(vx, vv));
    }
#elif defined(__SSE2__)
    for (uint32_t m = 0; m < n; m += 4u) {
        __m128i vx = _mm_loadu_si128((const __m128i *)(X + m));
        __m128i vv = _mm_loadu_si128((const __m128i *)(vj + m));
        _mm_storeu_si128((__m128i *)(X + m), _mm_xor_si128(vx, vv));
    }
#elif defined(__aarch64__) || defined(__ARM_NEON)
    if (n >= 64u) {
        __builtin_prefetch((const char *)(vj + 0u), 0, 1);
        __builtin_prefetch((const char *)(vj + 16u), 0, 1);
        __builtin_prefetch((const char *)(vj + 32u), 0, 1);
        __builtin_prefetch((const char *)(vj + 48u), 0, 1);
    }
    uint32_t pre_limit = n > 64u ? (n - 64u) : 0u;
    uint32_t m = 0u;
    for (; m < pre_limit; m += 16u) {
        __builtin_prefetch((const char *)(vj + m + 64u), 0, 1);
        vst1q_u32(X + m,       veorq_u32(vld1q_u32(X + m),       vld1q_u32(vj + m)));
        vst1q_u32(X + m + 4u,  veorq_u32(vld1q_u32(X + m + 4u),  vld1q_u32(vj + m + 4u)));
        vst1q_u32(X + m + 8u,  veorq_u32(vld1q_u32(X + m + 8u),  vld1q_u32(vj + m + 8u)));
        vst1q_u32(X + m + 12u, veorq_u32(vld1q_u32(X + m + 12u), vld1q_u32(vj + m + 12u)));
    }
    for (; m < n; m += 4u) {
        vst1q_u32(X + m, veorq_u32(vld1q_u32(X + m), vld1q_u32(vj + m)));
    }
#else
    for (uint32_t m = 0; m < n; m++) X[m] ^= vj[m];
#endif
}

static inline void block_xor_writeback_vec(uint32_t * restrict X, uint32_t * restrict vj, uint32_t n) {
#if defined(__AVX2__)
    if (n >= 64u) {
        __builtin_prefetch((const char *)(vj + 0u), 1, 1);
        __builtin_prefetch((const char *)(vj + 16u), 1, 1);
        __builtin_prefetch((const char *)(vj + 32u), 1, 1);
        __builtin_prefetch((const char *)(vj + 48u), 1, 1);
    }
    uint32_t pre_limit = n > 64u ? (n - 64u) : 0u;
    uint32_t m = 0u;
    for (; m < pre_limit; m += 16u) {
        __builtin_prefetch((const char *)(vj + m + 64u), 1, 1);
        __m256i vx0 = _mm256_loadu_si256((const __m256i *)(X + m));
        __m256i vv0 = _mm256_loadu_si256((const __m256i *)(vj + m));
        __m256i xr0 = _mm256_xor_si256(vx0, vv0);
        _mm256_storeu_si256((__m256i *)(X + m), xr0);
        _mm256_storeu_si256((__m256i *)(vj + m), xr0);

        __m256i vx1 = _mm256_loadu_si256((const __m256i *)(X + m + 8u));
        __m256i vv1 = _mm256_loadu_si256((const __m256i *)(vj + m + 8u));
        __m256i xr1 = _mm256_xor_si256(vx1, vv1);
        _mm256_storeu_si256((__m256i *)(X + m + 8u), xr1);
        _mm256_storeu_si256((__m256i *)(vj + m + 8u), xr1);
    }
    for (; m < n; m += 8u) {
        __m256i vx = _mm256_loadu_si256((const __m256i *)(X + m));
        __m256i vv = _mm256_loadu_si256((const __m256i *)(vj + m));
        __m256i xr = _mm256_xor_si256(vx, vv);
        _mm256_storeu_si256((__m256i *)(X + m), xr);
        _mm256_storeu_si256((__m256i *)(vj + m), xr);
    }
#elif defined(__SSE2__)
    for (uint32_t m = 0; m < n; m += 4u) {
        __m128i vx = _mm_loadu_si128((const __m128i *)(X + m));
        __m128i vv = _mm_loadu_si128((const __m128i *)(vj + m));
        __m128i xr = _mm_xor_si128(vx, vv);
        _mm_storeu_si128((__m128i *)(X + m), xr);
        _mm_storeu_si128((__m128i *)(vj + m), xr);
    }
#elif defined(__aarch64__) || defined(__ARM_NEON)
    if (n >= 64u) {
        __builtin_prefetch((const char *)(vj + 0u), 1, 1);
        __builtin_prefetch((const char *)(vj + 16u), 1, 1);
        __builtin_prefetch((const char *)(vj + 32u), 1, 1);
        __builtin_prefetch((const char *)(vj + 48u), 1, 1);
    }
    uint32_t pre_limit = n > 64u ? (n - 64u) : 0u;
    uint32_t m = 0u;
    for (; m < pre_limit; m += 16u) {
        __builtin_prefetch((const char *)(vj + m + 64u), 1, 1);
        uint32x4_t xr0 = veorq_u32(vld1q_u32(X + m),       vld1q_u32(vj + m));
        uint32x4_t xr1 = veorq_u32(vld1q_u32(X + m + 4u),  vld1q_u32(vj + m + 4u));
        uint32x4_t xr2 = veorq_u32(vld1q_u32(X + m + 8u),  vld1q_u32(vj + m + 8u));
        uint32x4_t xr3 = veorq_u32(vld1q_u32(X + m + 12u), vld1q_u32(vj + m + 12u));
        vst1q_u32(X + m,       xr0); vst1q_u32(vj + m,       xr0);
        vst1q_u32(X + m + 4u,  xr1); vst1q_u32(vj + m + 4u,  xr1);
        vst1q_u32(X + m + 8u,  xr2); vst1q_u32(vj + m + 8u,  xr2);
        vst1q_u32(X + m + 12u, xr3); vst1q_u32(vj + m + 12u, xr3);
    }
    for (; m < n; m += 4u) {
        uint32x4_t xr = veorq_u32(vld1q_u32(X + m), vld1q_u32(vj + m));
        vst1q_u32(X + m, xr);
        vst1q_u32(vj + m, xr);
    }
#else
    for (uint32_t m = 0; m < n; m++) {
        uint32_t xval = X[m] ^ vj[m];
        X[m] = xval;
        vj[m] = xval;
    }
#endif
}

static inline void pack_B_to_X_diag(yespower_ctx_t * restrict ctx, uint32_t r) {
    uint32_t * restrict X = ctx->X;
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
    const uint32_t * restrict B32 = ctx->B.u32;
    for (uint32_t k = 0; k < 2u * r; k++) {
        const uint32_t * restrict bk = B32 + k * 16u;
        uint32_t * restrict xk = X + k * 16u;
        xk[0]  = bk[0];  xk[1]  = bk[5];  xk[2]  = bk[10]; xk[3]  = bk[15];
        xk[4]  = bk[4];  xk[5]  = bk[9];  xk[6]  = bk[14]; xk[7]  = bk[3];
        xk[8]  = bk[8];  xk[9]  = bk[13]; xk[10] = bk[2];  xk[11] = bk[7];
        xk[12] = bk[12]; xk[13] = bk[1];  xk[14] = bk[6];  xk[15] = bk[11];
    }
#else
    const uint8_t * restrict B = ctx->B.u8;
    for (uint32_t k = 0; k < 2u * r; k++) {
        for (uint32_t i = 0; i < 16u; i++) {
            uint32_t bp = (k * 16u + ((i * 5u) & 15u)) * 4u;
            X[k * 16u + i] = load_le32(B + bp);
        }
    }
#endif
}

static inline void unpack_X_to_B_diag(yespower_ctx_t * restrict ctx, uint32_t r) {
    const uint32_t * restrict X = ctx->X;
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
    uint32_t * restrict B32 = ctx->B.u32;
    for (uint32_t k = 0; k < 2u * r; k++) {
        uint32_t * restrict bk = B32 + k * 16u;
        const uint32_t * restrict xk = X + k * 16u;
        bk[0]  = xk[0];  bk[5]  = xk[1];  bk[10] = xk[2];  bk[15] = xk[3];
        bk[4]  = xk[4];  bk[9]  = xk[5];  bk[14] = xk[6];  bk[3]  = xk[7];
        bk[8]  = xk[8];  bk[13] = xk[9];  bk[2]  = xk[10]; bk[7]  = xk[11];
        bk[12] = xk[12]; bk[1]  = xk[13]; bk[6]  = xk[14]; bk[11] = xk[15];
    }
#else
    uint8_t * restrict B = ctx->B.u8;
    for (uint32_t k = 0; k < 2u * r; k++) {
        for (uint32_t i = 0; i < 16u; i++) {
            uint32_t v = X[k * 16u + i];
            uint32_t bp = (k * 16u + ((i * 5u) & 15u)) * 4u;
            store_le32(B + bp, v);
        }
    }
#endif
}

static inline __attribute__((always_inline)) void smix1(yespower_ctx_t * restrict ctx, uint32_t r, uint32_t N, uint32_t * restrict V, int is_s_init) {
    uint32_t * restrict X = ctx->X;
    uint32_t s = 32u * r;

    pack_B_to_X_diag(ctx, r);

    for (uint32_t k = 1; k < r; k++) {
        uint32_t dst = k * 32u;
        block_copy_vec(X + dst, X + dst - 32u, 32u);
        blockmix_pwxform(ctx, X + dst, 1u);
    }

    uint32_t int_idx = (2u * r - 1u) * 16u;
    for (uint32_t i = 0; i < N; i++) {
        uint32_t * restrict vi = V + (size_t)i * s;
        block_copy_vec(vi, X, s);
        if (i > 1u) {
            uint32_t j = yespower_wrap(X[int_idx], i);
            const uint32_t * restrict vj = V + (size_t)j * s;
            block_xor_vec(X, vj, s);
        }
        if (is_s_init) {
            blockmix_salsa(X);
        } else {
            blockmix_pwxform(ctx, X, r);
        }
    }

    unpack_X_to_B_diag(ctx, r);
}

static inline __attribute__((always_inline)) void smix2(yespower_ctx_t * restrict ctx, uint32_t r, uint32_t N, uint32_t Nloop, uint32_t * restrict V) {
    uint32_t * restrict X = ctx->X;
    uint32_t s = 32u * r;
    uint32_t n_mask = N - 1u;
    uint32_t int_idx = (2u * r - 1u) * 16u;

    pack_B_to_X_diag(ctx, r);

    for (uint32_t i = 0; i < Nloop; i++) {
        uint32_t j = X[int_idx] & n_mask;
        uint32_t * restrict vj = V + (size_t)j * s;
        block_xor_writeback_vec(X, vj, s);
        blockmix_pwxform(ctx, X, r);
    }

    unpack_X_to_B_diag(ctx, r);
}

static void yespower_v1_hash_prepared(yespower_ctx_t * restrict ctx, uint32_t w0, uint32_t w1, uint32_t w2, uint32_t nonce_le, const uint8_t *pers, size_t pers_len, uint8_t out[32]) {
    ctx->sOff0 = 0u;
    ctx->sOff1 = 8192u;
    ctx->sOff2 = 16384u;
    ctx->pwxW = 0u;

    uint8_t sha_pass[32];
    sha256_hdr80_with_midstate_words(ctx->hdr_midstate, w0, w1, w2, nonce_le, sha_pass);
    pbkdf2_sha256_32pass_iter1(sha_pass, pers, pers_len, ctx->B.u8, 4096);

    uint8_t first32[32];
    memcpy(first32, ctx->B.u8, 32);

    smix1(ctx, 1u, 768u, ctx->S, 1);
    smix1(ctx, 32u, 2048u, ctx->V, 0);
    smix2(ctx, 32u, 2048u, 684u, ctx->V);

    hmac_sha256_64key_32msg(ctx->B.u8 + (4096 - 64), first32, out);
}

static void yespower_v1_hash(yespower_ctx_t * restrict ctx, const uint8_t hdr[80], const uint8_t *pers, size_t pers_len, uint8_t out[32]) {
    ensure_hdr_midstate(ctx, hdr);
    uint32_t w0 = load_be32(hdr + 64);
    uint32_t w1 = load_be32(hdr + 68);
    uint32_t w2 = load_be32(hdr + 72);
    uint32_t nonce_le = load_le32(hdr + 76);
    yespower_v1_hash_prepared(ctx, w0, w1, w2, nonce_le, pers, pers_len, out);
}

static inline void sha256d_hash_midstate(const uint32_t mid[8], const uint8_t tail16[16], uint8_t out[32]) {
    uint32_t st[8];
    uint32_t w[64];
    memcpy(st, mid, 32);
    w[0] = load_be32(tail16);
    w[1] = load_be32(tail16 + 4);
    w[2] = load_be32(tail16 + 8);
    w[3] = load_be32(tail16 + 12);
    w[4] = 0x80000000u;
    for (int i = 5; i < 15; i++) w[i] = 0u;
    w[15] = 640u;
    sha256_compress_words(st, w);

    for (int i = 0; i < 8; i++) w[i] = st[i];
    w[8] = 0x80000000u;
    for (int i = 9; i < 15; i++) w[i] = 0u;
    w[15] = 256u;
    memcpy(st, SHA256_IV, 32);
    sha256_compress_words(st, w);
    sha256_state_to_bytes(st, out);
}

static inline int hash_le_meets_target_be(const uint8_t hash_le[32], const uint8_t target_be[32]) {
    uint32_t h_msw = ((uint32_t)hash_le[31] << 24) | ((uint32_t)hash_le[30] << 16) |
                     ((uint32_t)hash_le[29] << 8) | (uint32_t)hash_le[28];
    uint32_t t_msw = load_be32(target_be);
    if (h_msw > t_msw) return 0;
    if (h_msw < t_msw) return 1;
    for (int i = 4; i < 32; i++) {
        uint8_t hb = hash_le[31 - i];
        uint8_t tb = target_be[i];
        if (hb < tb) return 1;
        if (hb > tb) return 0;
    }
    return 1;
}

static inline int sha256d_hash_midstate_check(
    const uint32_t mid[8],
    uint32_t w0,
    uint32_t w1,
    uint32_t w2,
    uint32_t nonce_le,
    uint32_t t_msw,
    const uint8_t target_be[32]
) {
    uint32_t st[8];
    uint32_t w[64];
    memcpy(st, mid, 32);
    w[0] = w0;
    w[1] = w1;
    w[2] = w2;
    w[3] = __builtin_bswap32(nonce_le);
    w[4] = 0x80000000u;
    for (int i = 5; i < 15; i++) w[i] = 0u;
    w[15] = 640u;
    sha256_compress_words(st, w);

    for (int i = 0; i < 8; i++) w[i] = st[i];
    w[8] = 0x80000000u;
    for (int i = 9; i < 15; i++) w[i] = 0u;
    w[15] = 256u;
    memcpy(st, SHA256_IV, 32);
    sha256_compress_words(st, w);

    uint32_t h_msw = __builtin_bswap32(st[7]);
    if (h_msw > t_msw) return 0;
    if (h_msw < t_msw) return 1;
    uint8_t out[32];
    sha256_state_to_bytes(st, out);
    return hash_le_meets_target_be(out, target_be);
}

#if defined(__AVX2__)
static inline int sha256d_8way_check_avx2(
    const uint32_t mid[8],
    uint32_t w0,
    uint32_t w1,
    uint32_t w2,
    uint32_t base_nonce_le,
    uint32_t stride,
    uint32_t t_msw,
    const uint8_t target_be[32]
) {
    const __m256i bswap_mask = _mm256_set_epi8(
        12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3,
        12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3
    );

    __m256i st[8], w[16];
    for (int j = 0; j < 8; j++) st[j] = _mm256_set1_epi32((int)mid[j]);
    w[0] = _mm256_set1_epi32((int)w0);
    w[1] = _mm256_set1_epi32((int)w1);
    w[2] = _mm256_set1_epi32((int)w2);

    __m256i nonces = _mm256_set_epi32(
        (int)(base_nonce_le + 7u * stride),
        (int)(base_nonce_le + 6u * stride),
        (int)(base_nonce_le + 5u * stride),
        (int)(base_nonce_le + 4u * stride),
        (int)(base_nonce_le + 3u * stride),
        (int)(base_nonce_le + 2u * stride),
        (int)(base_nonce_le + 1u * stride),
        (int)base_nonce_le
    );
    w[3] = _mm256_shuffle_epi8(nonces, bswap_mask);
    w[4] = _mm256_set1_epi32((int)0x80000000u);
    for (int j = 5; j < 15; j++) w[j] = _mm256_setzero_si256();
    w[15] = _mm256_set1_epi32(640);
    sha256_compress_8x_avx2(st, w);

    for (int j = 0; j < 8; j++) w[j] = st[j];
    w[8] = _mm256_set1_epi32((int)0x80000000u);
    for (int j = 9; j < 15; j++) w[j] = _mm256_setzero_si256();
    w[15] = _mm256_set1_epi32(256);
    for (int j = 0; j < 8; j++) st[j] = _mm256_set1_epi32((int)SHA256_IV[j]);
    sha256_compress_8x_avx2(st, w);

    __m256i h_msw_vec = _mm256_shuffle_epi8(st[7], bswap_mask);
    __m256i bias = _mm256_set1_epi32((int)0x80000000u);
    __m256i h_biased = _mm256_xor_si256(h_msw_vec, bias);
    __m256i t_biased = _mm256_set1_epi32((int)(t_msw ^ 0x80000000u));
    int rej_mask = _mm256_movemask_ps(_mm256_castsi256_ps(_mm256_cmpgt_epi32(h_biased, t_biased)));
    if (__builtin_expect(rej_mask == 0xff, 1)) return 0;

    int found = 0;
    for (int k = 0; k < 8; k++) {
        if ((rej_mask & (1 << k)) == 0) {
            uint32_t lane_nonce = base_nonce_le + (uint32_t)k * stride;
            if (sha256d_hash_midstate_check(mid, w0, w1, w2, lane_nonce, t_msw, target_be)) {
                found |= (1 << k);
            }
        }
    }
    return found;
}
#elif defined(__aarch64__) && defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
static inline int sha256d_4way_check_neon(
    const uint32_t mid[8],
    uint32_t w0,
    uint32_t w1,
    uint32_t w2,
    uint32_t base_nonce_le,
    uint32_t stride,
    uint32_t t_msw,
    const uint8_t target_be[32]
) {
    uint32x4_t st[8], w[16];
    for (int j = 0; j < 8; j++) st[j] = vdupq_n_u32(mid[j]);
    w[0] = vdupq_n_u32(w0);
    w[1] = vdupq_n_u32(w1);
    w[2] = vdupq_n_u32(w2);

    uint32x4_t nonces = {
        base_nonce_le,
        base_nonce_le + stride,
        base_nonce_le + 2u * stride,
        base_nonce_le + 3u * stride
    };
    w[3] = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(nonces)));
    w[4] = vdupq_n_u32(0x80000000u);
    for (int j = 5; j < 15; j++) w[j] = vdupq_n_u32(0u);
    w[15] = vdupq_n_u32(640u);
    sha256_compress_4x_neon(st, w);

    for (int j = 0; j < 8; j++) w[j] = st[j];
    w[8] = vdupq_n_u32(0x80000000u);
    for (int j = 9; j < 15; j++) w[j] = vdupq_n_u32(0u);
    w[15] = vdupq_n_u32(256u);
    for (int j = 0; j < 8; j++) st[j] = vdupq_n_u32(SHA256_IV[j]);
    sha256_compress_4x_neon(st, w);

    uint32x4_t h_msw_vec = vreinterpretq_u32_u8(vrev32q_u8(vreinterpretq_u8_u32(st[7])));
    uint32x4_t le_mask = vcleq_u32(h_msw_vec, vdupq_n_u32(t_msw));
    if (__builtin_expect(vmaxvq_u32(le_mask) == 0u, 1)) return 0;

    int found = 0;
    for (int k = 0; k < 4; k++) {
        uint32_t lane_nonce = base_nonce_le + (uint32_t)k * stride;
        if (sha256d_hash_midstate_check(mid, w0, w1, w2, lane_nonce, t_msw, target_be)) {
            found |= (1 << k);
        }
    }
    return found;
}
#endif

static int hex_to_bytes(const char *hex, uint8_t *out, size_t len) {
    for (size_t i = 0; i < len; i++) {
        unsigned int v = 0;
        char c0 = hex[i * 2];
        char c1 = hex[i * 2 + 1];
        if (!c0 || !c1) return -1;
        if (c0 >= '0' && c0 <= '9') v = (unsigned)(c0 - '0') << 4;
        else if (c0 >= 'a' && c0 <= 'f') v = (unsigned)(c0 - 'a' + 10) << 4;
        else if (c0 >= 'A' && c0 <= 'F') v = (unsigned)(c0 - 'A' + 10) << 4;
        else return -1;

        if (c1 >= '0' && c1 <= '9') v |= (unsigned)(c1 - '0');
        else if (c1 >= 'a' && c1 <= 'f') v |= (unsigned)(c1 - 'a' + 10);
        else if (c1 >= 'A' && c1 <= 'F') v |= (unsigned)(c1 - 'A' + 10);
        else return -1;
        out[i] = (uint8_t)v;
    }
    return 0;
}

static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
}

/* Shared runtime state */
#define MAX_THREADS 64

typedef enum {
    ALGO_YESPOWER_ADVC = 0,
    ALGO_YESPOWER_SUGAR = 1,
    ALGO_YESPOWER_ARM = 2,
    ALGO_SHA256D = 3
} algo_t;

typedef struct {
    pthread_mutex_t mu;
    int running;
    int has_job;
    uint64_t job_seq;
    int threads;
    int duty_cycle;
    algo_t algo;
    uint8_t header[80];
    uint8_t target_be[32];
    char job_id[128];
    char extranonce2[32];
    char ntime[32];
} shared_state_t;

typedef struct {
    int tid;
    shared_state_t *st;
    uint64_t hashes_since;
} worker_arg_t;

static pthread_mutex_t out_mu = PTHREAD_MUTEX_INITIALIZER;

static const uint8_t PERS_ADVC[] = "Let the quest begin";
static const uint8_t PERS_SUGAR[] = "Satoshi Nakamoto 31/Oct/2008 Proof-of-work is essentially one-CPU-one-vote";

static void pin_worker_core(int tid, int threads) {
#if defined(__linux__) && defined(CPU_ZERO)
    if (threads < 2) return;
    cpu_set_t allowed;
    CPU_ZERO(&allowed);
    if (sched_getaffinity(0, sizeof(allowed), &allowed) != 0) return;

    int cpus[MAX_THREADS];
    int count = 0;
    for (int c = 0; c < CPU_SETSIZE && count < MAX_THREADS; c++) {
        if (CPU_ISSET(c, &allowed)) {
            cpus[count++] = c;
        }
    }
    if (count >= 2) {
        cpu_set_t target;
        CPU_ZERO(&target);
        CPU_SET(cpus[tid % count], &target);
        (void)sched_setaffinity(0, sizeof(target), &target);
    }
#else
    (void)tid;
    (void)threads;
#endif
}

static void *worker_loop(void *ptr) {
    worker_arg_t *arg = (worker_arg_t *)ptr;
    shared_state_t *st = arg->st;

#ifdef __linux__
    (void)setpriority(PRIO_PROCESS, 0, 5);
    pin_worker_core(arg->tid, st->threads);
#endif

    yespower_ctx_t *ctx = alloc_yespower_ctx();
    if (!ctx) return NULL;

    uint64_t local_seq = 0;
    uint8_t hdr[80];
    uint8_t target_be[32];
    uint32_t t_msw = 0xffffffffu;
    uint32_t w0 = 0u, w1 = 0u, w2 = 0u;
    algo_t algo = ALGO_YESPOWER_ADVC;
    char job_id[128] = {0};
    char extranonce2[32] = {0};
    char ntime[32] = {0};
    int duty = 95;
    int stride = 1;
    uint32_t nonce = (uint32_t)arg->tid;
    int wrap_notified = 0;
    int yp_batch = 16;
    int sha_batch = 32768;

    /* Stagger initial startup by 0-1.5ms across workers to prevent L3/PMIC thundering herd */
    if (arg->tid > 0) {
        struct timespec stg = {0, (long)((arg->tid & 7) * 200000L)};
        nanosleep(&stg, NULL);
    }

    while (__atomic_load_n(&st->running, __ATOMIC_RELAXED)) {
        if (!__atomic_load_n(&st->has_job, __ATOMIC_ACQUIRE)) {
            struct timespec ts = {0, 30000000L};
            nanosleep(&ts, NULL);
            continue;
        }

        uint64_t cur_seq = __atomic_load_n(&st->job_seq, __ATOMIC_ACQUIRE);
        if (local_seq != cur_seq) {
            pthread_mutex_lock(&st->mu);
            local_seq = st->job_seq;
            memcpy(hdr, st->header, 80);
            memcpy(target_be, st->target_be, 32);
            algo = st->algo;
            duty = __atomic_load_n(&st->duty_cycle, __ATOMIC_RELAXED);
            stride = st->threads > 0 ? st->threads : 1;
            snprintf(job_id, sizeof(job_id), "%s", st->job_id);
            snprintf(extranonce2, sizeof(extranonce2), "%s", st->extranonce2);
            snprintf(ntime, sizeof(ntime), "%s", st->ntime);
            pthread_mutex_unlock(&st->mu);
            t_msw = load_be32(target_be);
            w0 = load_be32(hdr + 64);
            w1 = load_be32(hdr + 68);
            w2 = load_be32(hdr + 72);
            nonce = (uint32_t)arg->tid;
            wrap_notified = 0;
            ctx->has_hdr_midstate = 0;
            ensure_hdr_midstate(ctx, hdr);
        } else {
            duty = __atomic_load_n(&st->duty_cycle, __ATOMIC_RELAXED);
        }

        const uint8_t *pers = NULL;
        size_t pers_len = 0;
        if (algo == ALGO_YESPOWER_ADVC) {
            pers = PERS_ADVC;
            pers_len = sizeof(PERS_ADVC) - 1;
        } else if (algo == ALGO_YESPOWER_SUGAR) {
            pers = PERS_SUGAR;
            pers_len = sizeof(PERS_SUGAR) - 1;
        }

        int batch = (algo == ALGO_SHA256D) ? sha_batch : yp_batch;
        uint8_t hash_le[32];
        double t0 = now_ms();
        uint64_t done = 0;

        if (algo == ALGO_SHA256D) {
            uint32_t ustride = (uint32_t)stride;
            int i = 0;
#if defined(__AVX2__)
            for (; i + 8 <= batch; i += 8) {
                if ((i & 1023) == 0) {
                    if (__atomic_load_n(&st->job_seq, __ATOMIC_ACQUIRE) != local_seq ||
                        !__atomic_load_n(&st->running, __ATOMIC_RELAXED)) {
                        break;
                    }
                }
                done += 8;
                int found_mask = sha256d_8way_check_avx2(ctx->hdr_midstate, w0, w1, w2, nonce, ustride, t_msw, target_be);
                if (__builtin_expect(found_mask != 0, 0)) {
                    for (int k = 0; k < 8; k++) {
                        if (found_mask & (1 << k)) {
                            uint32_t hit_nonce = nonce + (uint32_t)k * ustride;
                            pthread_mutex_lock(&out_mu);
                            printf("{\"type\":\"share\",\"workerId\":%d,\"jobId\":\"%s\",\"extranonce2\":\"%s\",\"ntime\":\"%s\",\"nonceHex\":\"%08x\"}\n",
                                   arg->tid, job_id, extranonce2, ntime, hit_nonce);
                            fflush(stdout);
                            pthread_mutex_unlock(&out_mu);
                        }
                    }
                }
                uint64_t next_wide = (uint64_t)nonce + 8ULL * (uint64_t)ustride;
                uint32_t next_nonce = (uint32_t)next_wide;
                if (next_wide > 0xffffffffULL && arg->tid == 0 && !wrap_notified) {
                    wrap_notified = 1;
                    pthread_mutex_lock(&out_mu);
                    printf("{\"type\":\"nonce_wrap\",\"workerId\":%d,\"jobId\":\"%s\",\"extranonce2\":\"%s\"}\n",
                           arg->tid, job_id, extranonce2);
                    fflush(stdout);
                    pthread_mutex_unlock(&out_mu);
                }
                nonce = next_nonce;
            }
#elif defined(__aarch64__) && defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
            for (; i + 4 <= batch; i += 4) {
                if ((i & 1023) == 0) {
                    if (__atomic_load_n(&st->job_seq, __ATOMIC_ACQUIRE) != local_seq ||
                        !__atomic_load_n(&st->running, __ATOMIC_RELAXED)) {
                        break;
                    }
                }
                done += 4;
                int found_mask = sha256d_4way_check_neon(ctx->hdr_midstate, w0, w1, w2, nonce, ustride, t_msw, target_be);
                if (__builtin_expect(found_mask != 0, 0)) {
                    for (int k = 0; k < 4; k++) {
                        if (found_mask & (1 << k)) {
                            uint32_t hit_nonce = nonce + (uint32_t)k * ustride;
                            pthread_mutex_lock(&out_mu);
                            printf("{\"type\":\"share\",\"workerId\":%d,\"jobId\":\"%s\",\"extranonce2\":\"%s\",\"ntime\":\"%s\",\"nonceHex\":\"%08x\"}\n",
                                   arg->tid, job_id, extranonce2, ntime, hit_nonce);
                            fflush(stdout);
                            pthread_mutex_unlock(&out_mu);
                        }
                    }
                }
                uint64_t next_wide = (uint64_t)nonce + 4ULL * (uint64_t)ustride;
                uint32_t next_nonce = (uint32_t)next_wide;
                if (next_wide > 0xffffffffULL && arg->tid == 0 && !wrap_notified) {
                    wrap_notified = 1;
                    pthread_mutex_lock(&out_mu);
                    printf("{\"type\":\"nonce_wrap\",\"workerId\":%d,\"jobId\":\"%s\",\"extranonce2\":\"%s\"}\n",
                           arg->tid, job_id, extranonce2);
                    fflush(stdout);
                    pthread_mutex_unlock(&out_mu);
                }
                nonce = next_nonce;
            }
#endif
            for (; i < batch; i++) {
                if ((i & 1023) == 0) {
                    if (__atomic_load_n(&st->job_seq, __ATOMIC_ACQUIRE) != local_seq ||
                        !__atomic_load_n(&st->running, __ATOMIC_RELAXED)) {
                        break;
                    }
                }
                done++;
                if (sha256d_hash_midstate_check(ctx->hdr_midstate, w0, w1, w2, nonce, t_msw, target_be)) {
                    pthread_mutex_lock(&out_mu);
                    printf("{\"type\":\"share\",\"workerId\":%d,\"jobId\":\"%s\",\"extranonce2\":\"%s\",\"ntime\":\"%s\",\"nonceHex\":\"%08x\"}\n",
                           arg->tid, job_id, extranonce2, ntime, nonce);
                    fflush(stdout);
                    pthread_mutex_unlock(&out_mu);
                }
                uint32_t next_nonce = nonce + ustride;
                if (next_nonce < nonce && arg->tid == 0 && !wrap_notified) {
                    wrap_notified = 1;
                    pthread_mutex_lock(&out_mu);
                    printf("{\"type\":\"nonce_wrap\",\"workerId\":%d,\"jobId\":\"%s\",\"extranonce2\":\"%s\"}\n",
                           arg->tid, job_id, extranonce2);
                    fflush(stdout);
                    pthread_mutex_unlock(&out_mu);
                }
                nonce = next_nonce;
            }
        } else {
            for (int i = 0; i < batch; i++) {
                if (__atomic_load_n(&st->job_seq, __ATOMIC_ACQUIRE) != local_seq ||
                    !__atomic_load_n(&st->running, __ATOMIC_RELAXED)) {
                    break;
                }

                yespower_v1_hash_prepared(ctx, w0, w1, w2, nonce, pers, pers_len, hash_le);
                done++;

                uint32_t h_msw = ((uint32_t)hash_le[31] << 24) | ((uint32_t)hash_le[30] << 16) |
                                 ((uint32_t)hash_le[29] << 8) | (uint32_t)hash_le[28];
                if (h_msw <= t_msw && hash_le_meets_target_be(hash_le, target_be)) {
                    pthread_mutex_lock(&out_mu);
                    printf("{\"type\":\"share\",\"workerId\":%d,\"jobId\":\"%s\",\"extranonce2\":\"%s\",\"ntime\":\"%s\",\"nonceHex\":\"%08x\"}\n",
                           arg->tid, job_id, extranonce2, ntime, nonce);
                    fflush(stdout);
                    pthread_mutex_unlock(&out_mu);
                }
                uint32_t next_nonce = nonce + (uint32_t)stride;
                if (next_nonce < nonce && arg->tid == 0 && !wrap_notified) {
                    wrap_notified = 1;
                    pthread_mutex_lock(&out_mu);
                    printf("{\"type\":\"nonce_wrap\",\"workerId\":%d,\"jobId\":\"%s\",\"extranonce2\":\"%s\"}\n",
                           arg->tid, job_id, extranonce2);
                    fflush(stdout);
                    pthread_mutex_unlock(&out_mu);
                }
                nonce = next_nonce;
            }
        }

        __atomic_fetch_add(&arg->hashes_since, done, __ATOMIC_RELAXED);

        double elapsed = now_ms() - t0;
        if (done == (uint64_t)batch) {
            if (algo == ALGO_SHA256D) {
                if (elapsed < 15.0 && sha_batch < 262144) sha_batch *= 2;
                else if (elapsed > 50.0 && sha_batch > 4096) sha_batch /= 2;
            } else {
                if (elapsed < 22.0 && yp_batch < 32) yp_batch += 2;
                else if (elapsed > 65.0 && yp_batch > 2) yp_batch -= 2;
            }
        }

        int clamped_duty = duty < 20 ? 20 : (duty > 100 ? 100 : duty);
        if (clamped_duty < 98 && elapsed > 0.2) {
            double sleep_ms = elapsed * ((double)(100 - clamped_duty) / (double)clamped_duty);
            if (sleep_ms > 200.0) sleep_ms = 200.0;
            while (sleep_ms >= 1.0 &&
                   __atomic_load_n(&st->job_seq, __ATOMIC_ACQUIRE) == local_seq &&
                   __atomic_load_n(&st->running, __ATOMIC_RELAXED)) {
                double chunk = sleep_ms > 25.0 ? 25.0 : sleep_ms;
                long ns = (long)(chunk * 1000000.0) + (long)(((arg->tid + (int)done) & 3) * 100000L);
                struct timespec ts = { ns / 1000000000L, ns % 1000000000L };
                nanosleep(&ts, NULL);
                sleep_ms -= chunk;
            }
        }
    }

    free_yespower_ctx(ctx);
    return NULL;
}

static void extract_field(const char *line, const char *key, char *dst, size_t max_len) {
    dst[0] = '\0';
    size_t klen = strlen(key);
    const char *p = strstr(line, key);
    if (!p) return;
    p += klen;
    size_t i = 0;
    while (*p && *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n' && i + 1 < max_len) {
        dst[i++] = *p++;
    }
    dst[i] = '\0';
}

static algo_t parse_algo(const char *s) {
    if (strcmp(s, "yespower_sugar") == 0) return ALGO_YESPOWER_SUGAR;
    if (strcmp(s, "yespower_arm") == 0) return ALGO_YESPOWER_ARM;
    if (strcmp(s, "sha256d") == 0) return ALGO_SHA256D;
    return ALGO_YESPOWER_ADVC;
}

static void *stats_reporter_loop(void *ptr) {
    worker_arg_t *args = (worker_arg_t *)ptr;
    shared_state_t *st = args[0].st;
    double last_ms = now_ms();
    while (__atomic_load_n(&st->running, __ATOMIC_RELAXED)) {
        struct timespec ts = {1, 0};
        nanosleep(&ts, NULL);
        if (!__atomic_load_n(&st->running, __ATOMIC_RELAXED)) break;
        double now = now_ms();
        double dt = now - last_ms;
        if (dt < 100.0) dt = 100.0;
        last_ms = now;

        for (int i = 0; i < st->threads; i++) {
            uint64_t h = __atomic_exchange_n(&args[i].hashes_since, 0, __ATOMIC_RELAXED);
            if (h > 0 || __atomic_load_n(&st->has_job, __ATOMIC_RELAXED)) {
                pthread_mutex_lock(&out_mu);
                printf("{\"type\":\"stats\",\"workerId\":%d,\"hashes\":%llu,\"elapsedMs\":%.1f}\n",
                       i, (unsigned long long)h, dt);
                pthread_mutex_unlock(&out_mu);
            }
        }
        fflush(stdout);
    }
    return NULL;
}

static void format_hash_le_to_hex_be(const uint8_t out[32], char dst[65]) {
    for (int i = 0; i < 32; i++) {
        snprintf(dst + i * 2, 3, "%02x", out[31 - i]);
    }
    dst[64] = '\0';
}

static int run_builtin_selftests(void) {
    static const char *TEST_HDR =
        "000000200000000000000000000000000000000000000000000000000000000000000000"
        "11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff"
        "00000000ffff1d0000000000";
    static const char *EXPECTED_ADVC =
        "4d68e58201d60d5d8ed3c7a3a4c601c24aaffeced47d7ed111f387290cd5dd67";
    static const char *EXPECTED_SUGAR =
        "16a788df792e3f3249aa4afb29c961753e7a87cb04ccb7d7f219a18390413a18";
    static const char *EXPECTED_SHA256D =
        "703f3142b6624a6d98d473758360a6376eee8e8faa294f09057585086259c036";

    uint8_t hdr[80], out[32];
    char hex_out[65];
    if (hex_to_bytes(TEST_HDR, hdr, 80) != 0) return 2;

    yespower_ctx_t *ctx = alloc_yespower_ctx();
    if (!ctx) return 2;

    int ok = 1;

    yespower_v1_hash(ctx, hdr, PERS_ADVC, sizeof(PERS_ADVC) - 1, out);
    format_hash_le_to_hex_be(out, hex_out);
    printf("yespower_advc:  %s %s\n", hex_out, strcmp(hex_out, EXPECTED_ADVC) == 0 ? "PASS" : "FAIL");
    if (strcmp(hex_out, EXPECTED_ADVC) != 0) ok = 0;

    yespower_v1_hash(ctx, hdr, PERS_SUGAR, sizeof(PERS_SUGAR) - 1, out);
    format_hash_le_to_hex_be(out, hex_out);
    printf("yespower_sugar: %s %s\n", hex_out, strcmp(hex_out, EXPECTED_SUGAR) == 0 ? "PASS" : "FAIL");
    if (strcmp(hex_out, EXPECTED_SUGAR) != 0) ok = 0;

    ensure_hdr_midstate(ctx, hdr);
    sha256d_hash_midstate(ctx->hdr_midstate, hdr + 64, out);
    format_hash_le_to_hex_be(out, hex_out);
    printf("sha256d:        %s %s\n", hex_out, strcmp(hex_out, EXPECTED_SHA256D) == 0 ? "PASS" : "FAIL");
    if (strcmp(hex_out, EXPECTED_SHA256D) != 0) ok = 0;

    free_yespower_ctx(ctx);
    return ok ? 0 : 1;
}

static int run_pgo_training(void) {
    static const uint8_t TRAIN_HDR[80] = {
        0x00,0x00,0x00,0x20, 0x11,0x22,0x33,0x44, 0x55,0x66,0x77,0x88, 0x99,0x00,0xaa,0xbb,
        0xcc,0xdd,0xee,0xff, 0x01,0x02,0x03,0x04, 0x05,0x06,0x07,0x08, 0x09,0x0a,0x0b,0x0c,
        0x0d,0x0e,0x0f,0x10, 0x11,0x12,0x13,0x14, 0x15,0x16,0x17,0x18, 0x19,0x1a,0x1b,0x1c,
        0x1d,0x1e,0x1f,0x20, 0x21,0x22,0x23,0x24, 0x25,0x26,0x27,0x28, 0x29,0x2a,0x2b,0x2c,
        0x2d,0x2e,0x2f,0x30, 0x31,0x32,0x33,0x34, 0xff,0xff,0x1d,0x00, 0x00,0x00,0x00,0x00
    };
    static const uint8_t EASY_TGT[32] = {
        0x00,0xff,0xff,0xff, 0xff,0xff,0xff,0xff, 0xff,0xff,0xff,0xff, 0xff,0xff,0xff,0xff,
        0xff,0xff,0xff,0xff, 0xff,0xff,0xff,0xff, 0xff,0xff,0xff,0xff, 0xff,0xff,0xff,0xff
    };

    yespower_ctx_t *ctx = alloc_yespower_ctx();
    if (!ctx) return 2;
    ensure_hdr_midstate(ctx, TRAIN_HDR);

    uint32_t w0 = load_be32(TRAIN_HDR + 64);
    uint32_t w1 = load_be32(TRAIN_HDR + 68);
    uint32_t w2 = load_be32(TRAIN_HDR + 72);
    uint32_t t_msw = load_be32(EASY_TGT);
    uint8_t out[32];
    volatile uint32_t sink = 0u;

    for (uint32_t n = 0; n < 48u; n++) {
        yespower_v1_hash_prepared(ctx, w0, w1, w2, n, PERS_ADVC, sizeof(PERS_ADVC) - 1, out);
        sink ^= (uint32_t)hash_le_meets_target_be(out, EASY_TGT);
    }
    for (uint32_t n = 0; n < 16u; n++) {
        yespower_v1_hash_prepared(ctx, w0, w1, w2, n + 100u, PERS_SUGAR, sizeof(PERS_SUGAR) - 1, out);
        sink ^= (uint32_t)out[31];
    }
    for (uint32_t n = 0; n < 12u; n++) {
        yespower_v1_hash_prepared(ctx, w0, w1, w2, n + 200u, NULL, 0u, out);
        sink ^= (uint32_t)out[0];
    }
#if defined(__AVX2__)
    for (uint32_t n = 0; n < 200000u; n += 8u) {
        sink += (uint32_t)sha256d_8way_check_avx2(ctx->hdr_midstate, w0, w1, w2, n, 1u, t_msw, EASY_TGT);
    }
#elif defined(__aarch64__) && defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
    for (uint32_t n = 0; n < 200000u; n += 4u) {
        sink += (uint32_t)sha256d_4way_check_neon(ctx->hdr_midstate, w0, w1, w2, n, 1u, t_msw, EASY_TGT);
    }
#else
    for (uint32_t n = 0; n < 200000u; n++) {
        sink += (uint32_t)sha256d_hash_midstate_check(ctx->hdr_midstate, w0, w1, w2, n, t_msw, EASY_TGT);
    }
#endif

    (void)sink;
    free_yespower_ctx(ctx);
    return 0;
}

int main(int argc, char **argv) {
    if (argc >= 2 && strcmp(argv[1], "--pgo-train") == 0) {
        return run_pgo_training();
    }
    if (argc >= 2 && strcmp(argv[1], "--selftest") == 0) {
        if (argc == 2) {
            return run_builtin_selftests();
        }
        if (argc < 4) {
            fprintf(stderr, "Usage: %s --selftest [<algo> <hdr_hex>]\n", argv[0]);
            return 2;
        }
        algo_t a = parse_algo(argv[2]);
        uint8_t hdr[80], out[32];
        if (strlen(argv[3]) < 160 || hex_to_bytes(argv[3], hdr, 80) != 0) {
            fprintf(stderr, "invalid header hex\n");
            return 2;
        }
        yespower_ctx_t *ctx = alloc_yespower_ctx();
        if (!ctx) return 2;
        if (a == ALGO_SHA256D) {
            ensure_hdr_midstate(ctx, hdr);
            sha256d_hash_midstate(ctx->hdr_midstate, hdr + 64, out);
        } else {
            const uint8_t *pers = a == ALGO_YESPOWER_SUGAR ? PERS_SUGAR : (a == ALGO_YESPOWER_ADVC ? PERS_ADVC : NULL);
            size_t plen = a == ALGO_YESPOWER_SUGAR ? sizeof(PERS_SUGAR) - 1 : (a == ALGO_YESPOWER_ADVC ? sizeof(PERS_ADVC) - 1 : 0);
            yespower_v1_hash(ctx, hdr, pers, plen, out);
        }
        for (int i = 31; i >= 0; i--) printf("%02x", out[i]);
        printf("\n");
        free_yespower_ctx(ctx);
        return 0;
    }

    int threads = argc > 1 ? atoi(argv[1]) : 2;
    int duty = argc > 2 ? atoi(argv[2]) : 95;
    if (threads < 1) threads = 1;
    if (threads > MAX_THREADS) threads = MAX_THREADS;
    if (duty < 20) duty = 20;
    if (duty > 100) duty = 100;

    shared_state_t st;
    memset(&st, 0, sizeof(st));
    pthread_mutex_init(&st.mu, NULL);
    st.running = 1;
    st.threads = threads;
    st.duty_cycle = duty;
    st.algo = ALGO_YESPOWER_ADVC;

    worker_arg_t args[MAX_THREADS];
    pthread_t th[MAX_THREADS];
    for (int i = 0; i < threads; i++) {
        args[i].tid = i;
        args[i].st = &st;
        args[i].hashes_since = 0;
        pthread_create(&th[i], NULL, worker_loop, &args[i]);
    }

    pthread_t stats_th;
    pthread_create(&stats_th, NULL, stats_reporter_loop, args);

    pthread_mutex_lock(&out_mu);
    printf("{\"type\":\"ready\",\"threads\":%d,\"dutyCycle\":%d}\n", threads, duty);
    fflush(stdout);
    pthread_mutex_unlock(&out_mu);

    char line[2048];
    while (fgets(line, sizeof(line), stdin)) {
        if (strncmp(line, "STOP", 4) == 0 || strncmp(line, "QUIT", 4) == 0) {
            break;
        } else if (strncmp(line, "DUTY ", 5) == 0) {
            int next_duty = atoi(line + 5);
            if (next_duty < 20) next_duty = 20;
            if (next_duty > 100) next_duty = 100;
            __atomic_store_n(&st.duty_cycle, next_duty, __ATOMIC_RELAXED);
        } else if (strncmp(line, "JOB ", 4) == 0) {
            char algo_s[32], hdr_s[170], tgt_s[70], jid_s[128], en2_s[32], nt_s[32];
            extract_field(line, "algo=", algo_s, sizeof(algo_s));
            extract_field(line, "hdr=", hdr_s, sizeof(hdr_s));
            extract_field(line, "tgt=", tgt_s, sizeof(tgt_s));
            extract_field(line, "job=", jid_s, sizeof(jid_s));
            extract_field(line, "en2=", en2_s, sizeof(en2_s));
            extract_field(line, "nt=", nt_s, sizeof(nt_s));

            algo_t next_algo = parse_algo(algo_s);
            uint8_t hbuf[80], tbuf[32];
            if (strlen(hdr_s) >= 160 && strlen(tgt_s) >= 64 &&
                hex_to_bytes(hdr_s, hbuf, 80) == 0 && hex_to_bytes(tgt_s, tbuf, 32) == 0) {
                pthread_mutex_lock(&st.mu);
                st.algo = next_algo;
                memcpy(st.header, hbuf, 80);
                memcpy(st.target_be, tbuf, 32);
                snprintf(st.job_id, sizeof(st.job_id), "%s", jid_s);
                snprintf(st.extranonce2, sizeof(st.extranonce2), "%s", en2_s);
                snprintf(st.ntime, sizeof(st.ntime), "%s", nt_s);
                __atomic_store_n(&st.job_seq, st.job_seq + 1u, __ATOMIC_RELEASE);
                __atomic_store_n(&st.has_job, 1, __ATOMIC_RELEASE);
                pthread_mutex_unlock(&st.mu);
            }
        }
    }

    __atomic_store_n(&st.running, 0, __ATOMIC_RELEASE);
    pthread_join(stats_th, NULL);
    for (int i = 0; i < threads; i++) pthread_join(th[i], NULL);
    pthread_mutex_destroy(&st.mu);
    return 0;
}
