#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "lan_core.h"
static lan_core_t c;
static char input[110000];
static bool save(void *u,const lan_peer_t peers[LAN_PEERS]) {(void)u;(void)peers;return true;}
static void rng(void *u,uint8_t *out,size_t size) {(void)u;static unsigned generation;for(size_t i=0;i<size;++i)out[i]=(uint8_t)(i+generation);++generation;}
int main(void)
{
    lan_init(&c,"passport_aabbccddeeff",save,rng,NULL);
    while(fgets(input,sizeof(input),stdin)) {
        cJSON *request=cJSON_Parse(input), *out=cJSON_CreateObject();
        const cJSON *action=cJSON_GetObjectItemCaseSensitive(request,"action"), *time=cJSON_GetObjectItemCaseSensitive(request,"now");
        uint64_t now=cJSON_IsNumber(time)?(uint64_t)time->valuedouble:1000;
        if(cJSON_IsString(action)&&!strcmp(action->valuestring,"discover")) {
            const cJSON *raw=cJSON_GetObjectItemCaseSensitive(request,"raw");char response[1024];
            bool ok=cJSON_IsString(raw)&&lan_discovery(&c,raw->valuestring,strlen(raw->valuestring),response,sizeof(response));
            cJSON_AddBoolToObject(out,"ok",ok);if(ok)cJSON_AddStringToObject(out,"raw",response);
        }
        else if(cJSON_IsString(action)) { bool ok=lan_decide(&c,!strcmp(action->valuestring,"approve"),now);cJSON_AddBoolToObject(out,"ok",ok); }
        else {
            const cJSON *method=cJSON_GetObjectItemCaseSensitive(request,"method"), *target=cJSON_GetObjectItemCaseSensitive(request,"target"), *body=cJSON_GetObjectItemCaseSensitive(request,"raw"), *sig=cJSON_GetObjectItemCaseSensitive(request,"signature");
            if(!cJSON_IsString(method)||!cJSON_IsString(target)||!cJSON_IsString(body)||!cJSON_IsString(sig))return 2;
            lan_reply_t reply;lan_handle(&c,method->valuestring,target->valuestring,body->valuestring,strlen(body->valuestring),sig->valuestring,now,&reply);
            cJSON_AddNumberToObject(out,"status",reply.status);cJSON_AddStringToObject(out,"raw",reply.body);cJSON_AddStringToObject(out,"signature",reply.signature);
        }
        char *raw=cJSON_PrintUnformatted(out);if(!raw)return 3;puts(raw);fflush(stdout);free(raw);cJSON_Delete(request);cJSON_Delete(out);
    }
    return 0;
}
