#pragma once
#include <stdbool.h>
#include <stdint.h>
#define MONITOR_SETTINGS_MAGIC 0x4d4f4e31U
#define MONITOR_SETTINGS_VERSION 1U
typedef struct {
    uint32_t magic;
    uint8_t version;
    uint8_t sound_enabled;
    uint8_t volume;
    uint8_t dark_theme;
    uint8_t screen_timeout_index;
    uint8_t brightness_index;
    uint8_t reserved[2];
} monitor_settings_t;
void monitor_settings_defaults(monitor_settings_t *settings);
bool monitor_settings_valid(const monitor_settings_t *settings);
unsigned monitor_timeout_seconds(unsigned index);
unsigned monitor_brightness_percent(unsigned index);
bool monitor_audio_should_play(bool enabled, unsigned volume, const char *old_status, const char *new_status);
bool monitor_screen_should_sleep(uint64_t idle_ms, unsigned timeout_seconds, bool menu, bool setup, bool pairing);
