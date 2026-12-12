#ifndef SAATHI_PROTOCOL_H
#define SAATHI_PROTOCOL_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#ifdef __cplusplus
extern "C" {
#endif

// ESP-NOW Message Type Identifiers
#define SAATHI_MSG_CALL          0x01
#define SAATHI_MSG_HEARTBEAT     0x02
#define SAATHI_MSG_GATEWAY_ACK   0x03

// CareBridge Request Types
#define REQ_DIRECT_NURSE_CALL    1
#define REQ_WATER                2
#define REQ_BATHROOM             3
#define REQ_POSITION             4
#define REQ_DISCOMFORT           5

// Gateway ACK Lifecycle Stages
#define ACK_STAGE_DELIVERED_TO_GATEWAY   1
#define ACK_STAGE_ACKNOWLEDGED_BY_STAFF  2
#define ACK_STAGE_RESOLVED               3

#define SAATHI_ESPNOW_MAX_BYTES  250

#pragma pack(push, 1)

typedef struct {
    uint8_t  msg_type;      // SAATHI_MSG_CALL (0x01)
    char     dev_id[8];     // e.g. "PC_01"
    char     bed_id[8];     // e.g. "102"
    uint32_t seq;           // Monotonic NVS-persisted counter
    uint8_t  req_type;      // 1..5
    uint32_t uptime_ms;     // millis() on controller
    uint16_t crc16;         // CRC16-CCITT over preceding bytes
} SaathiMsgCall;

typedef struct {
    uint8_t  msg_type;      // SAATHI_MSG_HEARTBEAT (0x02)
    char     dev_id[8];
    char     bed_id[8];
    uint32_t seq;
    uint8_t  battery_pct;   // 0..100
    uint32_t uptime_ms;
    uint16_t crc16;
} SaathiMsgHeartbeat;

typedef struct {
    uint8_t  msg_type;      // SAATHI_MSG_GATEWAY_ACK (0x03)
    char     dev_id[8];
    uint32_t seq;
    uint8_t  ack_stage;     // 1=DELIVERED, 2=ACKNOWLEDGED, 3=RESOLVED
    char     new_bed_id[8]; // Optional bed rebind payload ("" if unchanged)
    uint16_t crc16;
} SaathiMsgGatewayAck;

#pragma pack(pop)

// Compile-time size verification against ESP-NOW 250-byte frame limit
typedef char _saathi_check_call[sizeof(SaathiMsgCall) <= SAATHI_ESPNOW_MAX_BYTES ? 1 : -1];
typedef char _saathi_check_hb[sizeof(SaathiMsgHeartbeat) <= SAATHI_ESPNOW_MAX_BYTES ? 1 : -1];
typedef char _saathi_check_ack[sizeof(SaathiMsgGatewayAck) <= SAATHI_ESPNOW_MAX_BYTES ? 1 : -1];

/**
 * Standard CRC16-CCITT (polynomial 0x1021, initial value 0xFFFF).
 */
static inline uint16_t saathi_crc16_ccitt(const uint8_t *data, size_t len) {
    uint16_t crc = 0xFFFF;
    for (size_t i = 0; i < len; ++i) {
        crc ^= (uint16_t)data[i] << 8;
        for (uint8_t bit = 0; bit < 8; ++bit) {
            if (crc & 0x8000) {
                crc = (uint16_t)((crc << 1) ^ 0x1021);
            } else {
                crc = (uint16_t)(crc << 1);
            }
        }
    }
    return crc;
}

static inline void saathi_copy_str(char *dst, size_t dst_len, const char *src) {
    if (dst_len == 0) return;
    memset(dst, 0, dst_len);
    if (src != NULL) {
        strncpy(dst, src, dst_len - 1);
        dst[dst_len - 1] = '\0';
    }
}

static inline const char *saathi_req_type_name(uint8_t req_type) {
    switch (req_type) {
        case REQ_DIRECT_NURSE_CALL: return "DIRECT_NURSE_CALL";
        case REQ_WATER:             return "WATER";
        case REQ_BATHROOM:          return "BATHROOM";
        case REQ_POSITION:          return "POSITION";
        case REQ_DISCOMFORT:        return "DISCOMFORT";
        default:                    return "DIRECT_NURSE_CALL";
    }
}

static inline const char *saathi_req_short_label(uint8_t req_type) {
    switch (req_type) {
        case REQ_DIRECT_NURSE_CALL: return "NURSE CALL";
        case REQ_WATER:             return "WATER";
        case REQ_BATHROOM:          return "BATHROOM";
        case REQ_POSITION:          return "POSITION";
        case REQ_DISCOMFORT:        return "DISCOMFORT";
        default:                    return "NURSE CALL";
    }
}

#ifdef __cplusplus
}
#endif

#endif // SAATHI_PROTOCOL_H
