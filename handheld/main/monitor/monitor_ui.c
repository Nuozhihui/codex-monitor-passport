#include "monitor_ui.h"
#include <stdio.h>
#include <string.h>
#include <stdarg.h>
#include "lvgl.h"
LV_FONT_DECLARE(monitor_font_16);
static bool s_dark=true;
#define BG (s_dark?0x101923:0xf2f2f7)
#define CARD (s_dark?0x1c2733:0xffffff)
#define INK (s_dark?0xf4f6fa:0x1c1c1e)
#define MUTED (s_dark?0xa2acb8:0x73737d)
#define BLUE (s_dark?0x67aaff:0x007aff)
#define GREEN (s_dark?0x6ec99c:0x238657)
#define ORANGE (s_dark?0xf1b64d:0xb36b00)
#define RED (s_dark?0xff716b:0xc73636)
static lv_font_t s_font;
static lv_obj_t *s_header,*s_battery,*s_footer,*s_dots;
static lv_obj_t *s_home,*s_detail,*s_setup;
static lv_obj_t *s_hero,*s_icon_bg,*s_left_card,*s_right_card,*s_viewport;
static lv_obj_t *s_home_icon,*s_home_status,*s_home_title,*s_home_progress,*s_home_age;
static lv_obj_t *s_running,*s_waiting,*s_running_label,*s_waiting_label;
static lv_obj_t *s_title,*s_state,*s_body,*s_position;
static lv_obj_t *s_qr,*s_qr_title,*s_qr_hint,*s_qr_caption,*s_qr_note;
static lv_obj_t *s_settings_screen,*s_settings_text,*s_settings_focus;
static const char *s_pages[]={"概览","任务详情","任务列表","最新进展","工具记录","用量记录","连接状态","同步详情"};
static char s_clean[2100],s_last_qr[240];
static void visible(lv_obj_t *obj,bool show)
{
    if(show)lv_obj_remove_flag(obj,LV_OBJ_FLAG_HIDDEN);else lv_obj_add_flag(obj,LV_OBJ_FLAG_HIDDEN);
}
static void scroll_body(void *obj,int32_t value) { lv_obj_set_y(obj,value); }
static void label_text(lv_obj_t *label,const char *text)
{
    size_t used=0;
    while(*text&&used+4<sizeof(s_clean)) {
        const char *start=text;unsigned char lead=(unsigned char)*text++;uint32_t cp=lead;
        unsigned extra=lead>=0xf0?3:lead>=0xe0?2:lead>=0xc0?1:0;
        if(extra) {cp=lead&((1U<<(6U-extra))-1);for(unsigned i=0;i<extra&&*text;++i)cp=(cp<<6)|((unsigned char)*text++&0x3f);}
        lv_font_glyph_dsc_t glyph={0};
        bool supported=cp=='\n'||cp=='\r'||lv_font_get_glyph_dsc(&s_font,&glyph,cp,0);
        if(!supported||glyph.is_placeholder)s_clean[used++]='?';
        else {size_t n=(size_t)(text-start);memcpy(s_clean+used,start,n);used+=n;}
    }
    s_clean[used]=0;
    if(strcmp(lv_label_get_text(label),s_clean)) {
        lv_label_set_text(label,s_clean);
        if(label==s_body) {
            lv_anim_delete(label,scroll_body);lv_obj_set_y(label,0);lv_obj_update_layout(label);
            int32_t overflow=lv_obj_get_height(label)-127;
            if(overflow>0) {
                lv_anim_t a;lv_anim_init(&a);lv_anim_set_var(&a,label);lv_anim_set_exec_cb(&a,scroll_body);
                lv_anim_set_values(&a,0,-overflow);lv_anim_set_duration(&a,(uint32_t)overflow*45+1000);
                lv_anim_set_delay(&a,2200);lv_anim_set_playback_duration(&a,1200);lv_anim_set_playback_delay(&a,1800);
                lv_anim_set_repeat_delay(&a,1800);lv_anim_set_repeat_count(&a,LV_ANIM_REPEAT_INFINITE);lv_anim_start(&a);
            }
        }
    }
}
static lv_obj_t *box(lv_obj_t *parent,int x,int y,int w,int h,uint32_t color,int radius)
{
    lv_obj_t *o=lv_obj_create(parent);lv_obj_remove_style_all(o);lv_obj_set_pos(o,x,y);lv_obj_set_size(o,w,h);
    lv_obj_remove_flag(o,LV_OBJ_FLAG_SCROLLABLE);lv_obj_set_style_bg_color(o,lv_color_hex(color),0);
    lv_obj_set_style_bg_opa(o,LV_OPA_COVER,0);lv_obj_set_style_radius(o,radius,0);return o;
}
static lv_obj_t *label(lv_obj_t *parent,int x,int y,int w,int h,uint32_t color)
{
    lv_obj_t *o=lv_label_create(parent);lv_obj_set_pos(o,x,y);lv_obj_set_size(o,w,h);
    lv_obj_set_style_text_font(o,&s_font,0);lv_obj_set_style_text_color(o,lv_color_hex(color),0);
    lv_label_set_long_mode(o,LV_LABEL_LONG_WRAP);lv_obj_set_style_text_line_space(o,3,0);
    lv_label_set_text(o,"");return o;
}
static lv_obj_t *number(lv_obj_t *parent,int x,int y,int w,int h,uint32_t color)
{
    lv_obj_t *o=label(parent,x,y,w,h,color);lv_obj_set_style_text_font(o,&lv_font_montserrat_28,0);return o;
}
void monitor_ui_init(void)
{
    s_font=monitor_font_16;s_font.fallback=&lv_font_montserrat_14;
    lv_obj_t *screen=lv_screen_active();lv_obj_set_style_bg_color(screen,lv_color_hex(BG),0);
    lv_obj_set_style_bg_opa(screen,LV_OPA_COVER,0);lv_obj_remove_flag(screen,LV_OBJ_FLAG_SCROLLABLE);
    s_header=label(screen,12,9,170,24,INK);s_battery=label(screen,183,9,47,24,MUTED);
    s_footer=label(screen,12,298,220,22,MUTED);s_dots=label(screen,12,277,218,21,MUTED);
    s_home=box(screen,0,38,240,236,BG,0);
    s_hero=box(s_home,10,0,220,149,CARD,18);
    s_icon_bg=box(s_hero,12,12,34,34,s_dark?0x283b53:0xe9f3ff,12);
    s_home_icon=label(s_icon_bg,8,6,25,24,BLUE);
    s_home_status=label(s_hero,56,10,154,26,BLUE);
    s_home_title=label(s_hero,12,53,196,44,INK);
    s_home_progress=label(s_hero,12,106,196,39,MUTED);
    s_left_card=box(s_home,10,155,105,57,CARD,16);
    s_right_card=box(s_home,125,155,105,57,CARD,16);
    s_running=number(s_left_card,12,3,81,32,BLUE);s_waiting=number(s_right_card,12,3,81,32,ORANGE);
    s_running_label=label(s_left_card,12,32,90,24,MUTED);s_waiting_label=label(s_right_card,12,32,90,24,MUTED);
    s_home_age=label(s_home,12,214,216,22,MUTED);
    s_detail=box(screen,10,38,220,236,CARD,18);
    s_title=label(s_detail,12,9,196,44,INK);lv_label_set_long_mode(s_title,LV_LABEL_LONG_SCROLL_CIRCULAR);
    s_state=label(s_detail,12,57,196,25,BLUE);
    s_viewport=box(s_detail,12,85,196,127,CARD,0);
    s_body=label(s_viewport,0,0,196,LV_SIZE_CONTENT,INK);
    /* Content viewport ends above the independent page metadata. */
    s_position=label(s_detail,12,214,196,22,MUTED);
    s_setup=box(screen,0,38,240,236,BG,0);
    s_qr_title=label(s_setup,12,0,216,24,INK);s_qr_hint=label(s_setup,12,26,216,23,MUTED);
    s_qr=lv_qrcode_create(s_setup);lv_qrcode_set_size(s_qr,164);lv_obj_set_pos(s_qr,38,52);
    lv_qrcode_set_dark_color(s_qr,lv_color_hex(0x000000));lv_qrcode_set_light_color(s_qr,lv_color_hex(0xffffff));
    lv_qrcode_set_quiet_zone(s_qr,true);
    s_qr_caption=label(s_setup,12,219,216,22,INK);
    s_qr_note=label(screen,12,277,216,21,MUTED);
    s_settings_screen=box(screen,10,38,220,236,BG,0);
    s_settings_focus=box(s_settings_screen,0,0,220,27,s_dark?0x30435a:0xdceaff,8);
    s_settings_text=label(s_settings_screen,6,4,208,226,INK);
    lv_obj_set_style_text_line_space(s_settings_text,8,0);
    visible(s_home,false);visible(s_detail,false);visible(s_setup,false);visible(s_qr_note,false);
    visible(s_settings_screen,false);
}
void monitor_ui_set_theme(bool dark)
{
    if(s_dark==dark)return;
    s_dark=dark;
    if(!s_header)return;
    lv_obj_t *screen=lv_screen_active();
    lv_obj_set_style_bg_color(screen,lv_color_hex(BG),0);
    lv_obj_set_style_bg_color(s_home,lv_color_hex(BG),0);
    lv_obj_set_style_bg_color(s_setup,lv_color_hex(BG),0);
    lv_obj_set_style_bg_color(s_settings_screen,lv_color_hex(BG),0);
    lv_obj_set_style_bg_color(s_hero,lv_color_hex(CARD),0);
    lv_obj_set_style_bg_color(s_icon_bg,lv_color_hex(s_dark?0x283b53:0xe9f3ff),0);
    lv_obj_set_style_bg_color(s_left_card,lv_color_hex(CARD),0);
    lv_obj_set_style_bg_color(s_right_card,lv_color_hex(CARD),0);
    lv_obj_set_style_bg_color(s_detail,lv_color_hex(CARD),0);
    lv_obj_set_style_bg_color(s_viewport,lv_color_hex(CARD),0);
    lv_obj_set_style_text_color(s_header,lv_color_hex(INK),0);
    lv_obj_set_style_text_color(s_battery,lv_color_hex(MUTED),0);
    lv_obj_set_style_text_color(s_footer,lv_color_hex(MUTED),0);
    lv_obj_set_style_text_color(s_dots,lv_color_hex(MUTED),0);
    lv_obj_set_style_text_color(s_home_title,lv_color_hex(INK),0);
    lv_obj_set_style_text_color(s_home_progress,lv_color_hex(MUTED),0);
    lv_obj_set_style_text_color(s_running_label,lv_color_hex(MUTED),0);
    lv_obj_set_style_text_color(s_waiting_label,lv_color_hex(MUTED),0);
    lv_obj_set_style_text_color(s_home_age,lv_color_hex(MUTED),0);
    lv_obj_set_style_text_color(s_title,lv_color_hex(INK),0);
    lv_obj_set_style_text_color(s_body,lv_color_hex(INK),0);
    lv_obj_set_style_text_color(s_position,lv_color_hex(MUTED),0);
    lv_obj_set_style_text_color(s_settings_text,lv_color_hex(INK),0);
    lv_obj_set_style_text_color(s_qr_title,lv_color_hex(INK),0);
    lv_obj_set_style_text_color(s_qr_hint,lv_color_hex(MUTED),0);
    lv_obj_set_style_text_color(s_qr_caption,lv_color_hex(INK),0);
    lv_obj_set_style_text_color(s_qr_note,lv_color_hex(MUTED),0);
}
void monitor_ui_set_awake(bool awake)
{
    if(!s_title)return;
    if(awake)lv_label_set_long_mode(s_title,LV_LABEL_LONG_SCROLL_CIRCULAR);
    else {
        lv_label_set_long_mode(s_title,LV_LABEL_LONG_WRAP);
        lv_anim_delete(s_title,NULL);lv_anim_delete(s_body,NULL);
    }
}
static void append(char *buf,size_t capacity,const char *format,...)
{
    size_t n=strlen(buf);if(n>=capacity)return;
    va_list ap;va_start(ap,format);vsnprintf(buf+n,capacity-n,format,ap);va_end(ap);
}
static const char *state(const char *s)
{
    if(!strcmp(s,"RUNNING"))return "正在进行";
    if(!strcmp(s,"WAITING"))return "需要你处理";
    if(!strcmp(s,"COMPLETED"))return "任务已完成";
    if(!strcmp(s,"FAILED"))return "任务失败";
    if(!strcmp(s,"INTERRUPTED"))return "任务已中断";
    if(!strcmp(s,"IDLE"))return "当前空闲";
    return "状态不确定";
}
static uint32_t state_color(const char *s)
{
    if(!strcmp(s,"FAILED"))return RED;
    if(!strcmp(s,"WAITING")||!strcmp(s,"UNKNOWN")||!strcmp(s,"INTERRUPTED"))return ORANGE;
    return !strcmp(s,"COMPLETED")?GREEN:BLUE;
}
static const char *state_icon(const char *s)
{
    if(!strcmp(s,"COMPLETED"))return LV_SYMBOL_OK;
    if(!strcmp(s,"RUNNING"))return LV_SYMBOL_REFRESH;
    if(!strcmp(s,"IDLE"))return LV_SYMBOL_PAUSE;
    return LV_SYMBOL_WARNING;
}
static void metric(char *buf,size_t cap,const char *name,double value)
{
    if(value<0)append(buf,cap,"%s  --\n",name);else append(buf,cap,"%s  %.0f\n",name,value);
}
static unsigned text_page(char *out,size_t cap,const char *in,unsigned page)
{
    const char *p=in;
    for(unsigned current=0;;++current) {
        const char *end=p;size_t accepted=0;
        while(*end) {
            ++end;while(((unsigned char)*end&0xc0)==0x80)++end;
            size_t n=(size_t)(end-p);if(n>=cap)break;
            memcpy(out,p,n);out[n]=0;lv_point_t size;
            lv_text_get_size(&size,out,&s_font,0,3,196,LV_TEXT_FLAG_NONE);
            if(size.y>127)break;
            accepted=n;
        }
        memcpy(out,p,accepted);out[accepted]=0;
        if(current==page||!p[accepted]||!accepted)return current+1;
        p+=accepted;
    }
}
unsigned monitor_ui_progress_pages(const char *text) {return text_page(s_clean,sizeof(s_clean),text,1000);}
static void short_line(char *out,size_t cap,const char *text,unsigned limit)
{
    const char *end=text;unsigned count=0;
    while(*end&&count<limit) {++end;while(((unsigned char)*end&0xc0)==0x80)++end;++count;}
    size_t n=(size_t)(end-text);if(n>cap-4)n=cap-4;
    memcpy(out,text,n);out[n]=0;if(*end)strcat(out,"...");
}
static bool render_qr(const monitor_view_t *v)
{
    static char payload[240],caption[128],hint[128];
    bool success=v->wifi&&v->setup_step==2;
    if(v->setup_step==0) {
        if(!monitor_wifi_qr(payload,sizeof(payload),v->ap_name,v->ap_password))payload[0]=0;
        label_text(s_qr_title,"1. 扫码连接卡片热点");label_text(s_qr_hint,"相机扫码后确认加入 Wi-Fi");
        snprintf(caption,sizeof(caption),"%s",v->ap_name);
        snprintf(hint,sizeof(hint),"密码 %s",v->ap_password);
    } else {
        snprintf(payload,sizeof(payload),"http://%s/",success?v->ip:"192.168.4.1");
        label_text(s_qr_title,success?"已联网 · 扫码打开状态":"2. 扫码打开配网页面");
        label_text(s_qr_hint,success?"手机先切回同一个 Wi-Fi":"手机保持连接卡片热点");
        lan_copy(caption,sizeof(caption),payload);
        snprintf(hint,sizeof(hint),success?"热点还可用 %u 秒":"没有互联网时选择保持连接",v->setup_seconds);
    }
    if(strcmp(payload,s_last_qr)) {
        if(lv_qrcode_update(s_qr,payload,(uint32_t)strlen(payload))!=LV_RESULT_OK) {
            s_last_qr[0]=0;label_text(s_qr_hint,"二维码生成失败，请手动连接");return false;
        }
        lan_copy(s_last_qr,sizeof(s_last_qr),payload);
    }
    label_text(s_qr_caption,caption);label_text(s_qr_note,v->message[0]&&!success?v->message:hint);
    label_text(s_footer,success?"确认完成   上/下查看二维码":"上/下切换二维码   长按设置");
    return true;
}
void monitor_ui_render(const lan_core_t *c,const monitor_view_t *v,uint64_t now)
{
    /* Serialized by bsp_lvgl_lock; keep rendering scratch off task stacks. */
    static char header[100],battery[20],title[500],status[160],body[1300],pos[160],foot[100],small[128];
    title[0]=status[0]=body[0]=pos[0]=0;strcpy(foot,v->page==MONITOR_HOME?"上/下选任务   确认下一页":"确认切页 · 双击回主页");
    snprintf(header,sizeof(header),"%s  %s",v->wifi?LV_SYMBOL_WIFI:LV_SYMBOL_WARNING,v->page==MONITOR_HOME?"CODEX":s_pages[v->page%MONITOR_PAGE_COUNT]);
    if(v->battery<0)strcpy(battery,"--%");else snprintf(battery,sizeof(battery),"%d%%",v->battery);
    label_text(s_header,header);label_text(s_battery,battery);
    bool fresh=v->wifi&&lan_fresh(&c->snapshot,now);
    const lan_task_t *t=c->snapshot.count?&c->snapshot.tasks[c->snapshot.selected]:NULL;
    bool pairing=c->pending.state==LAN_PAIR_PENDING,menu=v->menu&&!pairing&&!v->confirm_forget;
    bool overlay=pairing||menu||v->confirm_forget;
    bool qr=v->setup&&!overlay,home=v->page==MONITOR_HOME&&!overlay&&!qr;
    visible(s_home,home);visible(s_detail,!home&&!qr&&!menu);visible(s_setup,qr);
    visible(s_settings_screen,menu);
    visible(s_qr_note,qr);visible(s_dots,!qr);
    lv_obj_set_style_text_line_space(s_body,v->page==MONITOR_TASKS&&!overlay?10:3,0);
    if(menu) {
        static const char *names[]={"声音提示","提示音量","界面外观","熄屏时间","屏幕亮度","连接 Wi-Fi","管理电脑","解除配对"};
        static char values[8][96];
        static const char *timeouts[]={"30 秒","1 分钟","2 分钟","5 分钟"};
        static const char *brightness[]={"30%","60%","90%"};
        body[0]=0;
        for(unsigned i=0;i<8;++i) {
            switch(i) {
            case 0:snprintf(values[i],sizeof(values[i]),"%s",v->settings.sound_enabled?"开启":"关闭");break;
            case 1:snprintf(values[i],sizeof(values[i]),"%s%u%%",v->settings.sound_enabled?"":"静音 ",v->settings.volume);break;
            case 2:snprintf(values[i],sizeof(values[i]),"%s",v->settings.dark_theme?"深色":"浅色");break;
            case 3:lan_copy(values[i],sizeof(values[i]),timeouts[v->settings.screen_timeout_index<4?v->settings.screen_timeout_index:1]);break;
            case 4:lan_copy(values[i],sizeof(values[i]),brightness[v->settings.brightness_index<3?v->settings.brightness_index:1]);break;
            case 5:snprintf(values[i],sizeof(values[i]),"%s",v->setup?"关闭热点":"扫码");break;
            case 6:short_line(values[i],sizeof(values[i]),c->peers[v->peer_selection].pc_id[0]?c->peers[v->peer_selection].name:"未配对",5);break;
            case 7:lan_copy(values[i],sizeof(values[i]),c->peers[v->peer_selection].pc_id[0]?"确认":"--");break;
            }
            append(body,sizeof(body),"%s%s  %s%s",i==v->menu_selection?"> ":"  ",names[i],values[i],i<7?"\n":"");
        }
        label_text(s_settings_text,body);
        lv_obj_set_y(s_settings_focus,(int)v->menu_selection*28);
        lv_obj_set_style_bg_color(s_settings_focus,lv_color_hex(s_dark?0x30435a:0xdceaff),0);
        label_text(s_header,"设置");label_text(s_battery,v->battery<0?"--%":(snprintf(small,sizeof(small),"%d%%",v->battery),small));
        label_text(s_dots,v->menu_selection==1?(v->volume_edit?"上/下调音量 · 确认完成":"确认进入音量调节"):"设置  ·  确认切换");
        label_text(s_footer,v->menu_selection==1&&v->volume_edit?"确认试听并完成 · 长按返回":"上/下选择   长按确认返回");
        if(v->message[0])label_text(s_dots,v->message);
        return;
    }
    if(qr) {label_text(s_header,"扫码配网");render_qr(v);return;}
    if(home) {
        const char *effective=t&&fresh?t->status:"UNKNOWN";
        if(t&&t->stale&&(!strcmp(t->status,"RUNNING")||!strcmp(t->status,"WAITING")))effective="UNKNOWN";
        const char *headline=t?fresh?state(effective):"数据已过期":c->snapshot.received?c->snapshot.missing?"关注会话未找到":"暂无任务":v->wifi?"等待电脑配对":"等待 Wi-Fi";
        uint32_t color=t&&fresh?state_color(effective):MUTED;
        label_text(s_home_status,headline);label_text(s_home_icon,t&&fresh?state_icon(effective):LV_SYMBOL_WIFI);
        lv_obj_set_style_text_color(s_home_status,lv_color_hex(color),0);lv_obj_set_style_text_color(s_home_icon,lv_color_hex(color),0);
        label_text(s_home_title,t?t->title:v->wifi?"在电脑端扫描并发起配对":"长按确认键开始配网");
        if(t)short_line(body,sizeof(body),t->progress[0]?t->progress:c->snapshot.include_text?"暂无可见进展":"文字同步已关闭",23);
        else lan_copy(body,sizeof(body),c->snapshot.received?"快照内没有可显示的任务":"电脑发起后，在卡片确认");
        label_text(s_home_progress,body);
        if(fresh) {snprintf(small,sizeof(small),"%u",c->snapshot.running);label_text(s_running,small);snprintf(small,sizeof(small),"%u",c->snapshot.waiting);label_text(s_waiting,small);}
        else {label_text(s_running,"--");label_text(s_waiting,"--");}
        label_text(s_running_label,"运行中");label_text(s_waiting_label,"待处理");
        if(v->wifi&&c->compatibility!=LAN_COMPAT_OK)snprintf(small,sizeof(small),"%s  同步不兼容 · 查看同步详情",LV_SYMBOL_WARNING);
        else if(fresh)snprintf(small,sizeof(small),"%s  同步 %llu 秒前",LV_SYMBOL_OK,(unsigned long long)((now-c->snapshot.received_ms)/1000));
        else snprintf(small,sizeof(small),"%s  %s",LV_SYMBOL_WARNING,v->wifi?"电脑未同步 / 已过期":"Wi-Fi 未连接");
        label_text(s_home_age,small);snprintf(pos,sizeof(pos),"任务 %u/%u  ·  1/8",t?c->snapshot.selected+1:0,c->snapshot.count);
    } else if(pairing) {
        label_text(s_header,"连接授权");lan_copy(title,sizeof(title),c->pending.peer.name);
        snprintf(status,sizeof(status),"确认码  %s",c->pending.code);
        snprintf(body,sizeof(body),"核对电脑上的六位码\n仅同意你信任的电脑\n未确认前不接收任务\n\n剩余 %llu 秒",(unsigned long long)((c->pending.deadline-now+999)/1000));
        strcpy(foot,"下键拒绝   确认键同意");lan_copy(pos,sizeof(pos),v->message);
    } else if(v->confirm_forget) {
        strcpy(title,"解除这台电脑？");snprintf(body,sizeof(body),"%s\n解除后停止接收数据\n再次使用需要重新配对",c->peers[v->peer_selection].name);
        strcpy(status,"需要确认");strcpy(foot,"下键取消   确认键解除");
    } else if(v->page==MONITOR_NETWORK) {
        lan_copy(title,sizeof(title),v->wifi?v->ssid:"Wi-Fi 未连接");snprintf(status,sizeof(status),"%s",v->ip);
        if(v->wifi)snprintf(body,sizeof(body),"手机连接相同 Wi-Fi\n打开状态页\nhttp://%s/\n\n信号 %d dBm",v->ip,v->rssi);
        else strcpy(body,"长按确认 > 扫码连接 Wi-Fi\n连接卡片热点后打开\nhttp://192.168.4.1/");
        strcpy(pos,"192.168.4.1 仅限卡片热点");
    } else if(v->page==MONITOR_SYNC) {
        strcpy(title,"当前同步范围");strcpy(status,fresh?"已认证 · 数据新鲜":"等待同步 / 数据过期");
        if(!v->scroll)snprintf(body,sizeof(body),"文字 %s\n任务 %u / 最多 8\n数据%s精简\n完整日志、附件不发送\n未覆盖字符显示 ?",c->snapshot.include_text?"开启":"关闭",c->snapshot.count,c->snapshot.truncated?"已":"未");
        else if(v->scroll==1)snprintf(body,sizeof(body),"来源 %s\n序列 %.0f\n接收 %llu 秒前\n有效期 %u 秒",c->snapshot.pc_name,c->snapshot.sequence,(unsigned long long)(c->snapshot.received?(now-c->snapshot.received_ms)/1000:0),c->snapshot.expires_ms/1000);
        else {
            static const char *const issues[]={"正常 / 等待同步","版本不兼容","数据结构不兼容","必需功能不支持"};
            strcpy(title,"协议与能力");lan_copy(status,sizeof(status),issues[c->compatibility]);
            snprintf(body,sizeof(body),"LAN v1 · 数据 1.%u\n最多 8 任务 / 16 KiB\n新状态 %u 项显示未知\n%s",c->snapshot.schema_minor,c->snapshot.unknown_statuses,c->compatibility==LAN_COMPAT_OK?"新增普通字段自动忽略":"电脑需按设备能力回退\n保留旧数据，不延长有效期");
        }
        snprintf(pos,sizeof(pos),"同步详情 %u/3",v->scroll+1);strcpy(foot,"上/下翻详情   确认回概览");
    } else if(!t) {
        strcpy(title,c->snapshot.missing?"关注会话未找到":"等待同步任务");strcpy(status,v->wifi?"已连接 Wi-Fi":"等待 Wi-Fi");
        snprintf(body,sizeof(body),"电脑端 > 手持设备\n扫描局域网并发起配对\n在卡片上核对确认码\n\n%s",v->message);
    } else {
        lan_copy(title,sizeof(title),t->title);snprintf(status,sizeof(status),"%s%s",fresh?state(t->status):"数据已过期",t->stale?" · 历史":"");
        snprintf(pos,sizeof(pos),"任务 %u/%u · %u/8",c->snapshot.selected+1,c->snapshot.count,v->page+1);
        switch(v->page) {
        case MONITOR_DETAILS:
            monitor_duration(small,sizeof(small),t->elapsed);append(body,sizeof(body),"耗时  %s\n模型  %s\n推理  %s\n",small,t->model[0]?t->model:"--",t->effort[0]?t->effort:"--");
            monitor_amount(small,sizeof(small),t->tokens);append(body,sizeof(body),"Token  %s\n累计记录，不是费用",small);break;
        case MONITOR_TASKS: {
            strcpy(title,"同步任务");unsigned start=c->snapshot.selected>1?c->snapshot.selected-1:0;
            snprintf(status,sizeof(status),"%u 运行 · %u 待处理",c->snapshot.running,c->snapshot.waiting);
            for(unsigned i=start;i<c->snapshot.count&&i<start+4;++i) {
                const lan_task_t *item=&c->snapshot.tasks[i];
                const char *tag=!fresh||item->stale?"旧":!strcmp(item->status,"RUNNING")?"运行":!strcmp(item->status,"WAITING")?"待办":!strcmp(item->status,"COMPLETED")?"完成":!strcmp(item->status,"FAILED")?"失败":"--";
                short_line(small,sizeof(small),item->title,6);
                append(body,sizeof(body),"%s%s %s%s",i==c->snapshot.selected?">":" ",small,tag,i+1<c->snapshot.count&&i+1<start+4?"\n":"");
            }
            break;
        }
        case MONITOR_PROGRESS:
            text_page(body,sizeof(body),t->progress,v->scroll);if(!body[0])strcpy(body,c->snapshot.include_text?"暂无可见助手进展":"文字同步已关闭");
            snprintf(pos,sizeof(pos),"进展 %u/%u",v->scroll+1,monitor_ui_progress_pages(t->progress));strcpy(foot,"上/下翻文字   长按选任务");break;
        case MONITOR_TOOLS:
            if(!v->scroll) {snprintf(body,sizeof(body),"工具  %s\n状态  %s\n",t->has_tool?t->tool_name:"--",t->has_tool?t->tool_status:"--");if(t->has_exit)append(body,sizeof(body),"退出码 %d\n",t->exit_code);append(body,sizeof(body),"工具完成不代表任务完成");}
            else snprintf(body,sizeof(body),"证据 %s\n原始 %s\n轮次 %s\n源年龄 %.0f 秒",t->basis,t->raw_status,t->turn_id,t->age);
            strcpy(foot,"上/下翻详情   确认下一页");break;
        case MONITOR_USAGE:
            if(!v->scroll) {metric(body,sizeof(body),"记录总量",t->tokens);metric(body,sizeof(body),"输入",t->input);metric(body,sizeof(body),"缓存输入",t->cached);metric(body,sizeof(body),"输出",t->output);}
            else {metric(body,sizeof(body),"缓存写入",t->cache_write);metric(body,sizeof(body),"推理输出",t->reasoning);metric(body,sizeof(body),"用量合计",t->total);append(body,sizeof(body),"累计记录，不是费用");}
            strcpy(foot,"上/下翻用量   确认下一页");break;
        default:break;
        }
    }
    if(!home) {label_text(s_title,title);label_text(s_state,status);label_text(s_body,body);label_text(s_position,pos);lv_obj_set_style_text_color(s_state,lv_color_hex(pairing?BLUE:fresh?BLUE:MUTED),0);}
    label_text(s_dots,home?pos:overlay?"长按确认返回":s_pages[v->page%MONITOR_PAGE_COUNT]);label_text(s_footer,foot);
}
