#ifndef HUMLA_ECHO_LIVE_H
#define HUMLA_ECHO_LIVE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* One take's live echo canceller. Not thread-safe: call it from one queue. */
typedef struct HumlaEchoLive HumlaEchoLive;

/* NULL if it can't be built; record without it then. */
HumlaEchoLive *humla_echo_live_new(uint32_t sample_rate);
void humla_echo_live_free(HumlaEchoLive *handle);

/* The system stream's start, in ms after the mic's: cancels from the start
   until a lag is measured. Ignored once a lag is known. */
void humla_echo_live_seed(HumlaEchoLive *handle, double lag_ms);

void humla_echo_live_push_mic(HumlaEchoLive *handle, const float *samples, size_t len);
void humla_echo_live_push_sys(HumlaEchoLive *handle, const float *samples, size_t len);

/* Copies up to `cap` cleaned mic samples into `out` and returns how many.
   Call again while it fills `out`. Every mic sample pushed comes out once,
   in order: cleaned, or as pushed if the canceller failed. */
size_t humla_echo_live_pull(HumlaEchoLive *handle, float *out, size_t cap);

/* Ends the take: what remains becomes available to pull, and pushes after it
   are ignored. */
void humla_echo_live_finish(HumlaEchoLive *handle);

/* The report as JSON, NUL-terminated and cut to fit `cap`. Returns the
   length it needs, without the NUL. */
size_t humla_echo_live_report(HumlaEchoLive *handle, char *out, size_t cap);

#ifdef __cplusplus
}
#endif

#endif
