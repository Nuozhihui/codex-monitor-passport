#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#define MONITOR_SETUP_WINDOW_MS 600000ULL
#define MONITOR_SETUP_GRACE_MS 300000ULL
bool monitor_wifi_qr(char *out, size_t capacity, const char *ssid, const char *password);
void monitor_duration(char *out, size_t capacity, double seconds);
void monitor_amount(char *out, size_t capacity, double value);
uint64_t monitor_setup_deadline(uint64_t current, uint64_t now, bool connected);
/* Network-order bytes. IPv4-mapped IPv6 is accepted, native IPv6 is not. */
bool monitor_ap_destination(const uint8_t *address, size_t length, const uint8_t ap_ipv4[4]);
