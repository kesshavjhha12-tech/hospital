#include <Arduino.h>
#include <Preferences.h>
#include <WiFi.h>
#include <esp_idf_version.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include "saathi_protocol.h"

// Replace with Ward Gateway STA MAC from print_mac; broadcast fallback works immediately
#define GATEWAY_MAC {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF}

static const char *DEVICE_ID = "PC_01";
static const char *DEFAULT_BED_ID = "102";

// Hardware Pins (ESP32 DevKit)
static const uint8_t PIN_BTN_NURSE      = 13;
static const uint8_t PIN_BTN_WATER      = 14;
static const uint8_t PIN_BTN_BATHROOM   = 27;
static const uint8_t PIN_BTN_POSITION   = 26;
static const uint8_t PIN_BTN_DISCOMFORT = 25;

static const uint8_t PIN_LED_AMBER      = 32; // DELIVERED double-blink
static const uint8_t PIN_LED_GREEN      = 33; // ACKNOWLEDGED solid ON
static const uint8_t PIN_LED_RED        = 15; // Fault rapid blink
static const uint8_t PIN_HAPTIC         = 4;  // 100ms pulse on press

static const uint32_t DEBOUNCE_MS       = 40;
static const uint32_t RETRY_INTERVAL_MS = 250;
static const uint8_t  MAX_RETRIES       = 8;
static const uint32_t HEARTBEAT_MS      = 2000;
static const uint32_t HAPTIC_PULSE_MS   = 100;

struct ButtonChannel {
    uint8_t  pin;
    uint8_t  reqType;
    bool     stablePressed;
    bool     lastRawPressed;
    uint32_t lastEdgeMs;
};

static ButtonChannel g_buttons[] = {
    {PIN_BTN_NURSE,      REQ_DIRECT_NURSE_CALL, false, false, 0},
    {PIN_BTN_WATER,      REQ_WATER,             false, false, 0},
    {PIN_BTN_BATHROOM,   REQ_BATHROOM,          false, false, 0},
    {PIN_BTN_POSITION,   REQ_POSITION,          false, false, 0},
    {PIN_BTN_DISCOMFORT, REQ_DISCOMFORT,        false, false, 0},
};
static const size_t NUM_BUTTONS = sizeof(g_buttons) / sizeof(g_buttons[0]);

static Preferences g_prefs;
static uint32_t g_seq = 0;
static char g_bedId[8] = "102";
static uint8_t g_gatewayMac[6] = GATEWAY_MAC;
static const uint8_t g_broadcastMac[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

// Active outbound call state (bounded retry + heartbeat recovery)
static bool g_hasPendingCall = false;
static SaathiMsgCall g_pendingCall;
static uint8_t g_retryCount = 0;
static uint32_t g_lastRetryMs = 0;
static bool g_retryExhausted = false;
static bool g_heldForHeartbeat = false;

// Current visual stage from Gateway ACKs (0=idle, 1=DELIVERED, 2=ACKNOWLEDGED, 3=RESOLVED)
static uint8_t g_ackStage = 0;
static uint32_t g_activeCallSeq = 0;
static uint32_t g_amberCycleStartMs = 0;
static uint32_t g_hapticOffAtMs = 0;
static uint32_t g_lastHeartbeatMs = 0;

// Thread-safe RX mailbox from Wi-Fi task to loop()
static portMUX_TYPE g_rxMux = portMUX_INITIALIZER_UNLOCKED;
static volatile bool g_rxAckReady = false;
static SaathiMsgGatewayAck g_rxAckCopy;

static void registerPeer(const uint8_t *mac) {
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

static bool sendCallPacket(const SaathiMsgCall &pkt) {
    esp_err_t err = esp_now_send(g_gatewayMac, (const uint8_t *)&pkt, sizeof(pkt));
    if (err != ESP_OK && memcmp(g_gatewayMac, g_broadcastMac, 6) != 0) {
        err = esp_now_send(g_broadcastMac, (const uint8_t *)&pkt, sizeof(pkt));
    }
    return err == ESP_OK;
}

static void sendHeartbeatPacket() {
    SaathiMsgHeartbeat hb;
    memset(&hb, 0, sizeof(hb));
    hb.msg_type = SAATHI_MSG_HEARTBEAT;
    saathi_copy_str(hb.dev_id, sizeof(hb.dev_id), DEVICE_ID);
    saathi_copy_str(hb.bed_id, sizeof(hb.bed_id), g_bedId);
    hb.seq = g_seq;
    hb.battery_pct = 92; // Regulated LiFePO4 / USB sense baseline
    hb.uptime_ms = millis();
    hb.crc16 = saathi_crc16_ccitt((const uint8_t *)&hb, sizeof(hb) - sizeof(hb.crc16));

    esp_err_t err = esp_now_send(g_gatewayMac, (const uint8_t *)&hb, sizeof(hb));
    if (err != ESP_OK && memcmp(g_gatewayMac, g_broadcastMac, 6) != 0) {
        esp_now_send(g_broadcastMac, (const uint8_t *)&hb, sizeof(hb));
    }
}

static void handleIncomingBytes(const uint8_t *data, int len) {
    if (len != (int)sizeof(SaathiMsgGatewayAck)) {
        return;
    }
    if (data[0] != SAATHI_MSG_GATEWAY_ACK) {
        return;
    }
    SaathiMsgGatewayAck ack;
    memcpy(&ack, data, sizeof(ack));
    uint16_t expectedCrc = saathi_crc16_ccitt(
        (const uint8_t *)&ack, sizeof(ack) - sizeof(ack.crc16)
    );
    if (ack.crc16 != expectedCrc) {
        return;
    }
    if (strncmp(ack.dev_id, DEVICE_ID, sizeof(ack.dev_id)) != 0) {
        return;
    }

    portENTER_CRITICAL_ISR(&g_rxMux);
    memcpy(&g_rxAckCopy, &ack, sizeof(ack));
    g_rxAckReady = true;
    portEXIT_CRITICAL_ISR(&g_rxMux);
}

#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 0, 0)
static void onEspNowRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
    (void)info;
    handleIncomingBytes(data, len);
}
#else
static void onEspNowRecv(const uint8_t *mac, const uint8_t *data, int len) {
    (void)mac;
    handleIncomingBytes(data, len);
}
#endif

static void triggerNewCall(uint8_t reqType) {
    uint32_t now = millis();

    g_seq += 1;
    g_prefs.putUInt("seq", g_seq);

    memset(&g_pendingCall, 0, sizeof(g_pendingCall));
    g_pendingCall.msg_type = SAATHI_MSG_CALL;
    saathi_copy_str(g_pendingCall.dev_id, sizeof(g_pendingCall.dev_id), DEVICE_ID);
    saathi_copy_str(g_pendingCall.bed_id, sizeof(g_pendingCall.bed_id), g_bedId);
    g_pendingCall.seq = g_seq;
    g_pendingCall.req_type = reqType;
    g_pendingCall.uptime_ms = now;
    g_pendingCall.crc16 = saathi_crc16_ccitt(
        (const uint8_t *)&g_pendingCall,
        sizeof(g_pendingCall) - sizeof(g_pendingCall.crc16)
    );

    g_hasPendingCall = true;
    g_heldForHeartbeat = false;
    g_retryExhausted = false;
    g_retryCount = 1;
    g_lastRetryMs = now;
    g_activeCallSeq = g_seq;
    g_ackStage = 0;

    // 100ms tactile haptic pulse on press
    digitalWrite(PIN_HAPTIC, HIGH);
    g_hapticOffAtMs = now + HAPTIC_PULSE_MS;

    sendCallPacket(g_pendingCall);
    Serial.printf(
        "[PC_01] TX CALL seq=%lu bed=%s type=%s\n",
        (unsigned long)g_pendingCall.seq,
        g_pendingCall.bed_id,
        saathi_req_type_name(g_pendingCall.req_type)
    );
}

static void processRxAckIfAvailable() {
    SaathiMsgGatewayAck ack;
    bool hasAck = false;

    portENTER_CRITICAL(&g_rxMux);
    if (g_rxAckReady) {
        memcpy(&ack, &g_rxAckCopy, sizeof(ack));
        g_rxAckReady = false;
        hasAck = true;
    }
    portEXIT_CRITICAL(&g_rxMux);

    if (!hasAck) {
        return;
    }

    // Apply NVS bed_id update if gateway delivered a non-empty new_bed_id
    if (ack.new_bed_id[0] != '\0' && strncmp(ack.new_bed_id, g_bedId, sizeof(g_bedId)) != 0) {
        saathi_copy_str(g_bedId, sizeof(g_bedId), ack.new_bed_id);
        g_prefs.putString("bed_id", g_bedId);
        Serial.printf("[PC_01] REBOUND bed_id -> %s (NVS persisted)\n", g_bedId);
    }

    // Delivery receipt clears bounded retry state
    if (g_hasPendingCall && ack.seq == g_pendingCall.seq && ack.ack_stage >= ACK_STAGE_DELIVERED_TO_GATEWAY) {
        g_hasPendingCall = false;
        g_heldForHeartbeat = false;
        g_retryExhausted = false;
        digitalWrite(PIN_LED_RED, LOW);
    }

    // Update LED stage for active or latest sequence
    if (ack.seq >= g_activeCallSeq || g_activeCallSeq == 0) {
        g_activeCallSeq = ack.seq;
        g_ackStage = ack.ack_stage;
        if (ack.ack_stage == ACK_STAGE_DELIVERED_TO_GATEWAY) {
            g_amberCycleStartMs = millis();
        }
    }

    Serial.printf(
        "[PC_01] RX GW_ACK seq=%lu stage=%u new_bed=%s\n",
        (unsigned long)ack.seq,
        (unsigned)ack.ack_stage,
        ack.new_bed_id[0] ? ack.new_bed_id : "-"
    );
}

static void updateLedsAndHaptic(uint32_t now) {
    if (g_hapticOffAtMs != 0 && (int32_t)(now - g_hapticOffAtMs) >= 0) {
        digitalWrite(PIN_HAPTIC, LOW);
        g_hapticOffAtMs = 0;
    }

    // Amber LED (GPIO 32): double-blink confirmation while DELIVERED (ack_stage == 1)
    if (g_ackStage == ACK_STAGE_DELIVERED_TO_GATEWAY) {
        uint32_t phase = (now - g_amberCycleStartMs) % 1400;
        bool amberOn = (phase < 100) || (phase >= 200 && phase < 300);
        digitalWrite(PIN_LED_AMBER, amberOn ? HIGH : LOW);
    } else {
        digitalWrite(PIN_LED_AMBER, LOW);
    }

    // Green LED (GPIO 33): solid ON while ACKNOWLEDGED (ack_stage == 2), OFF on RESOLVED (3)
    digitalWrite(PIN_LED_GREEN, g_ackStage == ACK_STAGE_ACKNOWLEDGED_BY_STAFF ? HIGH : LOW);

    // Red Fault LED (GPIO 15): rapid blink when bounded retries failed
    if (g_retryExhausted) {
        bool redOn = ((now / 100) % 2) == 0;
        digitalWrite(PIN_LED_RED, redOn ? HIGH : LOW);
    } else {
        digitalWrite(PIN_LED_RED, LOW);
    }
}

void setup() {
    Serial.begin(115200);
    delay(100);

    for (size_t i = 0; i < NUM_BUTTONS; ++i) {
        pinMode(g_buttons[i].pin, INPUT_PULLUP);
        bool pressed = (digitalRead(g_buttons[i].pin) == LOW);
        g_buttons[i].stablePressed = pressed;
        g_buttons[i].lastRawPressed = pressed;
        g_buttons[i].lastEdgeMs = millis();
    }

    pinMode(PIN_LED_AMBER, OUTPUT);
    pinMode(PIN_LED_GREEN, OUTPUT);
    pinMode(PIN_LED_RED, OUTPUT);
    pinMode(PIN_HAPTIC, OUTPUT);
    digitalWrite(PIN_LED_AMBER, LOW);
    digitalWrite(PIN_LED_GREEN, LOW);
    digitalWrite(PIN_LED_RED, LOW);
    digitalWrite(PIN_HAPTIC, LOW);

    // Load monotonic seq & bed_id from ESP32 NVS
    g_prefs.begin("saathi_pc", false);
    g_seq = g_prefs.getUInt("seq", 0);
    String savedBed = g_prefs.getString("bed_id", DEFAULT_BED_ID);
    saathi_copy_str(g_bedId, sizeof(g_bedId), savedBed.c_str());

    WiFi.mode(WIFI_STA);
    WiFi.disconnect(false, true);
    esp_wifi_set_channel(1, WIFI_SECOND_CHAN_NONE);

    if (esp_now_init() != ESP_OK) {
        Serial.println("[PC_01] ESP-NOW init failed");
        digitalWrite(PIN_LED_RED, HIGH);
        return;
    }

    esp_now_register_recv_cb(onEspNowRecv);
    registerPeer(g_gatewayMac);
    registerPeer(g_broadcastMac);

    g_lastHeartbeatMs = millis();
    Serial.printf("[PC_01] Booted seq=%lu bed=%s\n", (unsigned long)g_seq, g_bedId);
}

void loop() {
    uint32_t now = millis();

    // 1. Poll 5 debounced assistive buttons (40ms debounce)
    for (size_t i = 0; i < NUM_BUTTONS; ++i) {
        ButtonChannel &btn = g_buttons[i];
        bool rawPressed = (digitalRead(btn.pin) == LOW);
        if (rawPressed != btn.lastRawPressed) {
            btn.lastRawPressed = rawPressed;
            btn.lastEdgeMs = now;
        }
        if ((now - btn.lastEdgeMs) >= DEBOUNCE_MS && rawPressed != btn.stablePressed) {
            btn.stablePressed = rawPressed;
            if (btn.stablePressed) {
                triggerNewCall(btn.reqType);
            }
        }
    }

    // 2. Process incoming MSG_GATEWAY_ACK packets
    processRxAckIfAvailable();

    // 3. Bounded retransmit (250ms up to 8 attempts) until ack_stage=1 arrives
    if (g_hasPendingCall && !g_heldForHeartbeat && (now - g_lastRetryMs) >= RETRY_INTERVAL_MS) {
        if (g_retryCount < MAX_RETRIES) {
            g_retryCount += 1;
            g_lastRetryMs = now;
            sendCallPacket(g_pendingCall);
            Serial.printf(
                "[PC_01] Retry %u/%u seq=%lu\n",
                (unsigned)g_retryCount,
                (unsigned)MAX_RETRIES,
                (unsigned long)g_pendingCall.seq
            );
        } else {
            g_retryExhausted = true;
            g_heldForHeartbeat = true;
            Serial.printf(
                "[PC_01] Retries exhausted for seq=%lu; holding for heartbeat cycle\n",
                (unsigned long)g_pendingCall.seq
            );
        }
    }

    // 4. Periodic 2000ms heartbeat (+ retry of held packet if exhausted earlier)
    if ((now - g_lastHeartbeatMs) >= HEARTBEAT_MS) {
        g_lastHeartbeatMs = now;
        sendHeartbeatPacket();
        if (g_hasPendingCall && g_heldForHeartbeat) {
            sendCallPacket(g_pendingCall);
        }
    }

    // 5. Update LED indicators & haptic pulse
    updateLedsAndHaptic(now);
}
