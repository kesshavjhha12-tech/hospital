#include <Arduino.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Preferences.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_idf_version.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include "saathi_protocol.h"

// Hardware Pins (ESP32 DevKit)
static const uint8_t PIN_I2C_SDA   = 21;
static const uint8_t PIN_I2C_SCL   = 22;
static const uint8_t PIN_BUZZER    = 18;
static const uint8_t PIN_BTN_ACK   = 19;
static const uint8_t PIN_BTN_NEXT  = 23;

static const uint8_t OLED_ADDR     = 0x3C;
static const int16_t OLED_W        = 128;
static const int16_t OLED_H        = 64;

static const size_t   MAX_QUEUE          = 24;
static const size_t   MAX_NODES          = 8;
static const size_t   RX_RING_CAP        = 16;
static const uint32_t DEBOUNCE_MS        = 40;
static const uint32_t HOST_TIMEOUT_MS    = 3000;
static const uint32_t NODE_TIMEOUT_MS    = 6000;
static const uint32_t GW_HB_INTERVAL_MS  = 2000;
static const uint32_t REPLAY_SWEEP_MS    = 1000;
static const uint32_t OLED_REFRESH_MS    = 200;
static const uint32_t BUZZER_PERIOD_MS   = 1200;
static const uint32_t BUZZER_ON_MS       = 200;

#pragma pack(push, 1)
struct NvsQueueRecord {
    char     dev_id[8];
    char     bed_id[8];
    uint32_t seq;
    uint8_t  req_type;
    uint32_t uptime_ms;
    uint8_t  ack_stage;      // 1=DELIVERED, 2=ACKNOWLEDGED, 3=RESOLVED
    uint8_t  synced_to_host; // 0=unsynced, 1=synced
};
#pragma pack(pop)

struct ActiveNode {
    bool     inUse;
    char     dev_id[8];
    char     bed_id[8];
    uint8_t  mac[6];
    uint32_t lastSeq;
    uint32_t lastSeenMs;
    int8_t   rssi;
};

struct RxEspNowPacket {
    uint8_t mac[6];
    uint8_t data[SAATHI_ESPNOW_MAX_BYTES];
    int     len;
    int8_t  rssi;
};

static Adafruit_SSD1306 g_display(OLED_W, OLED_H, &Wire, -1);
static bool g_oledReady = false;
static Preferences g_prefs;

static NvsQueueRecord g_queue[MAX_QUEUE];
static uint32_t g_queueLocalRxMs[MAX_QUEUE];
static size_t g_queueCount = 0;
static size_t g_selectedIdx = 0;

static ActiveNode g_nodes[MAX_NODES];
static uint32_t g_crcErrors = 0;

static uint32_t g_lastHostPingMs = 0;
static bool g_usbOnline = false;
static uint32_t g_lastGwHbMs = 0;
static uint32_t g_lastReplayMs = 0;
static uint32_t g_lastOledMs = 0;

// Debounced buttons
struct GwButton {
    uint8_t  pin;
    bool     stablePressed;
    bool     lastRawPressed;
    uint32_t lastEdgeMs;
};
static GwButton g_btnAck  = {PIN_BTN_ACK,  false, false, 0};
static GwButton g_btnNext = {PIN_BTN_NEXT, false, false, 0};

// Serial RX line buffer
static char g_serialLine[128];
static size_t g_serialPos = 0;

// Thread-safe ESP-NOW RX ring buffer
static portMUX_TYPE g_rxMux = portMUX_INITIALIZER_UNLOCKED;
static RxEspNowPacket g_rxRing[RX_RING_CAP];
static volatile size_t g_rxHead = 0;
static volatile size_t g_rxTail = 0;
static volatile uint32_t g_isrCrcErrors = 0;

static const uint8_t g_broadcastMac[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

static void ensurePeerRegistered(const uint8_t *mac) {
    if (esp_now_is_peer_exist(mac)) {
        return;
    }
    esp_now_peer_info_t peerInfo;
    memset(&peerInfo, 0, sizeof(peerInfo));
    memcpy(peerInfo.peer_addr, mac, 6);
    peerInfo.channel = 0;
    peerInfo.encrypt = false;
    esp_now_add_peer(&peerInfo);
}

static void saveQueueToNvs() {
    g_prefs.putUInt("q_count", (uint32_t)g_queueCount);
    if (g_queueCount > 0) {
        g_prefs.putBytes("q_items", g_queue, g_queueCount * sizeof(NvsQueueRecord));
    }
}

static void loadQueueFromNvs() {
    uint32_t count = g_prefs.getUInt("q_count", 0);
    if (count > MAX_QUEUE) {
        count = 0;
    }
    if (count > 0) {
        size_t readLen = g_prefs.getBytes("q_items", g_queue, count * sizeof(NvsQueueRecord));
        if (readLen != count * sizeof(NvsQueueRecord)) {
            count = 0;
        }
    }
    g_queueCount = count;
    uint32_t now = millis();
    for (size_t i = 0; i < g_queueCount; ++i) {
        g_queueLocalRxMs[i] = now;
    }
}

static ActiveNode *upsertNode(const char *devId, const char *bedId, const uint8_t *mac, uint32_t seq, int8_t rssi) {
    ActiveNode *freeSlot = nullptr;
    for (size_t i = 0; i < MAX_NODES; ++i) {
        if (g_nodes[i].inUse && strncmp(g_nodes[i].dev_id, devId, 8) == 0) {
            saathi_copy_str(g_nodes[i].bed_id, 8, bedId);
            memcpy(g_nodes[i].mac, mac, 6);
            g_nodes[i].lastSeq = seq;
            g_nodes[i].lastSeenMs = millis();
            g_nodes[i].rssi = rssi;
            return &g_nodes[i];
        }
        if (!g_nodes[i].inUse && freeSlot == nullptr) {
            freeSlot = &g_nodes[i];
        }
    }
    if (freeSlot) {
        freeSlot->inUse = true;
        saathi_copy_str(freeSlot->dev_id, 8, devId);
        saathi_copy_str(freeSlot->bed_id, 8, bedId);
        memcpy(freeSlot->mac, mac, 6);
        freeSlot->lastSeq = seq;
        freeSlot->lastSeenMs = millis();
        freeSlot->rssi = rssi;
    }
    return freeSlot;
}

static const uint8_t *findNodeMac(const char *devId) {
    for (size_t i = 0; i < MAX_NODES; ++i) {
        if (g_nodes[i].inUse && strncmp(g_nodes[i].dev_id, devId, 8) == 0) {
            return g_nodes[i].mac;
        }
    }
    return g_broadcastMac;
}

static void sendGatewayAck(const char *devId, uint32_t seq, uint8_t ackStage, const char *newBedId) {
    SaathiMsgGatewayAck ack;
    memset(&ack, 0, sizeof(ack));
    ack.msg_type = SAATHI_MSG_GATEWAY_ACK;
    saathi_copy_str(ack.dev_id, sizeof(ack.dev_id), devId);
    ack.seq = seq;
    ack.ack_stage = ackStage;
    saathi_copy_str(ack.new_bed_id, sizeof(ack.new_bed_id), newBedId ? newBedId : "");
    ack.crc16 = saathi_crc16_ccitt((const uint8_t *)&ack, sizeof(ack) - sizeof(ack.crc16));

    const uint8_t *peerMac = findNodeMac(devId);
    ensurePeerRegistered(peerMac);
    esp_err_t err = esp_now_send(peerMac, (const uint8_t *)&ack, sizeof(ack));
    if (err != ESP_OK && peerMac != g_broadcastMac) {
        esp_now_send(g_broadcastMac, (const uint8_t *)&ack, sizeof(ack));
    }
}

static void emitCallJson(const NvsQueueRecord &rec, bool replayed) {
    Serial.printf(
        "{\"event\":\"CALL\",\"dev\":\"%s\",\"seq\":%lu,\"ms\":%lu,\"bed\":\"%s\",\"type\":\"%s\",\"replayed\":%s}\n",
        rec.dev_id,
        (unsigned long)rec.seq,
        (unsigned long)rec.uptime_ms,
        rec.bed_id,
        saathi_req_type_name(rec.req_type),
        replayed ? "true" : "false"
    );
}

static void emitGwAckJson(const NvsQueueRecord &rec) {
    Serial.printf(
        "{\"event\":\"GW_ACK\",\"dev\":\"%s\",\"seq\":%lu,\"ms\":%lu,\"bed\":\"%s\"}\n",
        rec.dev_id,
        (unsigned long)rec.seq,
        (unsigned long)millis(),
        rec.bed_id
    );
}

static int findQueueIndex(const char *devId, uint32_t seq) {
    for (size_t i = 0; i < g_queueCount; ++i) {
        if (strncmp(g_queue[i].dev_id, devId, 8) == 0 && g_queue[i].seq == seq) {
            return (int)i;
        }
    }
    return -1;
}

static size_t countPendingActive() {
    size_t n = 0;
    for (size_t i = 0; i < g_queueCount; ++i) {
        if (g_queue[i].ack_stage < ACK_STAGE_RESOLVED) {
            n += 1;
        }
    }
    return n;
}

static bool hasBuzzingItem() {
    for (size_t i = 0; i < g_queueCount; ++i) {
        if (g_queue[i].ack_stage == ACK_STAGE_DELIVERED_TO_GATEWAY) {
            return true;
        }
    }
    return false;
}

static void removeQueueAt(size_t idx) {
    if (idx >= g_queueCount) return;
    for (size_t i = idx; i + 1 < g_queueCount; ++i) {
        g_queue[i] = g_queue[i + 1];
        g_queueLocalRxMs[i] = g_queueLocalRxMs[i + 1];
    }
    g_queueCount -= 1;
    if (g_selectedIdx >= g_queueCount && g_queueCount > 0) {
        g_selectedIdx = g_queueCount - 1;
    } else if (g_queueCount == 0) {
        g_selectedIdx = 0;
    }
}

static void compactResolvedSynced() {
    for (size_t i = 0; i < g_queueCount; ) {
        if (g_queue[i].ack_stage == ACK_STAGE_RESOLVED && g_queue[i].synced_to_host == 1) {
            removeQueueAt(i);
        } else {
            ++i;
        }
    }
}

static void makeRoomInQueueIfFull() {
    compactResolvedSynced();
    if (g_queueCount < MAX_QUEUE) {
        return;
    }
    // Evict oldest resolved or acknowledged item so newest urgent call is never dropped
    for (size_t i = 0; i < g_queueCount; ++i) {
        if (g_queue[i].ack_stage == ACK_STAGE_RESOLVED) {
            removeQueueAt(i);
            return;
        }
    }
    removeQueueAt(0);
}

static void handleCallPacket(const uint8_t *mac, const SaathiMsgCall &pkt, int8_t rssi) {
    upsertNode(pkt.dev_id, pkt.bed_id, mac, pkt.seq, rssi);

    int existingIdx = findQueueIndex(pkt.dev_id, pkt.seq);
    if (existingIdx >= 0) {
        // Deduplicate on (dev_id, seq): re-send ACK without duplicating queue record
        sendGatewayAck(pkt.dev_id, pkt.seq, g_queue[existingIdx].ack_stage, "");
        return;
    }

    makeRoomInQueueIfFull();

    NvsQueueRecord rec;
    memset(&rec, 0, sizeof(rec));
    saathi_copy_str(rec.dev_id, sizeof(rec.dev_id), pkt.dev_id);
    saathi_copy_str(rec.bed_id, sizeof(rec.bed_id), pkt.bed_id);
    rec.seq = pkt.seq;
    rec.req_type = pkt.req_type;
    rec.uptime_ms = pkt.uptime_ms;
    rec.ack_stage = ACK_STAGE_DELIVERED_TO_GATEWAY;
    rec.synced_to_host = 0;

    size_t insertIdx = g_queueCount;
    g_queue[insertIdx] = rec;
    g_queueLocalRxMs[insertIdx] = millis();
    g_queueCount += 1;

    // Focus newly arrived call if currently idle or viewing a resolved slot
    if (g_queueCount == 1 || g_queue[g_selectedIdx].ack_stage >= ACK_STAGE_RESOLVED) {
        g_selectedIdx = insertIdx;
    }

    saveQueueToNvs();
    sendGatewayAck(rec.dev_id, rec.seq, ACK_STAGE_DELIVERED_TO_GATEWAY, "");

    if (g_usbOnline) {
        emitCallJson(rec, false);
    }
}

static void handleHeartbeatPacket(const uint8_t *mac, const SaathiMsgHeartbeat &hb, int8_t rssi) {
    upsertNode(hb.dev_id, hb.bed_id, mac, hb.seq, rssi);
}

static void enqueueRxFromCallback(const uint8_t *mac, const uint8_t *data, int len, int8_t rssi) {
    if (len <= 0 || len > (int)SAATHI_ESPNOW_MAX_BYTES) {
        return;
    }
    portENTER_CRITICAL_ISR(&g_rxMux);
    size_t nextHead = (g_rxHead + 1) % RX_RING_CAP;
    if (nextHead != g_rxTail) {
        memcpy(g_rxRing[g_rxHead].mac, mac, 6);
        memcpy(g_rxRing[g_rxHead].data, data, (size_t)len);
        g_rxRing[g_rxHead].len = len;
        g_rxRing[g_rxHead].rssi = rssi;
        g_rxHead = nextHead;
    }
    portEXIT_CRITICAL_ISR(&g_rxMux);
}

#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 0, 0)
static void onEspNowRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
    int8_t rssi = (info && info->rx_ctrl) ? (int8_t)info->rx_ctrl->rssi : -54;
    const uint8_t *mac = info ? info->src_addr : g_broadcastMac;
    enqueueRxFromCallback(mac, data, len, rssi);
}
#else
static void onEspNowRecv(const uint8_t *mac, const uint8_t *data, int len) {
    enqueueRxFromCallback(mac ? mac : g_broadcastMac, data, len, -54);
}
#endif

static void drainEspNowRxRing() {
    while (true) {
        RxEspNowPacket pkt;
        bool hasPkt = false;

        portENTER_CRITICAL(&g_rxMux);
        if (g_rxTail != g_rxHead) {
            pkt = g_rxRing[g_rxTail];
            g_rxTail = (g_rxTail + 1) % RX_RING_CAP;
            hasPkt = true;
        }
        portEXIT_CRITICAL(&g_rxMux);

        if (!hasPkt) {
            break;
        }

        ensurePeerRegistered(pkt.mac);
        uint8_t msgType = pkt.data[0];

        if (msgType == SAATHI_MSG_CALL && pkt.len == (int)sizeof(SaathiMsgCall)) {
            SaathiMsgCall callPkt;
            memcpy(&callPkt, pkt.data, sizeof(callPkt));
            uint16_t crc = saathi_crc16_ccitt((const uint8_t *)&callPkt, sizeof(callPkt) - sizeof(callPkt.crc16));
            if (crc == callPkt.crc16) {
                handleCallPacket(pkt.mac, callPkt, pkt.rssi);
            } else {
                g_crcErrors += 1;
            }
        } else if (msgType == SAATHI_MSG_HEARTBEAT && pkt.len == (int)sizeof(SaathiMsgHeartbeat)) {
            SaathiMsgHeartbeat hbPkt;
            memcpy(&hbPkt, pkt.data, sizeof(hbPkt));
            uint16_t crc = saathi_crc16_ccitt((const uint8_t *)&hbPkt, sizeof(hbPkt) - sizeof(hbPkt.crc16));
            if (crc == hbPkt.crc16) {
                handleHeartbeatPacket(pkt.mac, hbPkt, pkt.rssi);
            } else {
                g_crcErrors += 1;
            }
        } else {
            g_crcErrors += 1;
        }
    }
}

static void handlePhysicalAckButton() {
    if (g_queueCount == 0) return;
    if (g_selectedIdx >= g_queueCount) g_selectedIdx = 0;

    NvsQueueRecord &rec = g_queue[g_selectedIdx];
    if (rec.ack_stage >= ACK_STAGE_ACKNOWLEDGED_BY_STAFF) {
        return;
    }

    rec.ack_stage = ACK_STAGE_ACKNOWLEDGED_BY_STAFF;
    saveQueueToNvs();
    if (!hasBuzzingItem()) {
        digitalWrite(PIN_BUZZER, LOW);
    }
    sendGatewayAck(rec.dev_id, rec.seq, ACK_STAGE_ACKNOWLEDGED_BY_STAFF, "");
    emitGwAckJson(rec);
}

static void handlePhysicalNextButton() {
    if (g_queueCount <= 1) return;
    g_selectedIdx = (g_selectedIdx + 1) % g_queueCount;
}

static void pollButtons(uint32_t now) {
    GwButton *btns[2] = {&g_btnAck, &g_btnNext};
    for (int i = 0; i < 2; ++i) {
        GwButton *b = btns[i];
        bool raw = (digitalRead(b->pin) == LOW);
        if (raw != b->lastRawPressed) {
            b->lastRawPressed = raw;
            b->lastEdgeMs = now;
        }
        if ((now - b->lastEdgeMs) >= DEBOUNCE_MS && raw != b->stablePressed) {
            b->stablePressed = raw;
            if (b->stablePressed) {
                if (i == 0) handlePhysicalAckButton();
                else handlePhysicalNextButton();
            }
        }
    }
}

static void replayUnsyncedToHost() {
    for (size_t i = 0; i < g_queueCount; ++i) {
        if (g_queue[i].synced_to_host == 0) {
            emitCallJson(g_queue[i], true);
            if (g_queue[i].ack_stage == ACK_STAGE_ACKNOWLEDGED_BY_STAFF) {
                emitGwAckJson(g_queue[i]);
            }
        }
    }
}

static void processSerialCommand(const char *cmd) {
    uint32_t now = millis();

    if (strcmp(cmd, "HOST_PING") == 0) {
        bool wasOffline = !g_usbOnline;
        g_lastHostPingMs = now;
        g_usbOnline = true;
        if (wasOffline) {
            replayUnsyncedToHost();
        }
        return;
    }

    if (strncmp(cmd, "SYNCED:", 7) == 0) {
        char dev[16] = {0};
        unsigned long seq = 0;
        if (sscanf(cmd + 7, "%15[^:]:%lu", dev, &seq) == 2) {
            int idx = findQueueIndex(dev, (uint32_t)seq);
            if (idx >= 0) {
                g_queue[idx].synced_to_host = 1;
                compactResolvedSynced();
                saveQueueToNvs();
            }
        }
        return;
    }

    if (strncmp(cmd, "ACK:", 4) == 0) {
        char dev[16] = {0};
        unsigned long seq = 0;
        if (sscanf(cmd + 4, "%15[^:]:%lu", dev, &seq) == 2) {
            int idx = findQueueIndex(dev, (uint32_t)seq);
            if (idx >= 0) {
                g_queue[idx].ack_stage = ACK_STAGE_ACKNOWLEDGED_BY_STAFF;
                saveQueueToNvs();
                if (!hasBuzzingItem()) {
                    digitalWrite(PIN_BUZZER, LOW);
                }
            }
            sendGatewayAck(dev, (uint32_t)seq, ACK_STAGE_ACKNOWLEDGED_BY_STAFF, "");
        }
        return;
    }

    if (strncmp(cmd, "RESOLVE:", 8) == 0) {
        char dev[16] = {0};
        unsigned long seq = 0;
        if (sscanf(cmd + 8, "%15[^:]:%lu", dev, &seq) == 2) {
            int idx = findQueueIndex(dev, (uint32_t)seq);
            if (idx >= 0) {
                g_queue[idx].ack_stage = ACK_STAGE_RESOLVED;
                g_queue[idx].synced_to_host = 1;
                compactResolvedSynced();
                saveQueueToNvs();
                if (!hasBuzzingItem()) {
                    digitalWrite(PIN_BUZZER, LOW);
                }
            }
            sendGatewayAck(dev, (uint32_t)seq, ACK_STAGE_RESOLVED, "");
        }
        return;
    }

    if (strncmp(cmd, "REBIND:", 7) == 0) {
        char dev[16] = {0};
        char newBed[16] = {0};
        if (sscanf(cmd + 7, "%15[^:]:%15s", dev, newBed) == 2) {
            uint32_t targetSeq = 0;
            for (size_t i = 0; i < MAX_NODES; ++i) {
                if (g_nodes[i].inUse && strncmp(g_nodes[i].dev_id, dev, 8) == 0) {
                    saathi_copy_str(g_nodes[i].bed_id, 8, newBed);
                    targetSeq = g_nodes[i].lastSeq;
                    break;
                }
            }
            sendGatewayAck(dev, targetSeq, ACK_STAGE_RESOLVED, newBed);
        }
    }
}

static void pollSerialCommands() {
    while (Serial.available() > 0) {
        char c = (char)Serial.read();
        if (c == '\r') continue;
        if (c == '\n') {
            if (g_serialPos > 0) {
                g_serialLine[g_serialPos] = '\0';
                processSerialCommand(g_serialLine);
                g_serialPos = 0;
            }
        } else if (g_serialPos < sizeof(g_serialLine) - 1) {
            g_serialLine[g_serialPos++] = c;
        }
    }
}

static void renderOled(uint32_t now) {
    if (!g_oledReady) return;

    size_t nodesOnline = 0;
    for (size_t i = 0; i < MAX_NODES; ++i) {
        if (g_nodes[i].inUse && (now - g_nodes[i].lastSeenMs) <= NODE_TIMEOUT_MS) {
            nodesOnline += 1;
        }
    }

    size_t pendingActive = countPendingActive();

    g_display.clearDisplay();
    g_display.setTextColor(SSD1306_WHITE);

    // Header (y=0..11)
    g_display.setTextSize(1);
    g_display.setCursor(0, 1);
    g_display.printf(
        "GW-01 RF:%s USB:%s",
        nodesOnline > 0 ? "OK" : "--",
        g_usbOnline ? "OK" : "OFF"
    );
    g_display.setCursor(100, 1);
    g_display.printf("Q:%u", (unsigned)pendingActive);
    g_display.drawFastHLine(0, 12, OLED_W, SSD1306_WHITE);

    // Body (y=14..52)
    if (g_queueCount == 0) {
        g_display.setTextSize(1);
        g_display.setCursor(10, 24);
        g_display.print("WARD 2 MONITORING");
        g_display.setCursor(10, 38);
        g_display.printf("NODES ONLINE: %u", (unsigned)nodesOnline);
    } else {
        if (g_selectedIdx >= g_queueCount) g_selectedIdx = 0;
        const NvsQueueRecord &rec = g_queue[g_selectedIdx];
        uint32_t elapsedSec = (now - g_queueLocalRxMs[g_selectedIdx]) / 1000;

        g_display.setTextSize(1);
        g_display.setCursor(0, 16);
        g_display.printf("BED %s | %s", rec.bed_id, saathi_req_short_label(rec.req_type));

        g_display.setCursor(0, 29);
        if (rec.ack_stage == ACK_STAGE_DELIVERED_TO_GATEWAY) {
            g_display.print("[NEW - BUZZING]");
        } else if (rec.ack_stage == ACK_STAGE_ACKNOWLEDGED_BY_STAFF) {
            g_display.print("[ACKED]");
        } else {
            g_display.print("[RESOLVED]");
        }

        g_display.setCursor(0, 41);
        g_display.printf("ELAPSED: %lus", (unsigned long)elapsedSec);
        g_display.setCursor(98, 41);
        g_display.printf("%u/%u", (unsigned)(g_selectedIdx + 1), (unsigned)g_queueCount);
    }

    // Footer (y=54..63)
    g_display.drawFastHLine(0, 53, OLED_W, SSD1306_WHITE);
    g_display.setTextSize(1);
    g_display.setCursor(0, 55);
    g_display.print("BTN19:ACK   BTN23:NEXT");

    g_display.display();
}

static void emitGatewayHeartbeat(uint32_t now) {
    size_t nodesOnline = 0;
    int8_t bestRssi = -99;
    for (size_t i = 0; i < MAX_NODES; ++i) {
        if (g_nodes[i].inUse && (now - g_nodes[i].lastSeenMs) <= NODE_TIMEOUT_MS) {
            nodesOnline += 1;
            if (g_nodes[i].rssi > bestRssi) {
                bestRssi = g_nodes[i].rssi;
            }
        }
    }
    if (nodesOnline == 0) bestRssi = 0;

    Serial.printf(
        "{\"event\":\"GW_HB\",\"dev\":\"GW_01\",\"uptime_ms\":%lu,\"queue_len\":%u,\"nodes_online\":%u,\"rssi\":%d,\"crc_err\":%lu}\n",
        (unsigned long)now,
        (unsigned)countPendingActive(),
        (unsigned)nodesOnline,
        (int)bestRssi,
        (unsigned long)g_crcErrors
    );
}

void setup() {
    Serial.begin(115200);
    delay(100);

    pinMode(PIN_BUZZER, OUTPUT);
    digitalWrite(PIN_BUZZER, LOW);

    pinMode(PIN_BTN_ACK, INPUT_PULLUP);
    pinMode(PIN_BTN_NEXT, INPUT_PULLUP);
    g_btnAck.stablePressed  = (digitalRead(PIN_BTN_ACK) == LOW);
    g_btnAck.lastRawPressed = g_btnAck.stablePressed;
    g_btnNext.stablePressed  = (digitalRead(PIN_BTN_NEXT) == LOW);
    g_btnNext.lastRawPressed = g_btnNext.stablePressed;

    Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
    if (g_display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) {
        g_oledReady = true;
        g_display.clearDisplay();
        g_display.display();
    }

    g_prefs.begin("saathi_gw", false);
    loadQueueFromNvs();

    WiFi.mode(WIFI_STA);
    WiFi.disconnect(false, true);
    esp_wifi_set_channel(1, WIFI_SECOND_CHAN_NONE);

    if (esp_now_init() == ESP_OK) {
        esp_now_register_recv_cb(onEspNowRecv);
        ensurePeerRegistered(g_broadcastMac);
    }

    uint32_t now = millis();
    g_lastHostPingMs = 0;
    g_usbOnline = false;
    g_lastGwHbMs = now;
    g_lastReplayMs = now;
    g_lastOledMs = 0;
}

void loop() {
    uint32_t now = millis();

    // 1. Drain incoming ESP-NOW packets
    drainEspNowRxRing();

    // 2. Poll physical ACK (GPIO 19) & NEXT (GPIO 23) buttons
    pollButtons(now);

    // 3. Parse inbound USB Serial commands from FastAPI server
    pollSerialCommands();

    // 4. Supervise HOST_PING timeout (3000ms -> USB:OFF)
    if (g_usbOnline && (now - g_lastHostPingMs) > HOST_TIMEOUT_MS) {
        g_usbOnline = false;
    }

    // 5. Periodic sweep for unsynced NVS records while USB host is online
    if (g_usbOnline && (now - g_lastReplayMs) >= REPLAY_SWEEP_MS) {
        g_lastReplayMs = now;
        replayUnsyncedToHost();
    }

    // 6. Buzzer pulse (200ms ON every 1200ms) while any item has ack_stage == 1
    if (hasBuzzingItem()) {
        bool buzzOn = (now % BUZZER_PERIOD_MS) < BUZZER_ON_MS;
        digitalWrite(PIN_BUZZER, buzzOn ? HIGH : LOW);
    } else {
        digitalWrite(PIN_BUZZER, LOW);
    }

    // 7. Refresh 128x64 SSD1306 OLED UI
    if ((now - g_lastOledMs) >= OLED_REFRESH_MS) {
        g_lastOledMs = now;
        renderOled(now);
    }

    // 8. Emit GW_HB telemetry every 2000ms
    if ((now - g_lastGwHbMs) >= GW_HB_INTERVAL_MS) {
        g_lastGwHbMs = now;
        emitGatewayHeartbeat(now);
    }
}
