#pragma once
#include "lan_core.h"
#define MONITOR_PAGE_COUNT 8
#include "monitor_logic.h"
#include "monitor_settings.h"
enum { MONITOR_HOME, MONITOR_DETAILS, MONITOR_TASKS, MONITOR_PROGRESS,
       MONITOR_TOOLS, MONITOR_USAGE, MONITOR_NETWORK, MONITOR_SYNC };
typedef struct {
    unsigned page, menu_selection, peer_selection, scroll, setup_step, setup_seconds;
    bool menu, confirm_forget, wifi, setup, sleeping, volume_edit;
    int battery, rssi, brightness;
    monitor_settings_t settings;
    char ip[20], ssid[33], ap_name[33], ap_password[17], message[161];
} monitor_view_t;
void monitor_ui_init(void);
void monitor_ui_set_theme(bool dark);
void monitor_ui_set_awake(bool awake);
void monitor_ui_render(const lan_core_t *core, const monitor_view_t *view, uint64_t now);
/* Call only while holding the LVGL lock. */
unsigned monitor_ui_progress_pages(const char *text);
