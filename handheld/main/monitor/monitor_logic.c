#include "monitor_logic.h"
#include <stdio.h>
#include <string.h>
#include <math.h>
bool monitor_ap_destination(const uint8_t *address,size_t length,const uint8_t ap_ipv4[4])
{
    if(!address||!ap_ipv4)return false;
    if(length==16) {
        static const uint8_t mapped[12]={0,0,0,0,0,0,0,0,0,0,0xff,0xff};
        if(memcmp(address,mapped,sizeof(mapped)))return false;
        address+=12;
    } else if(length!=4)return false;
    return !memcmp(address,ap_ipv4,4);
}
static bool add(char *out,size_t cap,size_t *used,const char *text,bool escape)
{
    for(;*text;++text) {
        bool special=escape&&strchr("\\;,:\"",*text);
        if(*used+1+(special?1:0)>=cap)return false;
        if(special)out[(*used)++]='\\';
        out[(*used)++]=*text;
    }
    out[*used]=0;return true;
}
bool monitor_wifi_qr(char *out,size_t cap,const char *ssid,const char *password)
{
    if(!out||!cap||!ssid||!ssid[0]||!password)return false;
    size_t used=0;out[0]=0;
    bool ok=add(out,cap,&used,password[0]?"WIFI:T:WPA;S:":"WIFI:T:nopass;S:",false)&&
        add(out,cap,&used,ssid,true)&&add(out,cap,&used,";P:",false)&&
        add(out,cap,&used,password,true)&&add(out,cap,&used,";;",false);
    if(!ok)out[0]=0;
    return ok;
}
void monitor_duration(char *out,size_t cap,double seconds)
{
    if(!isfinite(seconds)||seconds<0)snprintf(out,cap,"--");
    else if(seconds>=3600)snprintf(out,cap,"%.0fh %02um",floor(seconds/3600),(unsigned)(fmod(seconds,3600)/60));
    else snprintf(out,cap,"%02u:%02u",(unsigned)(seconds/60),(unsigned)fmod(seconds,60));
}
void monitor_amount(char *out,size_t cap,double value)
{
    if(!isfinite(value)||value<0)snprintf(out,cap,"--");
    else if(value>=1000000)snprintf(out,cap,"%.1fM",value/1000000);
    else if(value>=10000)snprintf(out,cap,"%.1fk",value/1000);
    else snprintf(out,cap,"%.0f",value);
}
uint64_t monitor_setup_deadline(uint64_t current,uint64_t now,bool connected)
{
    if(connected && current>now+MONITOR_SETUP_GRACE_MS)return now+MONITOR_SETUP_GRACE_MS;
    return current;
}
