#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "esp_pm.h"
#include "esp_event.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "driver/gpio.h"
#include "nvs.h"
#include "nvs_flash.h"
#include "lwip/sockets.h"
#include "bsp_battery.h"
#include "bsp_audio.h"
#include "bsp_button.h"
#include "bsp_display.h"
#include "monitor/lan_core.h"
#include "monitor/monitor_ui.h"

static const char *TAG="passport_lan";
static lan_core_t s_core;
static monitor_view_t s_view;
static SemaphoreHandle_t s_lock;
static QueueHandle_t s_keys;
static QueueHandle_t s_sound;
static TaskHandle_t s_app_task;
static esp_pm_lock_handle_t s_awake_lock;
static atomic_bool s_wifi_connected, s_setup_requested, s_wifi_retry, s_got_ip;
static atomic_bool s_remote_wake;
static esp_netif_t *s_sta, *s_ap;
static httpd_handle_t s_http;
static httpd_handle_t s_setup_http;
static char s_setup_token[33];
static uint64_t s_setup_deadline, s_last_key, s_next_retry;
static portMUX_TYPE s_prompt_lock=portMUX_INITIALIZER_UNLOCKED;
static char s_shown_request[81];
static unsigned s_ui_generation, s_shown_generation;
static atomic_int s_disconnect_reason;
static bool s_setup_connecting;
static bool s_theme_pending;
typedef struct { uint8_t volume; } sound_event_t;
static char s_last_audio_id[161],s_last_audio_status[20];
typedef struct { bsp_btn_t button; bsp_btn_ev_t event; char request[81]; unsigned generation; } key_event_t;
static uint64_t now_ms(void) { return (uint64_t)esp_timer_get_time()/1000; }
static void random_bytes(void *user,uint8_t *bytes,size_t count) { (void)user; esp_fill_random(bytes,count); }
static void load_settings(void)
{
    monitor_settings_defaults(&s_view.settings);
    nvs_handle_t nvs;if(nvs_open("monitor_ui",NVS_READONLY,&nvs)!=ESP_OK)return;
    size_t size=sizeof(s_view.settings);
    monitor_settings_t saved;
    if(nvs_get_blob(nvs,"prefs_v1",&saved,&size)==ESP_OK&&size==sizeof(saved)&&monitor_settings_valid(&saved))
        s_view.settings=saved;
    nvs_close(nvs);
    s_view.brightness=(int)monitor_brightness_percent(s_view.settings.brightness_index);
}
static bool save_settings(void)
{
    nvs_handle_t nvs;if(nvs_open("monitor_ui",NVS_READWRITE,&nvs)!=ESP_OK)return false;
    esp_err_t err=nvs_set_blob(nvs,"prefs_v1",&s_view.settings,sizeof(s_view.settings));
    if(err==ESP_OK)err=nvs_commit(nvs);
    nvs_close(nvs);return err==ESP_OK;
}
static bool settings_rollback(const monitor_settings_t *old)
{
    if(save_settings()) {s_view.message[0]=0;return true;}
    s_view.settings=*old;s_view.brightness=(int)monitor_brightness_percent(old->brightness_index);
    lan_copy(s_view.message,sizeof(s_view.message),"设置保存失败，已恢复上次设置");return false;
}
static void sound_preview(void)
{
    sound_event_t event={.volume=s_view.settings.volume};
    if(s_view.settings.sound_enabled&&event.volume&&s_sound)xQueueSend(s_sound,&event,0);
}
static void sound_task(void *arg)
{
    (void)arg;
    bool initialized=false;
    static const int16_t wave[32]={0,6393,12539,18204,23170,27245,30273,32137,32767,32137,30273,27245,23170,18204,12539,6393,0,-6393,-12539,-18204,-23170,-27245,-30273,-32137,-32767,-32137,-30273,-27245,-23170,-18204,-12539,-6393};
    sound_event_t event;
    for(;;) {
        if(xQueueReceive(s_sound,&event,initialized?pdMS_TO_TICKS(1800):portMAX_DELAY)!=pdTRUE) {
            if(initialized) {bsp_audio_deinit();initialized=false;}
            continue;
        }
        if(!event.volume) {if(initialized) {bsp_audio_deinit();initialized=false;}continue;}
        if(!initialized) {
            if(bsp_audio_init()!=ESP_OK||bsp_audio_set_format(8000,16,1)!=ESP_OK) {
                bsp_audio_deinit();ESP_LOGW(TAG,"Sound is unavailable; visual alerts remain enabled");continue;
            }
            initialized=true;
        }
        int16_t pcm[800];
        uint32_t phase=0;
        for(unsigned i=0;i<800;++i) {
            unsigned hz=i<400?660:880;
            phase+=(uint32_t)(((uint64_t)hz<<32)/8000U);
            int32_t envelope=i<48?(int32_t)i*680:i>752?(int32_t)(799-i)*680:32767;
            pcm[i]=(int16_t)(((int32_t)wave[phase>>27]*envelope/32767)*event.volume/100);
        }
        bsp_audio_set_volume(100);
        if(bsp_audio_write(pcm,sizeof(pcm))!=ESP_OK)ESP_LOGW(TAG,"Sound output failed");
    }
}
static bool save_peers(void *user,const lan_peer_t peers[LAN_PEERS])
{
    (void)user; nvs_handle_t nvs;
    if(nvs_open("codex_lan",NVS_READWRITE,&nvs)!=ESP_OK)return false;
    esp_err_t err=nvs_set_blob(nvs,"peers_v1",peers,sizeof(lan_peer_t)*LAN_PEERS);
    if(err==ESP_OK)err=nvs_commit(nvs);
    nvs_close(nvs); return err==ESP_OK;
}
static void load_peers(void)
{
    nvs_handle_t nvs; if(nvs_open("codex_lan",NVS_READONLY,&nvs)!=ESP_OK)return;
    size_t size=sizeof(s_core.peers);
    if(nvs_get_blob(nvs,"peers_v1",s_core.peers,&size)!=ESP_OK || size!=sizeof(s_core.peers)) memset(s_core.peers,0,sizeof(s_core.peers));
    nvs_close(nvs);
    for(int i=0;i<LAN_PEERS;++i) {
        lan_peer_t *p=&s_core.peers[i];
        if(!memchr(p->pc_id,0,sizeof(p->pc_id)) || !memchr(p->pairing_id,0,sizeof(p->pairing_id)) || !memchr(p->name,0,sizeof(p->name)) || p->secret[64] || (p->pc_id[0] && strlen(p->secret)!=64))memset(p,0,sizeof(*p));
    }
}
static void button_callback(bsp_btn_t button,bsp_btn_ev_t event,void *user)
{
    static bool consume_wake_gesture;
    if(event==BSP_BTN_PRESS&&bsp_button_wake_pending()) {
        consume_wake_gesture=true;atomic_store(&s_remote_wake,true);
        if(s_app_task)xTaskNotifyGive(s_app_task);
        return;
    }
    (void)user; if(event!=BSP_BTN_CLICK && event!=BSP_BTN_LONG && event!=BSP_BTN_DOUBLE)return;
    if(consume_wake_gesture) {consume_wake_gesture=false;return;}
    key_event_t k={.button=button,.event=event};
    portENTER_CRITICAL(&s_prompt_lock);
    memcpy(k.request,s_shown_request,sizeof(k.request)); k.generation=s_shown_generation;
    portEXIT_CRITICAL(&s_prompt_lock);
    if(xQueueSend(s_keys,&k,0)==pdTRUE&&s_app_task)xTaskNotifyGive(s_app_task);
}
static void wifi_event(void *arg,esp_event_base_t base,int32_t event,void *data)
{
    (void)arg;
    if(base==IP_EVENT && event==IP_EVENT_STA_GOT_IP) {
        atomic_store(&s_wifi_connected,true);atomic_store(&s_got_ip,true);atomic_store(&s_disconnect_reason,0);
    }
    if(base==WIFI_EVENT && event==WIFI_EVENT_STA_DISCONNECTED) {
        const wifi_event_sta_disconnected_t *d=data;
        atomic_store(&s_disconnect_reason,d?d->reason:0);
        atomic_store(&s_wifi_connected,false);atomic_store(&s_wifi_retry,true);
    }
}
static void setup_stop(void)
{
    if(!s_view.setup)return;
    esp_wifi_set_mode(WIFI_MODE_STA); s_view.setup=false; s_view.setup_step=0; s_setup_token[0]=0; s_ui_generation++;
}
static void setup_start(void)
{
    uint8_t bytes[12]; esp_fill_random(bytes,sizeof(bytes));
    snprintf(s_view.ap_name,sizeof(s_view.ap_name),"Passport-%.6s",s_core.device_id+strlen(s_core.device_id)-6);
    snprintf(s_view.ap_password,sizeof(s_view.ap_password),"%02x%02x%02x%02x%02x",bytes[0],bytes[1],bytes[2],bytes[3],bytes[4]);
    for(int i=0;i<12;++i)snprintf(s_setup_token+i*2,3,"%02x",bytes[i]);
    wifi_config_t config={0};
    lan_copy((char *)config.ap.ssid,sizeof(config.ap.ssid),s_view.ap_name);
    lan_copy((char *)config.ap.password,sizeof(config.ap.password),s_view.ap_password);
    config.ap.authmode=WIFI_AUTH_WPA2_PSK; config.ap.max_connection=2; config.ap.channel=1;
    ESP_ERROR_CHECK_WITHOUT_ABORT(esp_wifi_set_mode(WIFI_MODE_APSTA));
    if(esp_wifi_set_config(WIFI_IF_AP,&config)!=ESP_OK) { lan_copy(s_view.message,sizeof(s_view.message),"无法开启配网热点"); return; }
    s_view.setup=true; s_view.setup_step=0; s_view.message[0]=0; s_view.menu=false; s_view.confirm_forget=false; s_setup_deadline=now_ms()+MONITOR_SETUP_WINDOW_MS; s_ui_generation++;
}
static bool ap_request(httpd_req_t *req)
{
    if(!s_view.setup)return false;
    struct sockaddr_storage local={0}; socklen_t size=sizeof(local);
    esp_netif_ip_info_t ip;
    if(getsockname(httpd_req_to_sockfd(req),(struct sockaddr *)&local,&size)!=0||esp_netif_get_ip_info(s_ap,&ip)!=ESP_OK)return false;
    const uint8_t *ap=(const uint8_t *)&ip.ip.addr;
    if(local.ss_family==AF_INET&&size>=sizeof(struct sockaddr_in))
        return monitor_ap_destination((const uint8_t *)&((struct sockaddr_in *)&local)->sin_addr,4,ap);
#if CONFIG_LWIP_IPV6
    if(local.ss_family==AF_INET6&&size>=sizeof(struct sockaddr_in6))
        return monitor_ap_destination((const uint8_t *)&((struct sockaddr_in6 *)&local)->sin6_addr,16,ap);
#endif
    return false;
}
extern const char setup_html_start[] asm("_binary_setup_html_start");
static bool setup_authorized(httpd_req_t *req)
{
    char token[40];
    return ap_request(req)&&httpd_req_get_hdr_value_str(req,"X-Folo-Setup",token,sizeof(token))==ESP_OK&&
        s_setup_token[0]&&!strcmp(token,s_setup_token);
}
static esp_err_t root_get(httpd_req_t *req)
{
    char token[33],ip[20];
    xSemaphoreTake(s_lock,portMAX_DELAY);
    bool ap=ap_request(req),connected=atomic_load(&s_wifi_connected);
    lan_copy(token,sizeof(token),s_setup_token);lan_copy(ip,sizeof(ip),s_view.ip);
    xSemaphoreGive(s_lock);
    httpd_resp_set_type(req,"text/html; charset=utf-8");httpd_resp_set_hdr(req,"Cache-Control","no-store");
    httpd_resp_set_hdr(req,"X-Content-Type-Options","nosniff");
    if(!ap) {
        if(!connected)return httpd_resp_send_err(req,HTTPD_404_NOT_FOUND,"Connect the card hotspot first");
        /* A non-sensitive status landing page remains available on the actual
         * STA address after the temporary AP is gone. No configuration token,
         * credentials, task text or pairing data is exposed on this interface. */
        char html[900];
        snprintf(html,sizeof(html),"<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>AI Passport</title><style>body{font:17px system-ui;background:#f2f2f7;padding:24px;color:#1c1c1e}main{background:white;padding:24px;border-radius:20px;max-width:420px;margin:auto}</style><main><h2>AI Passport 已联网</h2><p>当前地址 http://%s/</p><p>电脑端打开「手持设备」，扫描局域网并发起配对，然后在卡片确认。</p><p>修改 Wi-Fi：在卡片长按确认，选择「扫码连接 Wi-Fi」。</p><p>192.168.4.1 仅在手机连接卡片热点时可用。</p></main>",ip);
        return httpd_resp_sendstr(req,html);
    }
    const char *marker=strstr(setup_html_start,"__SETUP_TOKEN__");
    if(!marker)return httpd_resp_send_err(req,HTTPD_500_INTERNAL_SERVER_ERROR,"Page asset");
    esp_err_t err=httpd_resp_send_chunk(req,setup_html_start,marker-setup_html_start);
    if(err==ESP_OK)err=httpd_resp_send_chunk(req,token,strlen(token));
    const char *tail=marker+strlen("__SETUP_TOKEN__");
    if(err==ESP_OK)err=httpd_resp_send_chunk(req,tail,strlen(tail));
    if(err==ESP_OK)err=httpd_resp_send_chunk(req,NULL,0);
    return err;
}
static esp_err_t setup_status(httpd_req_t *req)
{
    xSemaphoreTake(s_lock,portMAX_DELAY);
    if(!setup_authorized(req)) {xSemaphoreGive(s_lock);return httpd_resp_send_err(req,HTTPD_403_FORBIDDEN,"Setup not authorized");}
    bool connected=atomic_load(&s_wifi_connected);
    int reason=atomic_load(&s_disconnect_reason);
    const char *state=connected?"connected":reason?"retrying":s_setup_connecting?"connecting":"idle";
    const char *message=connected?"连接成功":reason==WIFI_REASON_AUTH_FAIL||reason==WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT||reason==WIFI_REASON_HANDSHAKE_TIMEOUT?"密码可能不正确，请重新填写":reason==WIFI_REASON_NO_AP_FOUND?"未找到 Wi-Fi，请检查名称和 2.4 GHz 网络":reason?"连接未成功，正在重试":"正在连接，请稍候";
    cJSON *j=cJSON_CreateObject();
    cJSON_AddStringToObject(j,"state",state);cJSON_AddStringToObject(j,"message",message);
    cJSON_AddStringToObject(j,"ip",connected?s_view.ip:"");
    cJSON_AddNumberToObject(j,"remainingSeconds",s_view.setup_seconds);
    char *raw=cJSON_PrintUnformatted(j);cJSON_Delete(j);xSemaphoreGive(s_lock);
    if(!raw)return httpd_resp_send_err(req,HTTPD_500_INTERNAL_SERVER_ERROR,"Memory");
    httpd_resp_set_type(req,"application/json");httpd_resp_set_hdr(req,"Cache-Control","no-store");
    esp_err_t err=httpd_resp_sendstr(req,raw);free(raw);return err;
}
static bool receive(httpd_req_t *req,char *body,size_t limit)
{
    if(req->content_len>limit)return false;
    size_t got=0;
    while(got<req->content_len) { int n=httpd_req_recv(req,body+got,req->content_len-got); if(n<=0)return false; got+=(size_t)n; }
    body[got]=0; return true;
}
static esp_err_t setup_post(httpd_req_t *req)
{
    char body[512];
    xSemaphoreTake(s_lock,portMAX_DELAY);
    bool allowed=setup_authorized(req);
    xSemaphoreGive(s_lock);
    if(!allowed)return httpd_resp_send_err(req,HTTPD_403_FORBIDDEN,"Setup not authorized");
    if(req->content_len>sizeof(body)-1 || !receive(req,body,sizeof(body)-1))return httpd_resp_send_err(req,HTTPD_400_BAD_REQUEST,"Body");
    const char *end=NULL;
    cJSON *j=cJSON_ParseWithLengthOpts(body,req->content_len+1,&end,true);
    const cJSON *s=cJSON_GetObjectItemCaseSensitive(j,"ssid"), *p=cJSON_GetObjectItemCaseSensitive(j,"password");
    bool valid=cJSON_IsObject(j)&&cJSON_GetArraySize(j)==2&&!memchr(body,0,req->content_len)&&!strstr(body,"\\u0000")&&cJSON_IsString(s)&&cJSON_IsString(p)&&strlen(s->valuestring)>0&&strlen(s->valuestring)<=32&&(strlen(p->valuestring)==0||(strlen(p->valuestring)>=8&&strlen(p->valuestring)<=63));
    if(!valid) { cJSON_Delete(j); return httpd_resp_send_err(req,HTTPD_400_BAD_REQUEST,"Wi-Fi fields"); }
    wifi_config_t cfg={0}; memcpy(cfg.sta.ssid,s->valuestring,strlen(s->valuestring)); memcpy(cfg.sta.password,p->valuestring,strlen(p->valuestring)); cfg.sta.pmf_cfg.capable=true;
    xSemaphoreTake(s_lock,portMAX_DELAY);
    if(!setup_authorized(req)) {xSemaphoreGive(s_lock);cJSON_Delete(j);memset(body,0,sizeof(body));memset(&cfg,0,sizeof(cfg));return httpd_resp_send_err(req,HTTPD_403_FORBIDDEN,"Setup expired");}
    esp_err_t err=esp_wifi_set_config(WIFI_IF_STA,&cfg);
    if(err==ESP_OK) {
        esp_wifi_disconnect();atomic_store(&s_wifi_connected,false);atomic_store(&s_disconnect_reason,0);
        atomic_store(&s_wifi_retry,true);s_setup_connecting=true;s_next_retry=now_ms()+1000;
        s_setup_deadline=now_ms()+MONITOR_SETUP_WINDOW_MS;
        lan_copy(s_view.message,sizeof(s_view.message),"正在连接，请保持手机联网");
    }
    xSemaphoreGive(s_lock); cJSON_Delete(j); memset(body,0,sizeof(body)); memset(&cfg,0,sizeof(cfg));
    if(err!=ESP_OK)return httpd_resp_send_err(req,HTTPD_500_INTERNAL_SERVER_ERROR,"Storage");
    httpd_resp_set_type(req,"application/json"); return httpd_resp_sendstr(req,"{\"saved\":true}");
}
static esp_err_t lan_http(httpd_req_t *req)
{
    if(req->content_len>LAN_BODY_MAX) { httpd_resp_set_hdr(req,"Connection","close"); return httpd_resp_send_err(req,HTTPD_413_CONTENT_TOO_LARGE,"Too large"); }
    char *body=malloc(req->content_len+1); lan_reply_t *r=malloc(sizeof(*r));
    if(!body || !r) { free(body); free(r); return httpd_resp_send_err(req,HTTPD_500_INTERNAL_SERVER_ERROR,"Memory"); }
    if(!receive(req,body,LAN_BODY_MAX)) { free(body); free(r); return ESP_FAIL; }
    char signature[70]=""; httpd_req_get_hdr_value_str(req,"X-Folo-Signature",signature,sizeof(signature));
    const char *method=req->method==HTTP_GET?"GET":req->method==HTTP_DELETE?"DELETE":"POST";
    xSemaphoreTake(s_lock,portMAX_DELAY);
    unsigned previous_revision=s_core.revision;
    lan_handle(&s_core,method,req->uri,body,req->content_len,signature,now_ms(),r);
    bool pairing_alert=s_core.pending.state==LAN_PAIR_PENDING&&s_core.revision!=previous_revision;
    xSemaphoreGive(s_lock);
    if(pairing_alert){atomic_store(&s_remote_wake,true);if(s_app_task)xTaskNotifyGive(s_app_task);}
    char status[40]; snprintf(status,sizeof(status),"%d %s",r->status,r->status==200?"OK":r->status==202?"Accepted":"Rejected");
    httpd_resp_set_status(req,status); httpd_resp_set_type(req,"application/json"); httpd_resp_set_hdr(req,"Cache-Control","no-store");
    if(r->signature[0])httpd_resp_set_hdr(req,"X-Folo-Signature",r->signature);
    esp_err_t err=httpd_resp_send(req,r->body,HTTPD_RESP_USE_STRLEN);
    memset(body,0,req->content_len); free(body); free(r); return err;
}
static void discovery_task(void *arg)
{
    (void)arg; char *raw=malloc(2049), *response=malloc(1024);
    if(!raw || !response) { free(raw);free(response);vTaskDelete(NULL);return; }
    for(;;) {
        int fd=socket(AF_INET,SOCK_DGRAM,IPPROTO_UDP);
        if(fd<0) { vTaskDelay(pdMS_TO_TICKS(2000));continue; }
        struct sockaddr_in bind_addr={.sin_family=AF_INET,.sin_port=htons(41234),.sin_addr.s_addr=htonl(INADDR_ANY)};
        struct timeval timeout={.tv_sec=1}; setsockopt(fd,SOL_SOCKET,SO_RCVTIMEO,&timeout,sizeof(timeout));
        if(bind(fd,(struct sockaddr *)&bind_addr,sizeof(bind_addr))) { close(fd);vTaskDelay(pdMS_TO_TICKS(2000));continue; }
        uint64_t last=0;
        for(;;) {
            struct sockaddr_in src; socklen_t len=sizeof(src); int n=recvfrom(fd,raw,2049,0,(struct sockaddr *)&src,&len);
            if(n<=0)continue;
            if(n>2048 || !atomic_load(&s_wifi_connected) || now_ms()-last<150)continue;
            esp_netif_ip_info_t ip; if(esp_netif_get_ip_info(s_sta,&ip)!=ESP_OK || (src.sin_addr.s_addr&ip.netmask.addr)!=(ip.ip.addr&ip.netmask.addr))continue;
            xSemaphoreTake(s_lock,portMAX_DELAY); bool valid=lan_discovery(&s_core,raw,(size_t)n,response,1024); xSemaphoreGive(s_lock);
            if(valid) { vTaskDelay(pdMS_TO_TICKS(esp_random()%151));sendto(fd,response,strlen(response),0,(struct sockaddr *)&src,len);last=now_ms(); }
        }
    }
}
static void init_network(void)
{
    ESP_ERROR_CHECK(esp_netif_init()); ESP_ERROR_CHECK(esp_event_loop_create_default());
    s_sta=esp_netif_create_default_wifi_sta(); s_ap=esp_netif_create_default_wifi_ap();
    wifi_init_config_t config=WIFI_INIT_CONFIG_DEFAULT(); ESP_ERROR_CHECK(esp_wifi_init(&config));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT,ESP_EVENT_ANY_ID,wifi_event,NULL));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT,IP_EVENT_STA_GOT_IP,wifi_event,NULL));
    ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_FLASH)); ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA)); ESP_ERROR_CHECK(esp_wifi_start());
    ESP_ERROR_CHECK(esp_wifi_set_ps(WIFI_PS_MIN_MODEM));
    wifi_config_t saved={0}; ESP_ERROR_CHECK(esp_wifi_get_config(WIFI_IF_STA,&saved));
    if(saved.sta.ssid[0])esp_wifi_connect(); else atomic_store(&s_setup_requested,true);
    memset(&saved,0,sizeof(saved));
    httpd_config_t h=HTTPD_DEFAULT_CONFIG(); h.server_port=41235; h.stack_size=8192; h.max_uri_handlers=6; h.max_open_sockets=3; h.lru_purge_enable=true; h.recv_wait_timeout=2; h.send_wait_timeout=2; h.uri_match_fn=httpd_uri_match_wildcard;
    ESP_ERROR_CHECK(httpd_start(&s_http,&h));
    const httpd_uri_t root={.uri="/",.method=HTTP_GET,.handler=root_get}, setup={.uri="/setup",.method=HTTP_POST,.handler=setup_post},
        status={.uri="/setup/status",.method=HTTP_GET,.handler=setup_status};
    ESP_ERROR_CHECK(httpd_register_uri_handler(s_http,&root)); ESP_ERROR_CHECK(httpd_register_uri_handler(s_http,&setup)); ESP_ERROR_CHECK(httpd_register_uri_handler(s_http,&status));
    const httpd_uri_t get={.uri="/folo/v1/*",.method=HTTP_GET,.handler=lan_http}, post={.uri="/folo/v1/*",.method=HTTP_POST,.handler=lan_http}, del={.uri="/folo/v1/*",.method=HTTP_DELETE,.handler=lan_http};
    ESP_ERROR_CHECK(httpd_register_uri_handler(s_http,&get)); ESP_ERROR_CHECK(httpd_register_uri_handler(s_http,&post)); ESP_ERROR_CHECK(httpd_register_uri_handler(s_http,&del));
    /* Browsers use TCP 80 for the address printed on the card. Keep this
     * provisioning listener separate from the frozen LAN protocol port.
     * Both setup handlers reject requests arriving on the STA interface or
     * outside the on-device setup window. Retain :41235 as a fallback. */
    httpd_config_t setup_config=HTTPD_DEFAULT_CONFIG();
    setup_config.server_port=80; setup_config.ctrl_port=32769;
    setup_config.stack_size=6144; setup_config.max_uri_handlers=3;
    setup_config.max_open_sockets=2; setup_config.lru_purge_enable=true;
    setup_config.recv_wait_timeout=2; setup_config.send_wait_timeout=2;
    ESP_ERROR_CHECK(httpd_start(&s_setup_http,&setup_config));
    ESP_ERROR_CHECK(httpd_register_uri_handler(s_setup_http,&root));
    ESP_ERROR_CHECK(httpd_register_uri_handler(s_setup_http,&setup));
    ESP_ERROR_CHECK(httpd_register_uri_handler(s_setup_http,&status));
    ESP_LOGI(TAG,"Provisioning HTTP :80; signed LAN HTTP :41235");
    if(xTaskCreate(discovery_task,"lan_discovery",4096,NULL,3,NULL)!=pdPASS)ESP_LOGE(TAG,"Discovery task allocation failed");
}
static void next_peer(void)
{
    for(int i=0;i<LAN_PEERS;++i) { s_view.peer_selection=(s_view.peer_selection+1)%LAN_PEERS; if(s_core.peers[s_view.peer_selection].pc_id[0])break; }
}
static void handle_key(const key_event_t *key,uint64_t now)
{
    s_last_key=now;
    if(s_view.sleeping)return;
    if(key->generation!=s_ui_generation)return;
    bool click=key->event==BSP_BTN_CLICK, ok=key->button==BSP_BTN_OK, down=key->button==BSP_BTN_DOWN;
    if(s_core.pending.state==LAN_PAIR_PENDING) {
        if(!click || strcmp(key->request,s_core.pending.peer.pairing_id))return;
        if(ok || down) { if(!lan_decide(&s_core,ok,now))lan_copy(s_view.message,sizeof(s_view.message),"保存失败或配对数量已满"); else s_ui_generation++; }
        return;
    }
    if(key->request[0])return;
    if(s_view.confirm_forget) {
        if(click && (ok||down)) { if(ok && !lan_forget(&s_core,s_view.peer_selection))lan_copy(s_view.message,sizeof(s_view.message),"解除失败，请重试"); s_view.confirm_forget=false;s_ui_generation++; }
        return;
    }
    if(key->event==BSP_BTN_DOUBLE) {
        if(ok&&s_view.menu&&s_view.menu_selection==0) {sound_preview();return;}
        if(ok&&!s_view.setup&&!s_view.menu) {s_view.page=MONITOR_HOME;s_view.scroll=0;s_ui_generation++;}
        return;
    }
    if(ok && !click) { s_view.menu=!s_view.menu;s_view.volume_edit=false;s_view.menu_selection=0;s_ui_generation++;return; }
    if(s_view.menu) {
        if(!click)return;
        if(s_view.volume_edit&&!ok) {
            monitor_settings_t old=s_view.settings;
            int volume=(int)s_view.settings.volume+(down?5:-5);
            if(volume<0)volume=0;
            if(volume>100)volume=100;
            s_view.settings.volume=(uint8_t)volume;settings_rollback(&old);
        } else if(!ok)s_view.menu_selection=(s_view.menu_selection+8+(down?1:-1))%8;
        else {
            monitor_settings_t old=s_view.settings;
            switch(s_view.menu_selection) {
            case 0:
                s_view.settings.sound_enabled=!s_view.settings.sound_enabled;settings_rollback(&old);
                if(s_view.settings.sound_enabled)sound_preview();
                else {sound_event_t mute={0};xQueueOverwrite(s_sound,&mute);}
                break;
            case 1:s_view.volume_edit=!s_view.volume_edit;sound_preview();break;
            case 2:s_view.settings.dark_theme=!s_view.settings.dark_theme;s_theme_pending=settings_rollback(&old);break;
            case 3:s_view.settings.screen_timeout_index=(uint8_t)((s_view.settings.screen_timeout_index+1)%4);settings_rollback(&old);break;
            case 4:s_view.settings.brightness_index=(uint8_t)((s_view.settings.brightness_index+1)%3);s_view.brightness=(int)monitor_brightness_percent(s_view.settings.brightness_index);settings_rollback(&old);break;
            case 5:if(s_view.setup)setup_stop();else setup_start();break;
            case 6:next_peer();break;
            case 7:if(s_core.peers[s_view.peer_selection].pc_id[0])s_view.confirm_forget=true;break;
            }
        }
        s_ui_generation++;return;
    }
    if(s_view.setup) {
        if(click && ok && s_view.wifi) {setup_stop();s_view.page=MONITOR_HOME;}
        else if(click) {unsigned steps=s_view.wifi?3:2;s_view.setup_step=(s_view.setup_step+(down||ok?1:steps-1))%steps;}
        s_ui_generation++;return;
    }
    if(ok && click) { s_view.page=(s_view.page+1)%MONITOR_PAGE_COUNT;s_view.scroll=0;s_ui_generation++;return; }
    if(!ok) {
        if(click && s_view.page==MONITOR_PROGRESS) {
            if(down) {
                unsigned pages=1;
                if(s_core.snapshot.count && bsp_lvgl_lock(100)) {
                    pages=monitor_ui_progress_pages(s_core.snapshot.tasks[s_core.snapshot.selected].progress);
                    bsp_lvgl_unlock();
                }
                if(s_view.scroll+1<pages)s_view.scroll++;
            } else if(s_view.scroll)s_view.scroll--;
        } else if(click && s_view.page==MONITOR_SYNC) s_view.scroll=(s_view.scroll+(down?1:2))%3;
        else if(click && (s_view.page==MONITOR_TOOLS || s_view.page==MONITOR_USAGE)) s_view.scroll=!s_view.scroll;
        else { lan_select(&s_core.snapshot,down?1:-1);s_view.scroll=0; }
        s_ui_generation++;
    }
}
static void application_task(void *arg)
{
    (void)arg; s_app_task=xTaskGetCurrentTaskHandle();unsigned last_revision=0;uint64_t last_second=0,next_battery=0;bool last_pending=false;char last_request[81]="";
    s_last_key=now_ms();
    for(;;) {
        uint64_t now=now_ms();
        xSemaphoreTake(s_lock,portMAX_DELAY);
        lan_tick(&s_core,now);
        bool pending=s_core.pending.state==LAN_PAIR_PENDING;
        if(pending!=last_pending || (pending && strcmp(last_request,s_core.pending.peer.pairing_id))) { s_ui_generation++;last_pending=pending;lan_copy(last_request,sizeof(last_request),s_core.pending.peer.pairing_id);if(pending) {s_last_key=now;s_view.menu=false;s_view.message[0]=0;} }
        if(atomic_exchange(&s_setup_requested,false))setup_start();
        if(atomic_exchange(&s_got_ip,false)) {
            s_setup_connecting=false;s_view.message[0]=0;
            if(s_view.setup) {s_setup_deadline=monitor_setup_deadline(s_setup_deadline,now,true);s_view.setup_step=2;s_ui_generation++;}
        }
        if(s_view.setup&&now>=s_setup_deadline)setup_stop();
        s_view.setup_seconds=s_view.setup?(unsigned)((s_setup_deadline-now+999)/1000):0;
        s_view.wifi=atomic_load(&s_wifi_connected);
        if(s_view.setup&&s_setup_connecting&&!s_view.wifi) {
            int reason=atomic_load(&s_disconnect_reason);
            if(reason==WIFI_REASON_AUTH_FAIL||reason==WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT||reason==WIFI_REASON_HANDSHAKE_TIMEOUT)
                lan_copy(s_view.message,sizeof(s_view.message),"密码可能错误，请重试");
            else if(reason==WIFI_REASON_NO_AP_FOUND)
                lan_copy(s_view.message,sizeof(s_view.message),"未找到 Wi-Fi，请检查名称");
        }
        if(atomic_load(&s_wifi_retry) && now>=s_next_retry) { atomic_store(&s_wifi_retry,false);esp_wifi_connect();s_next_retry=now+5000; }
        if(now>=next_battery) { s_view.battery=bsp_battery_soc();next_battery=now+(s_view.sleeping?60000:10000); }
        esp_netif_ip_info_t ip; wifi_ap_record_t ap;
        if(s_view.wifi&&esp_netif_get_ip_info(s_sta,&ip)==ESP_OK)snprintf(s_view.ip,sizeof(s_view.ip),IPSTR,IP2STR(&ip.ip));else strcpy(s_view.ip,"未获得 IP");
        if(s_view.wifi&&esp_wifi_sta_get_ap_info(&ap)==ESP_OK) { memcpy(s_view.ssid,ap.ssid,32);s_view.ssid[32]=0;s_view.rssi=ap.rssi; }
        key_event_t key; bool changed=false; while(xQueueReceive(s_keys,&key,0)==pdTRUE) { handle_key(&key,now);changed=true; }
        uint64_t idle=now-s_last_key;
        unsigned timeout=monitor_timeout_seconds(s_view.settings.screen_timeout_index);
        if(!s_view.sleeping&&monitor_screen_should_sleep(idle,timeout,s_view.menu,s_view.setup,s_core.pending.state==LAN_PAIR_PENDING)) {
            if(bsp_lvgl_lock(500)) {
                if(bsp_button_power_save(true)!=ESP_OK) {
                    bsp_lvgl_unlock();s_last_key=now;xSemaphoreGive(s_lock);vTaskDelay(pdMS_TO_TICKS(100));continue;
                }
                monitor_ui_set_awake(false);ESP_ERROR_CHECK(bsp_lvgl_tick_stop());bsp_lvgl_unlock();
                sound_event_t mute={0};xQueueOverwrite(s_sound,&mute);
                bsp_display_backlight(0);esp_wifi_set_ps(WIFI_PS_MAX_MODEM);s_view.sleeping=true;
                esp_pm_lock_release(s_awake_lock);
                ESP_LOGI(TAG,"Display asleep; GPIO0 wakes button scan, Wi-Fi remains connected");
            } else ESP_LOGW(TAG,"Button wake setup failed; keeping display active");
        }
        bool remote_wake=atomic_exchange(&s_remote_wake,false);
        if(s_view.sleeping&&(changed||remote_wake)) {
            esp_pm_lock_acquire(s_awake_lock);
            s_view.sleeping=false;s_last_key=now;s_ui_generation++;
            bsp_button_power_save(false);esp_wifi_set_ps(WIFI_PS_MIN_MODEM);
            if(bsp_lvgl_lock(-1)) {ESP_ERROR_CHECK(bsp_lvgl_tick_resume());monitor_ui_set_awake(true);bsp_lvgl_unlock();}
            bsp_display_backlight((uint8_t)monitor_brightness_percent(s_view.settings.brightness_index));
            changed=true;
        }
        if(!s_view.sleeping&&s_core.snapshot.count) {
            const lan_task_t *task=&s_core.snapshot.tasks[s_core.snapshot.selected];
            if(strcmp(s_last_audio_id,task->id)) {
                lan_copy(s_last_audio_id,sizeof(s_last_audio_id),task->id);s_last_audio_status[0]=0;
            }
            if(s_view.wifi&&lan_fresh(&s_core.snapshot,now)&&!task->stale&&monitor_audio_should_play(s_view.settings.sound_enabled,s_view.settings.volume,s_last_audio_status,task->status))sound_preview();
            lan_copy(s_last_audio_status,sizeof(s_last_audio_status),task->status);
        }
        if(s_view.sleeping) {
            last_revision=s_core.revision;last_second=now/1000;
            xSemaphoreGive(s_lock);ulTaskNotifyTake(pdTRUE,pdMS_TO_TICKS(10000));continue;
        }
        uint64_t awake_idle=now-s_last_key;
        bsp_display_backlight(awake_idle>=30000?(uint8_t)(s_view.brightness>20?s_view.brightness-10:10):(uint8_t)s_view.brightness);
        if(changed||s_theme_pending||s_core.revision!=last_revision||now/1000!=last_second) {
            if(bsp_lvgl_lock(100)) {
                if(s_theme_pending){monitor_ui_set_theme(s_view.settings.dark_theme);s_theme_pending=false;}
                if(s_view.page==MONITOR_PROGRESS && s_core.snapshot.count) {
                    unsigned pages=monitor_ui_progress_pages(s_core.snapshot.tasks[s_core.snapshot.selected].progress);
                    if(s_view.scroll>=pages)s_view.scroll=pages-1;
                }
                monitor_ui_render(&s_core,&s_view,now);
                portENTER_CRITICAL(&s_prompt_lock);
                lan_copy(s_shown_request,sizeof(s_shown_request),s_core.pending.state==LAN_PAIR_PENDING?s_core.pending.peer.pairing_id:"");s_shown_generation=s_ui_generation;
                portEXIT_CRITICAL(&s_prompt_lock);
                bsp_lvgl_unlock();
                last_revision=s_core.revision;last_second=now/1000;
            }
        }
        xSemaphoreGive(s_lock);vTaskDelay(pdMS_TO_TICKS(100));
    }
}
void app_main(void)
{
    /* Do not erase all NVS on errors: existing Wi-Fi and paired computers are
     * user data. Report a recoverable storage failure instead. */
    ESP_ERROR_CHECK(nvs_flash_init());
    ESP_ERROR_CHECK(esp_pm_configure(&(esp_pm_config_t){.max_freq_mhz=160,.min_freq_mhz=40,.light_sleep_enable=true}));
    ESP_ERROR_CHECK(esp_pm_lock_create(ESP_PM_NO_LIGHT_SLEEP,0,"screen_on",&s_awake_lock));
    ESP_ERROR_CHECK(esp_pm_lock_acquire(s_awake_lock));
    s_lock=xSemaphoreCreateMutex();s_keys=xQueueCreate(8,sizeof(key_event_t));
    s_sound=xQueueCreate(1,sizeof(sound_event_t));
    if(!s_lock||!s_keys||!s_sound) { ESP_LOGE(TAG,"Application allocation failed");return; }
    uint8_t mac[6];ESP_ERROR_CHECK(esp_read_mac(mac,ESP_MAC_WIFI_STA));char device[81];
    snprintf(device,sizeof(device),"passport_%02x%02x%02x%02x%02x%02x",mac[0],mac[1],mac[2],mac[3],mac[4],mac[5]);
    lan_init(&s_core,device,save_peers,random_bytes,NULL);load_peers();
    load_settings();
    s_view.battery=-1;s_view.brightness=(int)monitor_brightness_percent(s_view.settings.brightness_index);
    ESP_ERROR_CHECK(bsp_display_init());if(!bsp_lvgl_init())return;
    if(bsp_lvgl_lock(-1)) { monitor_ui_init();monitor_ui_set_theme(s_view.settings.dark_theme);monitor_ui_render(&s_core,&s_view,now_ms());bsp_lvgl_unlock(); }
    ESP_ERROR_CHECK_WITHOUT_ABORT(bsp_battery_init());ESP_ERROR_CHECK(bsp_button_init(button_callback,NULL));
    init_network();
    if(xTaskCreate(application_task,"passport_ui",6144,NULL,4,NULL)!=pdPASS)ESP_LOGE(TAG,"UI task allocation failed");
    if(xTaskCreate(sound_task,"passport_sound",4096,NULL,2,NULL)!=pdPASS)ESP_LOGE(TAG,"Sound task unavailable; sound remains disabled");
    ESP_LOGI(TAG,"LAN handheld ready: %s; free heap %lu",device,(unsigned long)esp_get_free_heap_size());
}
