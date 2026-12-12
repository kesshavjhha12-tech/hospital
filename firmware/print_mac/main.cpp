#include <Arduino.h>
#include <WiFi.h>

void setup() {
    Serial.begin(115200);
    delay(200);
    WiFi.mode(WIFI_STA);
    WiFi.disconnect(false, true);
}

void loop() {
    uint8_t mac[6];
    WiFi.macAddress(mac);
    Serial.printf(
        "ESP32 STA MAC: %02X:%02X:%02X:%02X:%02X:%02X | Array: {0x%02X, 0x%02X, 0x%02X, 0x%02X, 0x%02X, 0x%02X}\n",
        mac[0], mac[1], mac[2], mac[3], mac[4], mac[5],
        mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]
    );
    delay(2000);
}
