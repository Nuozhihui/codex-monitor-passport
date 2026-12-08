#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "lan_core.h"
#include "monitor_logic.h"
#include "monitor_settings.h"
#define PC "cdca8c30-00e1-43c5-9182-d75976edbc29"
#define PAIR "6f28a221-bb44-41a8-814c-5d9105cbbe21"
#define PACKET "0cb863d5-1a20-4908-975c-648477f44021"
#define DEVICE "passport_aabbccddeeff"
#define KEY "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
static lan_core_t c, restored;
static lan_peer_t disk[LAN_PEERS];
static bool disk_fail;
static unsigned random_calls;
static bool save(void *u,const lan_peer_t peers[LAN_PEERS]) { (void)u;if(disk_fail)return false;memcpy(disk,peers,sizeof(disk));return true; }
static void random_bytes(void *u,uint8_t *p,size_t n) { (void)u;for(size_t i=0;i<n;++i)p[i]=(uint8_t)(i+random_calls);++random_calls; }
static void reset(void) { lan_init(&c,DEVICE,save,random_bytes,NULL);disk_fail=false;random_calls=0;memset(disk,0,sizeof(disk)); }
static lan_reply_t call(const char *method,const char *path,const char *body,uint64_t now,const char *secret)
{
    lan_reply_t r;char signature[65]="",input[500];
    if(secret) {
        if(body) assert(lan_hmac(secret,body,strlen(body),signature));
        else {snprintf(input,sizeof(input),"%s\n%s",method,path);assert(lan_hmac(secret,input,strlen(input),signature));}
    }
    lan_handle(&c,method,path,body,body?strlen(body):0,signature,now,&r);
    if(r.signature[0])assert(lan_verify(secret?secret:KEY,r.body,strlen(r.body),r.signature));
    return r;
}
static const char *pair_body="{\"protocol\":\"folotoy-codex-lan\",\"version\":1,\"type\":\"pair.request\",\"requestId\":\"" PAIR "\",\"pcId\":\"" PC "\",\"pcName\":\"中文电脑\",\"deviceId\":\"" DEVICE "\",\"code\":\"382641\",\"secret\":\"" KEY "\",\"expiresIn\":120}";
static void pair(void) {lan_reply_t r=call("POST","/folo/v1/pairings",pair_body,1000,KEY);assert(r.status==202);assert(strstr(r.body,"pending"));}
static void approve(void) {pair();assert(lan_decide(&c,true,1100));assert(c.pending.state==LAN_PAIR_APPROVED);}
static char nonce[65];
static void challenge(uint64_t now)
{
    lan_reply_t r=call("GET","/folo/v1/challenge?pairingId=" PAIR "&pcId=" PC "&requestNonce=00112233445566778899aabbccddeeff",NULL,now,KEY);
    assert(r.status==200);cJSON *j=cJSON_Parse(r.body);strcpy(nonce,cJSON_GetObjectItem(j,"nonce")->valuestring);assert(strlen(nonce)==64);cJSON_Delete(j);
}
static const char *snapshot="{\"generatedAt\":1000000,\"sourceSequence\":12,\"counts\":{\"total\":2,\"running\":1,\"waiting\":0},\"selectionMissing\":false,\"privacy\":{\"includeText\":true},\"tasks\":[{\"id\":\"one\",\"title\":\"中文任务😀\",\"status\":\"RUNNING\",\"rawStatus\":\"RUNNING\",\"progress\":\"正在开发\",\"model\":null,\"tokens\":0,\"elapsedSeconds\":null,\"usage\":{\"input\":100,\"cached\":80,\"output\":20,\"total\":120},\"tool\":{\"name\":\"command\",\"exitCode\":0}},{\"id\":\"two\",\"title\":\"任务二\",\"status\":\"COMPLETED\",\"stale\":true}]}";
static char body[LAN_BODY_MAX+1];
static void make_sync(const char *snap)
{
    snprintf(body,sizeof(body),"{\"protocol\":\"folotoy-codex-lan\",\"version\":1,\"type\":\"sync.snapshot\",\"pcId\":\"" PC "\",\"pairingId\":\"" PAIR "\",\"deviceId\":\"" DEVICE "\",\"packetId\":\"" PACKET "\",\"nonce\":\"%s\",\"sentAt\":1000000,\"expiresInMs\":15000,\"snapshot\":%s}",nonce,snap);
}
static void vectors(const char *path)
{
    FILE *f=fopen(path,"rb");assert(f);fseek(f,0,SEEK_END);long n=ftell(f);rewind(f);char *raw=calloc((size_t)n+1,1);assert(raw);assert(fread(raw,1,(size_t)n,f)==(size_t)n);fclose(f);
    cJSON *j=cJSON_Parse(raw);assert(j);cJSON *a=cJSON_GetObjectItem(j,"vectors");assert(cJSON_GetArraySize(a)==3);
    for(int i=0;i<3;++i){cJSON *v=cJSON_GetArrayItem(a,i);const char *input=cJSON_GetObjectItem(v,"raw")->valuestring,*sig=cJSON_GetObjectItem(v,"signature")->valuestring;assert(lan_verify(KEY,input,strlen(input),sig));assert(!lan_verify(KEY,input,strlen(input)-1,sig));}
    cJSON_Delete(j);free(raw);
}
static void tests(void)
{
    puts("discovery");fflush(stdout);reset(); char out[1024];
    const char *discovery="{\"protocol\":\"folotoy-codex-lan\",\"version\":1,\"type\":\"discovery.request\",\"pcId\":\"" PC "\",\"nonce\":\"00112233445566778899aabbccddeeff\"}";
    assert(lan_discovery(&c,discovery,strlen(discovery),out,sizeof(out)));assert(strstr(out,DEVICE));assert(!lan_discovery(&c,"{}",2,out,sizeof(out)));
    lan_reply_t r=call("POST","/folo/v1/pairings",pair_body,1000,NULL);assert(r.status==401);assert(c.pending.state==LAN_PAIR_NONE);
    puts("pair");fflush(stdout);pair();assert(!disk[0].pc_id[0]);assert(!lan_fresh(&c.snapshot,1000));
    disk_fail=true;assert(!lan_decide(&c,true,1100));assert(c.pending.state==LAN_PAIR_PENDING);assert(!c.peers[0].pc_id[0]);disk_fail=false;
    assert(lan_decide(&c,false,1200));assert(!disk[0].pc_id[0]);
    r=call("GET","/folo/v1/pairings/" PAIR "?pcId=" PC,NULL,1300,KEY);assert(r.status==200&&strstr(r.body,"rejected"));
    reset();pair();r=call("DELETE","/folo/v1/pairings/" PAIR "?pcId=" PC,NULL,1200,KEY);assert(r.status==200&&strstr(r.body,"expired"));assert(!c.pending.peer.secret[0]);
    reset();pair();lan_tick(&c,121000);assert(c.pending.state==LAN_PAIR_EXPIRED&&!c.pending.peer.secret[0]);assert(!lan_decide(&c,true,121000));
    reset();approve();assert(!strcmp(disk[0].pc_id,PC));assert(!lan_decide(&c,true,1200));
    r=call("POST","/folo/v1/pairings",pair_body,1200,KEY);assert(r.status==202&&strstr(r.body,"pending"));assert(c.pending.state==LAN_PAIR_APPROVED);
    r=call("GET","/folo/v1/pairings/" PAIR "?pcId=" PC,NULL,1300,KEY);assert(r.status==200&&strstr(r.body,"approved"));
    puts("sync");fflush(stdout);challenge(2000);make_sync(snapshot);
    r=call("POST","/folo/v1/sync",body,2100,NULL);assert(r.status==401&&c.nonces[0][0]);assert(!c.snapshot.received);
    r=call("POST","/folo/v1/sync",body,2200,KEY);assert(r.status==200&&strstr(r.body,"sync.ack"));assert(c.snapshot.count==2);assert(!strcmp(c.snapshot.tasks[0].title,"中文任务😀"));assert(c.snapshot.tasks[0].tokens==0&&c.snapshot.tasks[0].elapsed==-1);assert(c.snapshot.tasks[0].has_exit&&c.snapshot.tasks[0].exit_code==0);
    assert(lan_fresh(&c.snapshot,17199));assert(!lan_fresh(&c.snapshot,17200));
    r=call("POST","/folo/v1/sync",body,2300,KEY);assert(r.status==409);lan_select(&c.snapshot,1);assert(c.snapshot.selected==1);
    challenge(2400);make_sync(snapshot);r=call("POST","/folo/v1/sync",body,2500,KEY);assert(r.status==200&&c.snapshot.selected==1);
    challenge(2600);make_sync(snapshot);r=call("POST","/folo/v1/sync",body,17600,KEY);assert(r.status==409);
    challenge(18000);make_sync("{\"generatedAt\":1,\"sourceSequence\":0,\"counts\":{\"total\":0,\"running\":0,\"waiting\":0},\"privacy\":{\"includeText\":false},\"selectionMissing\":true,\"tasks\":[]}");r=call("POST","/folo/v1/sync",body,18100,KEY);assert(r.status==200&&c.snapshot.count==0&&c.snapshot.selected==0&&c.snapshot.missing);
    challenge(19000);make_sync("{}");r=call("POST","/folo/v1/sync",body,19100,KEY);assert(r.status==400&&!c.nonces[0][0]);assert(c.snapshot.count==0);
    challenge(20000);make_sync(snapshot);char *status=strstr(body,"RUNNING");assert(status);memcpy(status,"QUEUED!",7);r=call("POST","/folo/v1/sync",body,20100,KEY);assert(r.status==200);assert(!strcmp(c.snapshot.tasks[0].status,"UNKNOWN"));assert(!strcmp(c.snapshot.tasks[0].raw_status,"QUEUED!"));assert(c.snapshot.unknown_statuses==1);
    char deep[100];memset(deep,'[',sizeof(deep));deep[99]=0;r=call("POST","/folo/v1/sync",deep,20150,KEY);assert(r.status==400);
    r=call("POST","/folo/v1/sync","{\"text\":\"\xc0\xaf\"}",20160,KEY);assert(r.status==400);
    const char *duplicate="{\"a\":1,\"a\":2}";r=call("POST","/folo/v1/sync",duplicate,20200,KEY);assert(r.status==400);
    r=call("POST","/folo/v1/sync","{}{}",20200,KEY);assert(r.status==400);
    lan_handle(&c,"POST","/folo/v1/sync","",LAN_BODY_MAX+1,"",20300,&r);assert(r.status==413);
    challenge(21000);make_sync(snapshot);lan_init(&restored,DEVICE,save,random_bytes,NULL);memcpy(restored.peers,disk,sizeof(disk));lan_core_t saved=c;c=restored;
    r=call("POST","/folo/v1/sync",body,21100,KEY);assert(r.status==409);c=saved;
    disk_fail=true;assert(!lan_forget(&c,0));assert(c.peers[0].pc_id[0]);disk_fail=false;assert(lan_forget(&c,0));assert(!c.snapshot.received&&!disk[0].pc_id[0]);
    r=call("GET","/folo/v1/challenge?pairingId=" PAIR "&pcId=" PC "&requestNonce=00112233445566778899aabbccddeeff",NULL,22000,KEY);assert(r.status==401);
    reset();approve();challenge(2000);snprintf(body,sizeof(body),"{\"protocol\":\"folotoy-codex-lan\",\"version\":1,\"type\":\"pair.revoke\",\"pcId\":\"" PC "\",\"pairingId\":\"" PAIR "\",\"deviceId\":\"" DEVICE "\",\"packetId\":\"" PACKET "\",\"nonce\":\"%s\"}",nonce);
    r=call("POST","/folo/v1/unpair",body,2200,KEY);assert(r.status==200&&strstr(r.body,"pair.revoked")&&!disk[0].pc_id[0]);
    char clip[5];lan_copy(clip,sizeof(clip),"中中文");assert(!strcmp(clip,"中"));lan_copy(clip,sizeof(clip),"😀x");assert(!strcmp(clip,"😀"));

    char qr[240],short_buffer[8],formatted[64];
    const uint8_t ap[4]={192,168,4,1},sta[4]={192,168,5,26};
    uint8_t mapped[16]={0,0,0,0,0,0,0,0,0,0,255,255,192,168,4,1};
    assert(monitor_ap_destination(ap,4,ap));
    assert(monitor_ap_destination(mapped,16,ap));
    assert(!monitor_ap_destination(sta,4,ap));
    mapped[14]=5;assert(!monitor_ap_destination(mapped,16,ap));
    mapped[14]=4;mapped[10]=0;assert(!monitor_ap_destination(mapped,16,ap));
    assert(!monitor_ap_destination(ap,3,ap));
    assert(!monitor_ap_destination(NULL,4,ap));
    assert(monitor_wifi_qr(qr,sizeof(qr),"Passport-demo","a1b2c3d4e5"));
    assert(!strcmp(qr,"WIFI:T:WPA;S:Passport-demo;P:a1b2c3d4e5;;"));
    assert(monitor_wifi_qr(qr,sizeof(qr),"Office;WiFi","a:b\\c\"d,e"));
    assert(!strcmp(qr,"WIFI:T:WPA;S:Office\\;WiFi;P:a\\:b\\\\c\\\"d\\,e;;"));
    assert(!monitor_wifi_qr(short_buffer,sizeof(short_buffer),"Passport-demo","12345678")&&!short_buffer[0]);
    assert(monitor_wifi_qr(qr,sizeof(qr),"中文热点","")&&strstr(qr,"T:nopass"));
    assert(monitor_setup_deadline(600000,10000,true)==310000);
    assert(monitor_setup_deadline(20000,10000,true)==20000);
    assert(monitor_setup_deadline(600000,10000,false)==600000);
    monitor_duration(formatted,sizeof(formatted),-1);assert(!strcmp(formatted,"--"));
    monitor_duration(formatted,sizeof(formatted),3661);assert(!strcmp(formatted,"1h 01m"));
    monitor_amount(formatted,sizeof(formatted),123456);assert(!strcmp(formatted,"123.5k"));
    monitor_settings_t settings;monitor_settings_defaults(&settings);
    assert(monitor_settings_valid(&settings));assert(!settings.sound_enabled&&settings.volume==35&&settings.dark_theme);
    assert(monitor_timeout_seconds(settings.screen_timeout_index)==60&&monitor_brightness_percent(settings.brightness_index)==60);
    assert(monitor_audio_should_play(false,35,"RUNNING","WAITING")==false);
    assert(monitor_audio_should_play(true,35,"RUNNING","WAITING"));
    assert(monitor_audio_should_play(true,35,"RUNNING","COMPLETED"));
    assert(!monitor_audio_should_play(true,35,"RUNNING","RUNNING"));
    assert(!monitor_audio_should_play(true,35,"","COMPLETED"));
    assert(!monitor_audio_should_play(true,0,"RUNNING","FAILED"));
    assert(!monitor_audio_should_play(true,35,"RUNNING","INTERRUPTED"));
    assert(!monitor_screen_should_sleep(59000,60,false,false,false));
    assert(monitor_screen_should_sleep(60000,60,false,false,false));
    assert(!monitor_screen_should_sleep(300000,60,true,false,false));
    assert(!monitor_screen_should_sleep(300000,60,false,true,false));
    assert(!monitor_screen_should_sleep(300000,60,false,false,true));
    settings.version++;assert(!monitor_settings_valid(&settings));
    puts("PASS: vectors; discovery; explicit approval/reject/cancel/timeout; durable storage rollback; HMAC; replay/expiry/restart; snapshot replacement/selection/empty/null; malformed/oversized; revocation; UTF-8");
}
static cJSON *packet(uint64_t now)
{
    challenge(now);make_sync(snapshot);cJSON *j=cJSON_Parse(body);assert(j);return j;
}
static lan_reply_t send_packet(cJSON *j,uint64_t now,const char *key)
{
    assert(cJSON_PrintPreallocated(j,body,sizeof(body),false));cJSON_Delete(j);
    return call("POST","/folo/v1/sync",body,now,key);
}
static void compatibility_tests(void)
{
    reset();char out[1024];
    const char *discovery="{\"protocol\":\"folotoy-codex-lan\",\"version\":2,\"type\":\"discovery.request\",\"supportedVersions\":[2,1],\"pcId\":\"" PC "\",\"nonce\":\"00112233445566778899aabbccddeeff\"}";
    assert(lan_discovery(&c,discovery,strlen(discovery),out,sizeof(out)));
    cJSON *j=cJSON_Parse(out);assert(j);assert(cJSON_GetObjectItem(j,"version")->valueint==1);assert(cJSON_GetArraySize(cJSON_GetObjectItem(j,"supportedVersions"))==1);cJSON_Delete(j);
    j=cJSON_Parse(discovery);cJSON_DeleteItemFromObject(j,"supportedVersions");assert(cJSON_PrintPreallocated(j,body,sizeof(body),false));assert(!lan_discovery(&c,body,strlen(body),out,sizeof(out)));
    cJSON_AddItemToObject(j,"supportedVersions",cJSON_CreateString("1"));assert(cJSON_PrintPreallocated(j,body,sizeof(body),false));assert(!lan_discovery(&c,body,strlen(body),out,sizeof(out)));cJSON_Delete(j);
    assert(!lan_discovery(&c,discovery,strlen(discovery),out,32));
    approve();challenge(2000);char old_nonce[65];strcpy(old_nonce,nonce);
    const char *path="/folo/v1/capabilities?pairingId=" PAIR "&pcId=" PC "&requestNonce=00112233445566778899aabbccddeeff";
    lan_reply_t r=call("GET",path,NULL,2010,NULL);assert(r.status==401&&!strcmp(c.nonces[0],old_nonce));
    r=call("GET",path,NULL,2020,KEY);assert(r.status==200&&strlen(r.body)<LAN_REPLY_MAX&&!strcmp(c.nonces[0],old_nonce));
    j=cJSON_Parse(r.body);assert(!strcmp(cJSON_GetObjectItem(j,"type")->valuestring,"device.capabilities"));assert(!strcmp(cJSON_GetObjectItem(j,"requestNonce")->valuestring,"00112233445566778899aabbccddeeff"));
    const cJSON *limits=cJSON_GetObjectItem(j,"limits");assert(cJSON_GetObjectItem(limits,"maxTasks")->valueint==LAN_TASKS);assert(cJSON_GetObjectItem(limits,"maxBodyBytes")->valueint==LAN_BODY_MAX);cJSON_Delete(j);
    make_sync(snapshot);r=call("POST","/folo/v1/sync",body,2030,KEY);assert(r.status==200);
    uint64_t received=c.snapshot.received_ms;
    // Additive fields at every level and a future minor revision stay readable.
    j=packet(2100);cJSON *schema=cJSON_AddObjectToObject(j,"schema");cJSON_AddNumberToObject(schema,"major",1);cJSON_AddNumberToObject(schema,"minor",99);
    cJSON_AddStringToObject(j,"clientBuild","future-client");cJSON *snap=cJSON_GetObjectItem(j,"snapshot");cJSON_AddObjectToObject(snap,"futureMetrics");
    cJSON *task=cJSON_GetArrayItem(cJSON_GetObjectItem(snap,"tasks"),0);cJSON_AddStringToObject(task,"futureLabel","hello");cJSON_ReplaceItemInObject(task,"status",cJSON_CreateString("QUEUED"));
    r=send_packet(j,2110,KEY);assert(r.status==200&&c.snapshot.schema_minor==99&&c.snapshot.unknown_statuses==1);assert(!strcmp(c.snapshot.tasks[0].status,"UNKNOWN")&&!strcmp(c.snapshot.tasks[0].raw_status,"QUEUED"));assert(strstr(r.body,"\"unknownStatuses\":1"));
    received=c.snapshot.received_ms;
    j=packet(2200);cJSON *required=cJSON_AddArrayToObject(j,"requiredFeatures");cJSON_AddItemToArray(required,cJSON_CreateString("delta.v2"));
    assert(cJSON_PrintPreallocated(j,body,sizeof(body),false));r=call("POST","/folo/v1/sync",body,2201,NULL);assert(r.status==401&&c.nonces[0][0]&&c.compatibility==LAN_COMPAT_OK);
    r=send_packet(j,2210,KEY);assert(r.status==409&&strstr(r.body,"unsupported_feature")&&strstr(r.body,"delta.v2"));assert(c.compatibility==LAN_COMPAT_FEATURE&&c.snapshot.received_ms==received&&!c.nonces[0][0]);
    r=call("POST","/folo/v1/sync",body,2211,KEY);assert(r.status==409&&strstr(r.body,"nonce expired or used"));
    j=packet(2300);cJSON_ReplaceItemInObject(j,"version",cJSON_CreateNumber(2));r=send_packet(j,2310,KEY);assert(r.status==409&&strstr(r.body,"unsupported_version")&&c.snapshot.received_ms==received);
    j=packet(2400);schema=cJSON_AddObjectToObject(j,"schema");cJSON_AddNumberToObject(schema,"major",2);cJSON_AddNumberToObject(schema,"minor",0);r=send_packet(j,2410,KEY);assert(r.status==409&&strstr(r.body,"unsupported_schema")&&c.snapshot.received_ms==received);
    j=packet(2500);required=cJSON_AddArrayToObject(j,"requiredFeatures");cJSON_AddItemToArray(required,cJSON_CreateString("snapshot.v1"));cJSON_AddItemToArray(required,cJSON_CreateString("status.unknown"));r=send_packet(j,2510,KEY);assert(r.status==200&&c.compatibility==LAN_COMPAT_OK&&c.snapshot.unknown_statuses==0);
    received=c.snapshot.received_ms;
    j=packet(2600);snap=cJSON_GetObjectItem(j,"snapshot");cJSON_ReplaceItemInObject(cJSON_GetObjectItem(snap,"counts"),"running",cJSON_CreateNumber(.5));r=send_packet(j,2610,KEY);assert(r.status==400&&c.snapshot.received_ms==received);
    j=packet(2700);cJSON_ReplaceItemInObject(j,"expiresInMs",cJSON_CreateNumber(1000.5));r=send_packet(j,2710,KEY);assert(r.status==400&&c.snapshot.received_ms==received);
    j=packet(2800);snap=cJSON_GetObjectItem(j,"snapshot");cJSON_ReplaceItemInObject(cJSON_GetObjectItem(snap,"privacy"),"includeText",cJSON_CreateString("true"));r=send_packet(j,2810,KEY);assert(r.status==400&&c.snapshot.received_ms==received);
    j=packet(2900);snap=cJSON_GetObjectItem(j,"snapshot");task=cJSON_GetArrayItem(cJSON_GetObjectItem(snap,"tasks"),0);cJSON_DeleteItemFromObject(task,"status");r=send_packet(j,2910,KEY);assert(r.status==400&&c.snapshot.received_ms==received);
    j=packet(3000);cJSON_AddStringToObject(j,"requiredFeatures","snapshot.v1");r=send_packet(j,3010,KEY);assert(r.status==400&&c.snapshot.received_ms==received);
    j=packet(3100);snap=cJSON_GetObjectItem(j,"snapshot");cJSON_ReplaceItemInObject(snap,"sourceSequence",cJSON_CreateNumber(0));r=send_packet(j,3110,KEY);assert(r.status==200&&c.snapshot.sequence==0); // DB rebuilds may lower the sequence.
    received=c.snapshot.received_ms;
    j=packet(3200);cJSON *extension=cJSON_AddArrayToObject(j,"futureManyFields");
    for(unsigned i=0;i<LAN_JSON_STRUCTURE_MAX;++i)cJSON_AddItemToArray(extension,cJSON_CreateNumber(i));
    r=send_packet(j,3210,KEY);assert(r.status==400&&c.snapshot.received_ms==received&&c.nonces[0][0]);
    // Real eight-task payload still fits the advertised structural budget.
    j=packet(3300);snap=cJSON_GetObjectItem(j,"snapshot");cJSON *tasks=cJSON_GetObjectItem(snap,"tasks");
    for(unsigned i=2;i<8;++i) {
        task=cJSON_Duplicate(cJSON_GetArrayItem(tasks,0),true);char id[16];snprintf(id,sizeof(id),"task-%u",i);
        cJSON_ReplaceItemInObject(task,"id",cJSON_CreateString(id));cJSON_AddItemToArray(tasks,task);
    }
    for(unsigned i=0;i<8;++i) {
        task=cJSON_GetArrayItem(tasks,(int)i);
        const char *keys[]={"reasoningEffort","statusBasis","updatedAt","ageSeconds","stale","turnId"};
        for(unsigned k=0;k<sizeof(keys)/sizeof(keys[0]);++k)if(!cJSON_GetObjectItem(task,keys[k])) {
            if(k==2||k==3)cJSON_AddNumberToObject(task,keys[k],1);
            else if(k==4)cJSON_AddBoolToObject(task,keys[k],false);
            else cJSON_AddStringToObject(task,keys[k],"value");
        }
        cJSON *usage=cJSON_GetObjectItem(task,"usage");
        if(!usage)usage=cJSON_AddObjectToObject(task,"usage");
        const char *metrics[]={"input","cached","cacheWrite","output","reasoning","total"};
        for(unsigned k=0;k<6;++k)if(!cJSON_GetObjectItem(usage,metrics[k]))cJSON_AddNumberToObject(usage,metrics[k],0);
        cJSON *tool=cJSON_GetObjectItem(task,"tool");if(!tool)tool=cJSON_AddObjectToObject(task,"tool");
        if(!cJSON_GetObjectItem(tool,"type"))cJSON_AddStringToObject(tool,"type","command");
        if(!cJSON_GetObjectItem(tool,"status"))cJSON_AddStringToObject(tool,"status","COMPLETED");
        if(!cJSON_GetObjectItem(tool,"name"))cJSON_AddStringToObject(tool,"name","command.completed");
        if(!cJSON_GetObjectItem(tool,"exitCode"))cJSON_AddNumberToObject(tool,"exitCode",0);
    }
    r=send_packet(j,3310,KEY);assert(r.status==200&&c.snapshot.count==8);
    j=packet(3400);cJSON_DeleteItemFromObject(j,"schema");r=send_packet(j,3410,KEY);assert(r.status==200&&c.snapshot.schema_minor==0&&c.compatibility==LAN_COMPAT_OK);
    puts("PASS: legacy v1; negotiated discovery; signed capabilities/nonce preservation; future fields/minor/status; required-feature/version/schema fallback; atomic retention/TTL; malformed/invalid numeric/privacy fields; recovery");
}
int main(int argc,char **argv) {assert(argc==2);puts("vectors");fflush(stdout);vectors(argv[1]);puts("core");fflush(stdout);tests();compatibility_tests();return 0;}
