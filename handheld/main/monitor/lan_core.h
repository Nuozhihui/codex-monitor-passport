#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "cJSON.h"
#define LAN_PROTOCOL "folotoy-codex-lan"
#define LAN_FIRMWARE "codex-handheld-1.3.0"
#define LAN_VERSION 1
#define LAN_SCHEMA_MAJOR 1
#define LAN_SCHEMA_MINOR 0
#define LAN_PEERS 8
#define LAN_TASKS 8
#define LAN_BODY_MAX 16384
#define LAN_JSON_STRUCTURE_MAX 512
#define LAN_REPLY_MAX 2048

typedef struct {
    char pc_id[81], name[257], pairing_id[81], secret[65];
} lan_peer_t;
typedef struct {
    char id[161], title[401], status[20], raw_status[65], basis[161];
    char model[401], effort[161], progress[2001];
    char tool_type[65], tool_name[321], tool_status[33], turn_id[161];
    double tokens, elapsed, age, updated;
    double input, cached, cache_write, output, reasoning, total;
    int exit_code;
    bool stale, has_tool, has_exit, has_usage, unknown_status;
} lan_task_t;
typedef struct {
    lan_task_t tasks[LAN_TASKS];
    unsigned count, selected, total, running, waiting;
    bool received, missing, truncated, include_text;
    uint64_t received_ms;
    unsigned expires_ms;
    double generated_at, sequence;
    unsigned schema_minor, unknown_statuses;
    char pc_name[257], pc_id[81];
} lan_snapshot_t;

typedef enum { LAN_COMPAT_OK, LAN_COMPAT_VERSION, LAN_COMPAT_SCHEMA, LAN_COMPAT_FEATURE } lan_compat_t;
typedef enum { LAN_PAIR_NONE, LAN_PAIR_PENDING, LAN_PAIR_APPROVED, LAN_PAIR_REJECTED, LAN_PAIR_EXPIRED } lan_pair_state_t;
typedef struct {
    lan_pair_state_t state;
    lan_peer_t peer;
    char code[7];
    uint64_t deadline;
} lan_pending_t;
typedef bool (*lan_save_fn)(void *user, const lan_peer_t peers[LAN_PEERS]);
typedef void (*lan_random_fn)(void *user, uint8_t *bytes, size_t count);
typedef struct {
    char device_id[81];
    lan_peer_t peers[LAN_PEERS];
    char nonces[LAN_PEERS][65];
    uint64_t nonce_deadlines[LAN_PEERS];
    lan_pending_t pending;
    lan_snapshot_t snapshot;
    uint64_t pair_cooldown;
    unsigned revision;
    // Authenticated compatibility outcome only; never persists secrets or changes peers_v1.
    lan_compat_t compatibility;
    lan_save_fn save;
    lan_random_fn random;
    void *user;
} lan_core_t;
typedef struct { int status; char body[LAN_REPLY_MAX], signature[65]; } lan_reply_t;
void lan_init(lan_core_t *core, const char *device_id, lan_save_fn save, lan_random_fn random, void *user);
void lan_tick(lan_core_t *core, uint64_t now);
bool lan_decide(lan_core_t *core, bool approve, uint64_t now);
bool lan_forget(lan_core_t *core, unsigned index);
bool lan_fresh(const lan_snapshot_t *snapshot, uint64_t now);
void lan_select(lan_snapshot_t *snapshot, int direction);
void lan_copy(char *dest, size_t size, const char *source);
bool lan_hmac(const char *secret, const void *raw, size_t size, char out[65]);
bool lan_verify(const char *secret, const void *raw, size_t size, const char *signature);
bool lan_discovery(lan_core_t *core, const char *raw, size_t length, char *out, size_t capacity);
void lan_handle(lan_core_t *core, const char *method, const char *target,
                const char *raw, size_t size, const char *signature, uint64_t now, lan_reply_t *reply);
