#include "lan_core.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "mbedtls/md.h"

void lan_copy(char *dest, size_t size, const char *source)
{
    if (!size) return;
    if (!source) source = "";
    size_t n = strlen(source);
    if (n >= size) {
        n = size - 1;
        while (n && (((unsigned char)source[n] & 0xc0) == 0x80)) --n;
    }
    memcpy(dest, source, n);
    dest[n] = 0;
}
static const cJSON *item(const cJSON *j, const char *key) { return cJSON_GetObjectItemCaseSensitive(j, key); }
static const char *str(const cJSON *j, const char *key)
{
    const cJSON *v = item(j, key);
    return cJSON_IsString(v) ? v->valuestring : "";
}
static double num(const cJSON *j, const char *key, double fallback)
{
    const cJSON *v = item(j, key);
    return cJSON_IsNumber(v) && isfinite(v->valuedouble) ? v->valuedouble : fallback;
}
static bool integer(double n, double minimum, double maximum)
{
    return isfinite(n) && n >= minimum && n <= maximum && floor(n) == n;
}
static bool flag(const cJSON *j, const char *key) { return cJSON_IsTrue(item(j, key)); }
static bool eq(const cJSON *j, const char *key, const char *value) { return !strcmp(str(j, key), value); }
static bool hex(const char *s, size_t n)
{
    if (!s || strlen(s) != n) return false;
    for (size_t i = 0; i < n; ++i) if (!((s[i] >= '0' && s[i] <= '9') || (s[i] >= 'a' && s[i] <= 'f'))) return false;
    return true;
}
static bool uuid(const char *s)
{
    if (strlen(s) != 36) return false;
    for (int i = 0; i < 36; ++i) {
        if (i == 8 || i == 13 || i == 18 || i == 23) { if (s[i] != '-') return false; }
        else if (!((s[i] >= '0' && s[i] <= '9') || (s[i] >= 'a' && s[i] <= 'f') || (s[i] >= 'A' && s[i] <= 'F'))) return false;
    }
    return true;
}
static int nibble(char c) { return c <= '9' ? c - '0' : c - 'a' + 10; }
static void encode(const uint8_t *bytes, size_t count, char *out)
{
    const char *h = "0123456789abcdef";
    for (size_t i = 0; i < count; ++i) { out[i * 2] = h[bytes[i] >> 4]; out[i * 2 + 1] = h[bytes[i] & 15]; }
    out[count * 2] = 0;
}
bool lan_hmac(const char *secret, const void *raw, size_t size, char out[65])
{
    uint8_t key[32], digest[32];
    if (!hex(secret, 64)) return false;
    for (int i = 0; i < 32; ++i) key[i] = (uint8_t)((nibble(secret[i * 2]) << 4) | nibble(secret[i * 2 + 1]));
    const mbedtls_md_info_t *info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    int err = info ? mbedtls_md_hmac(info, key, sizeof(key), raw, size, digest) : -1;
    memset(key, 0, sizeof(key));
    if (err) return false;
    encode(digest, 32, out);
    return true;
}
bool lan_verify(const char *secret, const void *raw, size_t size, const char *signature)
{
    char expected[65];
    if (!signature || !hex(signature, 64) || !lan_hmac(secret, raw, size, expected)) return false;
    unsigned diff = 0;
    for (int i = 0; i < 64; ++i) diff |= (unsigned char)expected[i] ^ (unsigned char)signature[i];
    return diff == 0;
}
/* Reject duplicate properties (including nested properties), excessive depth and
 * escaped NUL: different parsers must not disagree about authenticated identity. */
static bool unique(const cJSON *j, int depth)
{
    if (depth > 12) return false;
    for (const cJSON *a = j ? j->child : NULL; a; a = a->next) {
        if (cJSON_IsObject(j)) for (const cJSON *b = a->next; b; b = b->next) if (!strcmp(a->string, b->string)) return false;
        if (!unique(a, depth + 1)) return false;
    }
    return true;
}
static cJSON *parse(const char *raw, size_t size)
{
    if (!raw || !size || memchr(raw, 0, size)) return NULL;
    int depth = 0;
    unsigned structures=0;
    bool quoted = false, escaped = false;
    for (size_t i = 0; i < size; ++i) {
        unsigned char ch = (unsigned char)raw[i];
        if (ch >= 0x80) {
            unsigned count = ch >= 0xf0 && ch <= 0xf4 ? 3 : ch >= 0xe0 && ch <= 0xef ? 2 : ch >= 0xc2 && ch <= 0xdf ? 1 : 0;
            if (!count || i + count >= size) return NULL;
            uint32_t cp = ch & ((1U << (6U - count)) - 1U);
            for (unsigned k = 1; k <= count; ++k) {
                unsigned char next = (unsigned char)raw[i + k];
                if ((next & 0xc0) != 0x80) return NULL;
                cp = (cp << 6) | (next & 0x3f);
            }
            if ((count == 1 && cp < 0x80) || (count == 2 && cp < 0x800) || (count == 3 && cp < 0x10000) || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return NULL;
            i += count;
            continue;
        }
        if (quoted) {
            if (escaped) {
                if (ch=='u' && i+4<size && !memcmp(raw+i+1,"0000",4)) return NULL;
                escaped=false;
            }
            else if (ch == '\\') escaped = true;
            else if (ch == '"') quoted = false;
        } else {
            // Bound cJSON allocations before parsing, including ignored extensions.
            if((ch=='{'||ch=='['||ch==':'||ch==',')&&++structures>LAN_JSON_STRUCTURE_MAX)return NULL;
            if (ch == '"') quoted = true;
            else if (ch == '{' || ch == '[') { if (++depth > 12) return NULL; }
            else if (ch == '}' || ch == ']') { if (--depth < 0) return NULL; }
        }
    }
    if (quoted || depth) return NULL;
    const char *end = NULL;
    cJSON *j = cJSON_ParseWithLengthOpts(raw, size, &end, false);
    if (!j) return NULL;
    while (end < raw + size && (*end == ' ' || *end == '\r' || *end == '\n' || *end == '\t')) ++end;
    if (end != raw + size || !cJSON_IsObject(j) || !unique(j, 0)) { cJSON_Delete(j); return NULL; }
    return j;
}
static bool base(const cJSON *j, const char *type)
{
    return eq(j, "protocol", LAN_PROTOCOL) && num(j, "version", 0) == LAN_VERSION && eq(j, "type", type);
}
/* Additive evolution stays inside wire v1. A future breaking wire version must
 * explicitly offer v1 during discovery, then send actual v1 frames. */
static bool discovery_version(const cJSON *j)
{
    if(!integer(num(j,"version",0),1,65535))return false;
    const cJSON *versions=item(j,"supportedVersions");
    if(!versions)return num(j,"version",0)==LAN_VERSION;
    if(!cJSON_IsArray(versions)||!cJSON_GetArraySize(versions)||cJSON_GetArraySize(versions)>8)return false;
    bool supported=false;
    for(const cJSON *v=versions->child;v;v=v->next) {
        if(!cJSON_IsNumber(v)||!integer(v->valuedouble,1,65535))return false;
        if(v->valuedouble==LAN_VERSION)supported=true;
    }
    return supported;
}
static const char *const s_features[]={"snapshot.v1","text.utf8","privacy.includeText","usage.v1","tool.v1","status.unknown","capabilities.v1"};
static bool supports_feature(const char *feature)
{
    for(unsigned i=0;i<sizeof(s_features)/sizeof(s_features[0]);++i)if(!strcmp(feature,s_features[i]))return true;
    return false;
}
static cJSON *string_array(const char *const *values,unsigned count)
{
    cJSON *array=cJSON_CreateArray();
    for(unsigned i=0;i<count;++i)cJSON_AddItemToArray(array,cJSON_CreateString(values[i]));
    return array;
}
static void capabilities(cJSON *j,bool detailed)
{
    const int versions[]={LAN_VERSION};
    cJSON_AddItemToObject(j,"supportedVersions",cJSON_CreateIntArray(versions,1));
    cJSON *schema=cJSON_AddObjectToObject(j,"schema");
    cJSON_AddNumberToObject(schema,"major",LAN_SCHEMA_MAJOR);cJSON_AddNumberToObject(schema,"minor",LAN_SCHEMA_MINOR);
    cJSON_AddStringToObject(j,"capabilitiesPath","/folo/v1/capabilities");
    if(!detailed)return;
    cJSON_AddStringToObject(j,"firmware",LAN_FIRMWARE);
    cJSON_AddItemToObject(j,"features",string_array(s_features,sizeof(s_features)/sizeof(s_features[0])));
    cJSON *limits=cJSON_AddObjectToObject(j,"limits");
    cJSON_AddNumberToObject(limits,"maxBodyBytes",LAN_BODY_MAX);cJSON_AddNumberToObject(limits,"maxTasks",LAN_TASKS);
    cJSON_AddNumberToObject(limits,"maxJsonDepth",12);cJSON_AddNumberToObject(limits,"maxTitleBytes",400);
    cJSON_AddNumberToObject(limits,"maxStructuralTokens",LAN_JSON_STRUCTURE_MAX);
    cJSON_AddNumberToObject(limits,"maxProgressBytes",2000);cJSON_AddNumberToObject(limits,"maxReplyBytes",LAN_REPLY_MAX);
    cJSON_AddNumberToObject(limits,"minExpiresInMs",1000);cJSON_AddNumberToObject(limits,"maxExpiresInMs",180000);
    cJSON_AddNumberToObject(limits,"maxRequiredFeatures",16);
    static const char *const fields[]={"id","title","status","rawStatus","statusBasis","updatedAt","ageSeconds","stale","turnId","model","reasoningEffort","progress","tool","elapsedSeconds","tokens","usage"};
    cJSON_AddItemToObject(j,"taskFields",string_array(fields,sizeof(fields)/sizeof(fields[0])));
    cJSON_AddStringToObject(j,"syncMode","full-snapshot");
    cJSON_AddStringToObject(j,"unknownFields","ignore");cJSON_AddStringToObject(j,"unknownStatus","UNKNOWN");
}
/* NULL means legacy schema 1.0; unknown minor revisions are additive. */
static bool schema_valid(const cJSON *j,unsigned *minor)
{
    const cJSON *schema=item(j,"schema");*minor=0;
    if(!schema)return true;
    double major=num(schema,"major",-1),revision=num(schema,"minor",-1);
    if(!cJSON_IsObject(schema)||major!=LAN_SCHEMA_MAJOR||!integer(revision,0,65535))return false;
    *minor=(unsigned)revision;return true;
}
static bool requirements_valid(const cJSON *j,const char **unsupported)
{
    const cJSON *array=item(j,"requiredFeatures");*unsupported=NULL;
    if(!array)return true;
    if(!cJSON_IsArray(array)||cJSON_GetArraySize(array)>16)return false;
    for(const cJSON *v=array->child;v;v=v->next) {
        if(!cJSON_IsString(v)||!v->valuestring[0]||strlen(v->valuestring)>64)return false;
        if(!supports_feature(v->valuestring)&&!*unsupported)*unsupported=v->valuestring;
    }
    return true;
}
void lan_init(lan_core_t *c, const char *device_id, lan_save_fn save, lan_random_fn random, void *user)
{
    memset(c, 0, sizeof(*c));
    lan_copy(c->device_id, sizeof(c->device_id), device_id);
    c->save = save; c->random = random; c->user = user;
}
void lan_tick(lan_core_t *c, uint64_t now)
{
    if (c->pending.state != LAN_PAIR_NONE && c->pending.peer.secret[0] && now >= c->pending.deadline) {
        if (c->pending.state != LAN_PAIR_APPROVED) c->pending.state = LAN_PAIR_EXPIRED;
        memset(c->pending.peer.secret, 0, sizeof(c->pending.peer.secret));
        c->revision++;
    }
    for (int i = 0; i < LAN_PEERS; ++i) if (now >= c->nonce_deadlines[i]) c->nonces[i][0] = 0;
}
static int peer_find(lan_core_t *c, const char *pc, const char *pair)
{
    for (int i = 0; i < LAN_PEERS; ++i) if (c->peers[i].pc_id[0] && !strcmp(c->peers[i].pc_id, pc) && (!pair || !strcmp(c->peers[i].pairing_id, pair))) return i;
    return -1;
}
bool lan_decide(lan_core_t *c, bool approve, uint64_t now)
{
    lan_tick(c, now);
    if (c->pending.state != LAN_PAIR_PENDING) return false;
    if (!approve) { c->pending.state = LAN_PAIR_REJECTED; c->revision++; return true; }
    int slot = peer_find(c, c->pending.peer.pc_id, NULL);
    if (slot < 0) for (int i = 0; i < LAN_PEERS; ++i) if (!c->peers[i].pc_id[0]) { slot = i; break; }
    if (slot < 0 || !c->save) return false;
    lan_peer_t old = c->peers[slot];
    c->peers[slot] = c->pending.peer;
    if (!c->save(c->user, c->peers)) { c->peers[slot] = old; return false; }
    c->nonces[slot][0] = 0;
    c->pending.state = LAN_PAIR_APPROVED;
    c->revision++;
    return true;
}
bool lan_forget(lan_core_t *c, unsigned index)
{
    if (index >= LAN_PEERS || !c->peers[index].pc_id[0] || !c->save) return false;
    lan_peer_t old = c->peers[index];
    memset(&c->peers[index], 0, sizeof(c->peers[index]));
    if (!c->save(c->user, c->peers)) { c->peers[index] = old; return false; }
    c->nonces[index][0] = 0;
    if (!strcmp(c->snapshot.pc_id, old.pc_id)) memset(&c->snapshot, 0, sizeof(c->snapshot));
    if (!strcmp(c->pending.peer.pairing_id, old.pairing_id)) memset(&c->pending, 0, sizeof(c->pending));
    c->revision++;
    return true;
}
bool lan_fresh(const lan_snapshot_t *s, uint64_t now) { return s->received && now >= s->received_ms && now - s->received_ms < s->expires_ms; }
void lan_select(lan_snapshot_t *s, int direction)
{
    if (s->count) s->selected = (s->selected + s->count + direction) % s->count;
    else s->selected = 0;
}
static cJSON *response(lan_core_t *c, const char *type)
{
    cJSON *j = cJSON_CreateObject();
    cJSON_AddStringToObject(j, "protocol", LAN_PROTOCOL);
    cJSON_AddNumberToObject(j, "version", LAN_VERSION);
    cJSON_AddStringToObject(j, "type", type);
    cJSON_AddStringToObject(j, "deviceId", c->device_id);
    return j;
}
static void reply_json(lan_reply_t *r, cJSON *j, int status, const char *secret)
{
    r->status = status; r->signature[0] = 0;
    if (!j || !cJSON_PrintPreallocated(j, r->body, sizeof(r->body), false)) { r->status = 503; strcpy(r->body, "{\"error\":\"memory\"}"); }
    if (secret && secret[0]) lan_hmac(secret, r->body, strlen(r->body), r->signature);
    cJSON_Delete(j);
}
static void error(lan_reply_t *r, int status, const char *message, const char *secret)
{
    cJSON *j = cJSON_CreateObject(); cJSON_AddStringToObject(j, "error", message); reply_json(r, j, status, secret);
}
static void compatibility_error(lan_core_t *c,lan_reply_t *r,lan_compat_t problem,const char *feature,const char *secret)
{
    static const char *const codes[]={"ok","unsupported_version","unsupported_schema","unsupported_feature"};
    cJSON *j=response(c,"protocol.error");cJSON_AddStringToObject(j,"error",codes[problem]);
    capabilities(j,false);
    if(feature)cJSON_AddStringToObject(j,"unsupportedFeature",feature);
    cJSON_AddBoolToObject(j,"snapshotPreserved",true);
    c->compatibility=problem;c->revision++;
    reply_json(r,j,409,secret);
}
bool lan_discovery(lan_core_t *c, const char *raw, size_t size, char *out, size_t capacity)
{
    if (size > 2048) return false;
    cJSON *j = parse(raw, size);
    bool valid = j && eq(j,"protocol",LAN_PROTOCOL) && eq(j,"type","discovery.request") && discovery_version(j) && hex(str(j, "nonce"), 32) && uuid(str(j, "pcId"));
    if (valid) {
        cJSON *a = response(c, "discovery.response");
        cJSON_AddStringToObject(a, "nonce", str(j, "nonce"));
        cJSON_AddStringToObject(a, "name", "FoloToy Codex Passport");
        cJSON_AddStringToObject(a, "model", "ai-passport");
        cJSON_AddStringToObject(a, "firmware", LAN_FIRMWARE);
        cJSON_AddNumberToObject(a, "httpPort", 41235);
        capabilities(a,false);
        valid = cJSON_PrintPreallocated(a, out, (int)capacity, false);
        cJSON_Delete(a);
    }
    cJSON_Delete(j); return valid;
}
static bool query(const char *target, const char *key, char *out, size_t capacity)
{
    out[0] = 0;
    const char *p = strchr(target, '?');
    bool found = false;
    while (p && *p) {
        ++p;
        const char *end = strchr(p, '&'); if (!end) end = p + strlen(p);
        const char *eqp = memchr(p, '=', (size_t)(end - p));
        if (eqp && (size_t)(eqp - p) == strlen(key) && !memcmp(p, key, strlen(key))) {
            size_t n = (size_t)(end - eqp - 1);
            if (found || n >= capacity) return false;
            memcpy(out, eqp + 1, n); out[n] = 0; found = true;
        }
        p = *end ? end : NULL;
    }
    return found;
}
static void pair_reply(lan_core_t *c, lan_reply_t *r, int status)
{
    const char *states[] = { "expired", "pending", "approved", "rejected", "expired" };
    cJSON *j = response(c, "pair.status");
    cJSON_AddStringToObject(j, "requestId", c->pending.peer.pairing_id);
    cJSON_AddStringToObject(j, "state", states[c->pending.state]);
    if (c->pending.state == LAN_PAIR_APPROVED) cJSON_AddStringToObject(j, "pairingId", c->pending.peer.pairing_id);
    reply_json(r, j, status, c->pending.peer.secret);
}
static bool snapshot_parse(lan_snapshot_t *s, const cJSON *j)
{
    const cJSON *a = item(j, "tasks"), *counts = item(j, "counts"), *privacy = item(j, "privacy");
    if (!cJSON_IsObject(j) || !cJSON_IsArray(a) || cJSON_GetArraySize(a) > LAN_TASKS || !cJSON_IsObject(counts) || !cJSON_IsObject(privacy)) return false;
    unsigned task_count = (unsigned)cJSON_GetArraySize(a);
    double total = num(counts, "total", -1), running = num(counts, "running", -1), waiting = num(counts, "waiting", -1);
    if (!integer(total,0,10000000) || !integer(running,0,total) || !integer(waiting,0,total) || running+waiting>total) return false;
    double generated = num(j, "generatedAt", -1), sequence = num(j, "sourceSequence", -1);
    if (!integer(generated,0,9007199254740991.0) || !integer(sequence,0,9007199254740991.0)) return false;
    if(item(privacy,"includeText")&&!cJSON_IsBool(item(privacy,"includeText")))return false;
    if(item(j,"selectionMissing")&&!cJSON_IsBool(item(j,"selectionMissing")))return false;
    if(item(j,"truncated")&&!cJSON_IsBool(item(j,"truncated")))return false;
    if (s) {
        s->count=task_count;s->total=(unsigned)total;s->running=(unsigned)running;s->waiting=(unsigned)waiting;
        s->generated_at=generated;s->sequence=sequence;
        s->missing=flag(j,"selectionMissing");s->truncated=flag(j,"truncated");s->include_text=flag(privacy,"includeText");
    }
    const char *statuses[] = {"RUNNING", "WAITING", "COMPLETED", "FAILED", "INTERRUPTED", "IDLE", "UNKNOWN"};
    for (unsigned i = 0; i < task_count; ++i) {
        const cJSON *v = cJSON_GetArrayItem(a, (int)i);
        if (!cJSON_IsObject(v) || !str(v, "id")[0] || strlen(str(v, "id")) >= sizeof(((lan_task_t *)0)->id) || !cJSON_IsString(item(v, "title"))) return false;
        for (unsigned k = 0; k < i; ++k) if (!strcmp(str(cJSON_GetArrayItem(a,(int)k),"id"),str(v,"id"))) return false;
        const char *status=str(v,"status");
        if(!status[0]||strlen(status)>64)return false;
        if(item(v,"stale")&&!cJSON_IsBool(item(v,"stale")))return false;
        bool known = false; for (unsigned k = 0; k < 7; ++k) if (eq(v, "status", statuses[k])) known = true;
        if (!s) continue;
        lan_task_t *t=&s->tasks[i];
#define COPY(field, key) lan_copy(t->field, sizeof(t->field), str(v, key))
        COPY(id,"id"); COPY(title,"title"); COPY(basis,"statusBasis");
        COPY(model,"model"); COPY(effort,"reasoningEffort"); COPY(progress,"progress"); COPY(turn_id,"turnId");
#undef COPY
        lan_copy(t->status,sizeof(t->status),known?status:"UNKNOWN");
        lan_copy(t->raw_status,sizeof(t->raw_status),known?str(v,"rawStatus"):status);
        t->unknown_status=!known;if(!known)s->unknown_statuses++;
        t->tokens = num(v,"tokens",-1); t->elapsed = num(v,"elapsedSeconds",-1); t->age = num(v,"ageSeconds",-1); t->updated = num(v,"updatedAt",-1); t->stale = flag(v,"stale");
        if (!s->include_text) { snprintf(t->title, sizeof(t->title), "Codex %.8s", t->id); t->progress[0] = 0; }
        const cJSON *tool = item(v,"tool"), *u = item(v,"usage");
        t->has_tool = cJSON_IsObject(tool); t->has_usage = cJSON_IsObject(u);
        if (t->has_tool) {
            lan_copy(t->tool_type,sizeof(t->tool_type),str(tool,"type")); lan_copy(t->tool_name,sizeof(t->tool_name),str(tool,"name")); lan_copy(t->tool_status,sizeof(t->tool_status),str(tool,"status"));
            double exit = num(tool,"exitCode",2147483648.0); t->has_exit = integer(exit,-2147483648.0,2147483647.0); if (t->has_exit) t->exit_code = (int)exit;
        }
        t->input = num(u,"input",-1); t->cached = num(u,"cached",-1); t->cache_write = num(u,"cacheWrite",-1); t->output = num(u,"output",-1); t->reasoning = num(u,"reasoning",-1); t->total = num(u,"total",-1);
    }
    return true;
}
/* The caller serializes HTTP, decisions and persistence with one application
 * mutex. UI only renders a copied model; no LVGL call occurs in this module. */
void lan_handle(lan_core_t *c, const char *method, const char *target, const char *raw, size_t size, const char *sig, uint64_t now, lan_reply_t *r)
{
    memset(r, 0, sizeof(*r));
    lan_tick(c, now);
    if (strlen(target) > 400 || size > LAN_BODY_MAX) { error(r, 413,"too large",NULL); return; }
    bool post = !strcmp(method,"POST"), get = !strcmp(method,"GET"), del = !strcmp(method,"DELETE");
    cJSON *j = post ? parse(raw,size) : NULL;
    char signed_target[416]; snprintf(signed_target,sizeof(signed_target),"%s\n%s",method,target);
    if (post && !j) { error(r,400,"invalid JSON",NULL); return; }
    if (post && !strcmp(target,"/folo/v1/pairings")) {
        const char *secret = str(j,"secret"), *request = str(j,"requestId"), *pc = str(j,"pcId"), *name = str(j,"pcName"), *code = str(j,"code");
        bool digits = strlen(code) == 6;
        for (size_t i = 0; i < strlen(code); ++i) if (code[i] < '0' || code[i] > '9') digits = false;
        if (!base(j,"pair.request") || !eq(j,"deviceId",c->device_id) || !uuid(request) || !uuid(pc) || !name[0] || strlen(name)>256 || !digits || !hex(secret,64) || num(j,"expiresIn",0)!=120) { error(r,400,"invalid pairing",NULL); goto done; }
        if (!lan_verify(secret,raw,size,sig)) { error(r,401,"signature",secret); goto done; }
        if (c->pending.state != LAN_PAIR_NONE && !strcmp(c->pending.peer.pairing_id,request)) {
            if (strcmp(c->pending.peer.pc_id,pc) || strcmp(c->pending.peer.secret,secret)) { error(r,409,"request conflict",secret); goto done; }
            /* An initial POST always reports pending, even after a decision. */
            lan_pair_state_t saved = c->pending.state; c->pending.state = LAN_PAIR_PENDING; pair_reply(c,r,202); c->pending.state = saved; goto done;
        }
        if (c->pending.state == LAN_PAIR_PENDING || now < c->pair_cooldown) { error(r,409,"busy",secret); goto done; }
        memset(&c->pending,0,sizeof(c->pending));
        c->pending.state = LAN_PAIR_PENDING; c->pending.deadline = now + 120000; c->pair_cooldown = now + 3000;
        lan_copy(c->pending.peer.pc_id,sizeof(c->pending.peer.pc_id),pc); lan_copy(c->pending.peer.name,sizeof(c->pending.peer.name),name);
        lan_copy(c->pending.peer.pairing_id,sizeof(c->pending.peer.pairing_id),request); lan_copy(c->pending.peer.secret,sizeof(c->pending.peer.secret),secret); lan_copy(c->pending.code,sizeof(c->pending.code),code);
        c->revision++; pair_reply(c,r,202); goto done;
    }
    if ((get || del) && !strncmp(target,"/folo/v1/pairings/",18)) {
        char request[81], pc[81]; const char *start = target + 18, *end = strchr(start,'?');
        size_t n = end ? (size_t)(end-start) : strlen(start);
        if (n>=sizeof(request)) { error(r,400,"request",NULL); goto done; }
        memcpy(request,start,n); request[n]=0;
        if (!query(target,"pcId",pc,sizeof(pc)) || strcmp(request,c->pending.peer.pairing_id) || strcmp(pc,c->pending.peer.pc_id) || !c->pending.peer.secret[0]) { error(r,404,"pairing expired or missing",NULL); goto done; }
        if (!lan_verify(c->pending.peer.secret,signed_target,strlen(signed_target),sig)) { error(r,401,"signature",c->pending.peer.secret); goto done; }
        if (del && c->pending.state == LAN_PAIR_PENDING) {
            char key[65]; strcpy(key,c->pending.peer.secret); c->pending.state=LAN_PAIR_EXPIRED; pair_reply(c,r,200); memset(c->pending.peer.secret,0,65); memset(key,0,65); c->revision++; goto done;
        }
        pair_reply(c,r,200); goto done;
    }
    bool describe=get&&!strncmp(target,"/folo/v1/capabilities?",22);
    if (describe || (get && !strncmp(target,"/folo/v1/challenge?",19))) {
        char pc[81], pair[81], rn[65];
        if (!query(target,"pcId",pc,sizeof(pc)) || !query(target,"pairingId",pair,sizeof(pair)) || !query(target,"requestNonce",rn,sizeof(rn)) || !hex(rn,32)) { error(r,400,"query",NULL); goto done; }
        int p = peer_find(c,pc,pair);
        if (p<0) { error(r,401,"not paired",NULL); goto done; }
        const char *key=c->peers[p].secret;
        if (!lan_verify(key,signed_target,strlen(signed_target),sig)) { error(r,401,"signature",key); goto done; }
        if(describe) {
            cJSON *a=response(c,"device.capabilities");capabilities(a,true);
            cJSON_AddStringToObject(a,"pairingId",pair);cJSON_AddStringToObject(a,"requestNonce",rn);
            reply_json(r,a,200,key);goto done;
        }
        if (!c->random) { error(r,503,"random unavailable",key); goto done; }
        uint8_t bytes[32]; c->random(c->user,bytes,32); encode(bytes,32,c->nonces[p]); c->nonce_deadlines[p]=now+15000;
        cJSON *a=response(c,"sync.challenge"); cJSON_AddStringToObject(a,"pairingId",pair); cJSON_AddStringToObject(a,"requestNonce",rn); cJSON_AddStringToObject(a,"nonce",c->nonces[p]); cJSON_AddNumberToObject(a,"validForMs",15000);
        // This signed descriptor is available even when the old client skips the new GET.
        cJSON *description=cJSON_AddObjectToObject(a,"capabilities");capabilities(description,true);
        reply_json(r,a,200,key); goto done;
    }
    if (post && (!strcmp(target,"/folo/v1/sync") || !strcmp(target,"/folo/v1/unpair"))) {
        int p=peer_find(c,str(j,"pcId"),str(j,"pairingId"));
        if (p<0) { error(r,401,"not paired",NULL); goto done; }
        const char *key=c->peers[p].secret;
        if (!lan_verify(key,raw,size,sig)) { error(r,401,"signature",key); goto done; }
        if (!eq(j,"deviceId",c->device_id) || !uuid(str(j,"packetId"))) { error(r,400,"identity",key); goto done; }
        if (!c->nonces[p][0] || now>=c->nonce_deadlines[p] || !eq(j,"nonce",c->nonces[p])) { error(r,409,"nonce expired or used",key); goto done; }
        c->nonces[p][0]=0;
        bool unpair=!strcmp(target,"/folo/v1/unpair");
        if (!eq(j,"protocol",LAN_PROTOCOL)||!eq(j,"type",unpair?"pair.revoke":"sync.snapshot")) { error(r,400,"protocol or type",key); goto done; }
        if(num(j,"version",0)!=LAN_VERSION) {compatibility_error(c,r,LAN_COMPAT_VERSION,NULL,key);goto done;}
        unsigned minor;
        if(!schema_valid(j,&minor)) {compatibility_error(c,r,LAN_COMPAT_SCHEMA,NULL,key);goto done;}
        const char *unsupported;
        if(!requirements_valid(j,&unsupported)) {error(r,400,"requiredFeatures schema",key);goto done;}
        if(unsupported) {compatibility_error(c,r,LAN_COMPAT_FEATURE,unsupported,key);goto done;}
        if (unpair) {
            /* Persist revocation before acknowledging; retain the old key only
             * on this stack for the final signed reply. */
            char old_key[65], pair[81]; strcpy(old_key,key); strcpy(pair,c->peers[p].pairing_id);
            if (!lan_forget(c,(unsigned)p)) error(r,503,"storage",old_key);
            else { cJSON *a=response(c,"pair.revoked"); cJSON_AddStringToObject(a,"pairingId",pair); cJSON_AddStringToObject(a,"packetId",str(j,"packetId")); reply_json(r,a,200,old_key); }
            memset(old_key,0,65); goto done;
        }
        double ttl=num(j,"expiresInMs",0);
        if (!integer(ttl,1000,180000) || !integer(num(j,"sentAt",-1),0,9007199254740991.0)) { error(r,400,"expiry",key); goto done; }
        const cJSON *snapshot=item(j,"snapshot");
        /* Validate the immutable JSON tree before touching the old model. A
         * second allocation-free pass avoids a 33 KiB shadow model on this
         * no-PSRAM board while retaining atomic replacement on validation error. */
        if (!snapshot_parse(NULL,snapshot)) { error(r,400,"snapshot schema",key); goto done; }
        char selected[161];lan_copy(selected,sizeof(selected),c->snapshot.count?c->snapshot.tasks[c->snapshot.selected].id:"");
        memset(&c->snapshot,0,sizeof(c->snapshot));
        lan_snapshot_t *s=&c->snapshot;
        (void)snapshot_parse(s,snapshot);
        for (unsigned i=0;i<s->count;++i) if (!strcmp(s->tasks[i].id,selected)) s->selected=i;
        s->received=true; s->received_ms=now; s->expires_ms=(unsigned)ttl;
        s->schema_minor=minor;c->compatibility=LAN_COMPAT_OK;
        lan_copy(s->pc_id,sizeof(s->pc_id),c->peers[p].pc_id); lan_copy(s->pc_name,sizeof(s->pc_name),c->peers[p].name);
        c->revision++;
        cJSON *a=response(c,"sync.ack"); cJSON_AddStringToObject(a,"pairingId",c->peers[p].pairing_id); cJSON_AddStringToObject(a,"packetId",str(j,"packetId")); cJSON_AddBoolToObject(a,"accepted",true);
        cJSON_AddNumberToObject(a,"unknownStatuses",s->unknown_statuses);
        reply_json(r,a,200,key); goto done;
    }
    error(r,404,"endpoint",NULL);
done:
    cJSON_Delete(j);
}
