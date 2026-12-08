#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <stdint.h>
#include "lvgl.h"
#include "monitor_ui.h"
LV_FONT_DECLARE(monitor_font_16);
static uint16_t frame[240*320], draw[240*20];
static lan_core_t c;
static lv_obj_t *visible_text(lv_obj_t *obj,const char *text)
{
    if(lv_obj_has_flag(obj,LV_OBJ_FLAG_HIDDEN))return NULL;
    if(lv_obj_check_type(obj,&lv_label_class)&&strstr(lv_label_get_text(obj),text))return obj;
    for(uint32_t i=0;i<lv_obj_get_child_count(obj);++i) {
        lv_obj_t *found=visible_text(lv_obj_get_child(obj,i),text);if(found)return found;
    }
    return NULL;
}
static void flush(lv_display_t *d,const lv_area_t *a,uint8_t *pixels)
{
    uint16_t *p=(uint16_t *)pixels;
    for(int y=a->y1;y<=a->y2;++y)for(int x=a->x1;x<=a->x2;++x)frame[y*240+x]=*p++;
    lv_display_flush_ready(d);
}
static void write_frame(const char *dir,const char *name)
{
    char path[600];snprintf(path,sizeof(path),"%s/%s.ppm",dir,name);FILE *f=fopen(path,"wb");assert(f);fprintf(f,"P6\n240 320\n255\n");
    for(int i=0;i<240*320;++i){uint16_t p=frame[i];unsigned char rgb[3]={(unsigned char)(((p>>11)&31)*255/31),(unsigned char)(((p>>5)&63)*255/63),(unsigned char)((p&31)*255/31)};fwrite(rgb,1,3,f);}fclose(f);
}
int main(int argc,char **argv)
{
    assert(argc==2);lv_init();lv_display_t *d=lv_display_create(240,320);assert(d);lv_display_set_color_format(d,LV_COLOR_FORMAT_RGB565);lv_display_set_buffers(d,draw,NULL,sizeof(draw),LV_DISPLAY_RENDER_MODE_PARTIAL);lv_display_set_flush_cb(d,flush);
    for(uint32_t cp=0x4e00;cp<=0x9fff;++cp){lv_font_glyph_dsc_t glyph={0};assert(lv_font_get_glyph_dsc(&monitor_font_16,&glyph,cp,0)&&!glyph.is_placeholder);}
    puts("initializing UI");fflush(stdout);monitor_ui_init();puts("UI initialized");fflush(stdout);monitor_view_t v={.battery=86,.brightness=60,.wifi=true,.rssi=-48};monitor_settings_defaults(&v.settings);strcpy(v.ssid,"工作室 Wi-Fi");strcpy(v.ip,"192.168.5.26");
    strcpy(c.device_id,"passport_aabbccddeeff");c.snapshot.received=true;c.snapshot.received_ms=1000;c.snapshot.expires_ms=15000;c.snapshot.include_text=true;c.snapshot.count=2;c.snapshot.total=122;c.snapshot.running=1;strcpy(c.snapshot.pc_name,"WORK-PC");
    lan_task_t *t=&c.snapshot.tasks[0];strcpy(t->title,"开发手持设备配对功能");strcpy(t->status,"RUNNING");strcpy(t->raw_status,"RUNNING");strcpy(t->model,"gpt-6.1-sol");strcpy(t->effort,"high");strcpy(t->progress,"已完成局域网发现和配对逻辑，正在验证断线恢复。接下来检查中文长标题、数据过期和按键操作，确认设备运行稳定。");t->tokens=123456;t->elapsed=36;t->age=1;strcpy(t->tool_name,"command.completed");strcpy(t->tool_status,"COMPLETED");strcpy(t->tool_type,"command");strcpy(t->basis,"turn.started");t->has_tool=true;t->has_exit=true;t->input=100000;t->cached=80000;t->output=23456;t->total=123456;t->reasoning=3000;t->cache_write=0;
    c.snapshot.tasks[1]=*t;strcpy(c.snapshot.tasks[1].title,"检查同步数据与显示");strcpy(c.snapshot.tasks[1].status,"COMPLETED");
    assert(monitor_ui_progress_pages("短文本")==1);
    char long_text[2001]="";for(int i=0;i<500;++i)strcat(long_text,"中");
    assert(monitor_ui_progress_pages(long_text)>1);
    for(int i=0;i<MONITOR_PAGE_COUNT;++i){v.page=i;monitor_ui_render(&c,&v,2000);lv_obj_invalidate(lv_screen_active());lv_refr_now(d);char name[32];snprintf(name,sizeof(name),"page-%d",i);write_frame(argv[1],name);}
    c.pending.state=LAN_PAIR_PENDING;c.pending.deadline=121000;strcpy(c.pending.peer.name,"WORK-PC");strcpy(c.pending.code,"382641");monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"pairing");
    c.pending.state=LAN_PAIR_NONE;v.menu=true;monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"settings");v.menu=false;v.setup=true;strcpy(v.ap_name,"Passport-ddeeff");strcpy(v.ap_password,"a1b2c3d4e5");monitor_ui_render(&c,&v,2000);lv_refr_now(d);v.wifi=false;v.setup_seconds=600;v.setup_step=0;monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"wifi-setup");
    v.setup_step=1;monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"wifi-page");
    v.wifi=true;v.setup_step=2;v.setup_seconds=300;monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"wifi-success");
    v.setup=false;v.page=0;monitor_ui_render(&c,&v,18000);lv_refr_now(d);write_frame(argv[1],"stale");
    c.snapshot.count=0;c.snapshot.missing=true;monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"empty");
    c.snapshot.count=2;strcpy(c.snapshot.tasks[0].status,"WAITING");c.snapshot.waiting=1;
    monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"waiting");
    strcpy(c.snapshot.tasks[0].status,"FAILED");monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"failed");
    strcpy(c.snapshot.tasks[0].status,"COMPLETED");monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"completed");
    v.menu=true;v.menu_selection=7;strcpy(c.peers[0].pc_id,"paired-pc");strcpy(c.peers[0].name,"工作室电脑 Windows workstation with long name");
    monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"settings-last");
    lv_obj_t *list=visible_text(lv_screen_active(),"解除配对");assert(list);
    lv_point_t measured;lv_text_get_size(&measured,lv_label_get_text(list),lv_obj_get_style_text_font(list,0),0,8,208,LV_TEXT_FLAG_NONE);
    assert(measured.y<=lv_obj_get_height(list));
    v.confirm_forget=true;monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"forget-confirm");
    assert(visible_text(lv_screen_active(),"解除这台电脑"));assert(!visible_text(lv_screen_active(),"声音提示"));
    c.pending.state=LAN_PAIR_PENDING;monitor_ui_render(&c,&v,2000);lv_refr_now(d);assert(visible_text(lv_screen_active(),"确认码"));
    c.pending.state=LAN_PAIR_NONE;v.confirm_forget=false;
    v.settings.dark_theme=false;monitor_ui_set_theme(false);monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"settings-light");
    assert(visible_text(lv_screen_active(),"浅色"));
    v.menu=false;v.page=MONITOR_HOME;monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"home-light");
    v.settings.dark_theme=true;monitor_ui_set_theme(true);v.page=MONITOR_TASKS;c.snapshot.count=8;c.snapshot.selected=6;
    for(unsigned i=2;i<8;++i)c.snapshot.tasks[i]=c.snapshot.tasks[i%2];
    strcpy(c.snapshot.tasks[6].status,"RUNNING");strcpy(c.snapshot.tasks[7].status,"WAITING");
    monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"tasks-many");
    monitor_ui_set_awake(false);lv_tick_inc(60000);monitor_ui_set_awake(true);
    monitor_ui_render(&c,&v,2000);lv_refr_now(d);
    c.compatibility=LAN_COMPAT_FEATURE;c.snapshot.schema_minor=12;c.snapshot.unknown_statuses=1;
    v.page=MONITOR_SYNC;v.scroll=2;monitor_ui_render(&c,&v,2000);lv_refr_now(d);write_frame(argv[1],"compatibility");
    assert(visible_text(lv_screen_active(),"必需功能不支持"));
    v.page=MONITOR_HOME;monitor_ui_render(&c,&v,2000);lv_refr_now(d);assert(visible_text(lv_screen_active(),"同步不兼容"));
    lv_mem_monitor_t memory;lv_mem_monitor(&memory);printf("LVGL pool free: %zu / %zu; max used: %u%%\n",memory.free_size,memory.total_size,(unsigned)(memory.max_used*100/memory.total_size));
    puts("PASS: 20992 CJK glyphs; text pagination; twelve rendered LVGL states at 240x320 using a 32KiB pool");return 0;
}
