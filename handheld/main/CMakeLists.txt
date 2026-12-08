idf_component_register(
    SRCS "main.c" "monitor/lan_core.c" "monitor/monitor_logic.c" "monitor/monitor_settings.c" "monitor/monitor_ui.c"
         "../assets/fonts/monitor_font_16.c"
    EMBED_TXTFILES "monitor/setup.html"
    INCLUDE_DIRS "." "monitor"
    REQUIRES bsp esp_wifi esp_pm esp_driver_gpio esp_netif esp_http_server esp_event esp_timer
             json nvs_flash mbedtls esp_hw_support lwip
)

# Keep rendering safe on the default ESP-IDF startup task. The compiler checks
# the target's actual frame size; host rendering alone cannot catch this fault.
set_source_files_properties("monitor/monitor_ui.c" PROPERTIES
    COMPILE_OPTIONS "-Werror=frame-larger-than=1024")
