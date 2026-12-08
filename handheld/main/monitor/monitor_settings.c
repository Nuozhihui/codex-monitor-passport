#include "monitor_settings.h"
#include <string.h>
static const uint16_t s_timeouts[]={30,60,120,300};
static const uint8_t s_brightness[]={30,60,90};
void monitor_settings_defaults(monitor_settings_t *s)
{
    memset(s,0,sizeof(*s));s->magic=MONITOR_SETTINGS_MAGIC;s->version=MONITOR_SETTINGS_VERSION;
    s->sound_enabled=0;s->volume=35;s->dark_theme=1;s->screen_timeout_index=1;s->brightness_index=1;
}
bool monitor_settings_valid(const monitor_settings_t *s)
{
    return s&&s->magic==MONITOR_SETTINGS_MAGIC&&s->version==MONITOR_SETTINGS_VERSION&&
        s->sound_enabled<=1&&s->volume<=100&&s->dark_theme<=1&&
        s->screen_timeout_index<4&&s->brightness_index<3;
}
unsigned monitor_timeout_seconds(unsigned i){return s_timeouts[i<4?i:1];}
unsigned monitor_brightness_percent(unsigned i){return s_brightness[i<3?i:1];}
bool monitor_audio_should_play(bool enabled,unsigned volume,const char *old_status,const char *next)
{
    if(!enabled||!volume||!next||!old_status||!*old_status||!strcmp(old_status,next))return false;
    return !strcmp(next,"WAITING")||!strcmp(next,"COMPLETED")||!strcmp(next,"FAILED");
}
bool monitor_screen_should_sleep(uint64_t idle,unsigned timeout,bool menu,bool setup,bool pairing)
{
    if(menu||setup||pairing||timeout==0)return false;
    return idle>=(uint64_t)timeout*1000U;
}
