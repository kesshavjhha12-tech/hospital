# SAATHI Stage Demo & Hardware Runbook (CODERED 2026)

## 1. Five-Step ESP32 Flashing Commands (PlatformIO)

Run from `/firmware`:

```bash
# Step 1: Flash MAC discovery sketch on Ward Gateway ESP32
pio run -e print_mac -t upload && pio device monitor -b 115200

# Step 2: Copy printed STA MAC into GATEWAY_MAC in firmware/patient_controller/main.cpp
# Example: #define GATEWAY_MAC {0x24, 0x6F, 0x28, 0xAA, 0xBB, 0xCC}

# Step 3: Flash CareBridge Adaptive Patient Controller (Device 1)
pio run -e patient_controller -t upload

# Step 4: Flash Local Ward Gateway with 128x64 SSD1306 OLED (Device 2)
pio run -e ward_gateway -t upload

# Step 5: Keep Ward Gateway connected via USB to host running SAATHI Server (115200 baud)
```

---

## 2. Projector & Stage Pre-Flight Checks

1. Launch production mode (`.\start_saathi.ps1 -Prod` on Windows or `./start_saathi.sh --prod` on Linux).
2. Open `http://localhost:3000` in Chrome/Edge at `1920x1080` or `1280x720` (zero horizontal scroll; press `D` if 28px compact density is desired for 1080p projectors).
3. Click **Enable sound** in the top bar once to unlock the Web Audio `AudioContext` for two-tone `CRIT` chimes.
4. Confirm bottom bar shows `WS UP`, `clock +... ms` within ±2s, and `OK · chain intact`.
5. Press `Ctrl+Shift+D` to verify the discreet **Stage Demo Runner** opens cleanly, run **1. Reset Stage (Relative now())**, then press `Esc` / close the drawer before presenters take the stage.

---

## 3. Four-Minute Live Stage Choreography

| Time | Action | Expected System Response |
| :--- | :--- | :--- |
| **0:00 – 0:45** | Open **1 Appointments (`OneVisit`)**; press `Ctrl+Shift+D` -> **4a / 4b / 4c** (or Doctor Delay / Lab Ready / Waitlist Sniper). | Doctor EWMA lane shifts relative to server `now-line`; Smart Leave-Home window updates; Waitlist Sniper atomically fills cancelled slot; 3D visor shows `REPLAN: moved/total`. |
| **0:45 – 1:45** | Switch to **2 Assistance (`CareBridge`)** (`Key 2`). Press physical **Water** button on Bed 102 (`GPIO 14`) or click **2. Bed 102 Fasting Water** in Demo Drawer. | `PC_01` double-blinks Amber LED (`GPIO 32`). Gateway OLED shows `BED 102 | WATER [NEW - BUZZING]`. Console highlights `CRIT` + `NURSE NPO` (`FASTING_RESTRICTION_ACTIVE`), live 1Hz `mm:ss` SLA timer ticks, and 3D Spatial Twin fires spark `Bed 102 -> Gateway -> Backend`. |
| **1:45 – 2:25** | Press physical **ACK** (`GPIO 19`) on Ward Gateway (or **3. Gateway Physical ACK**). | Gateway buzzer silences, `PC_01` Green LED (`GPIO 33`) turns solid ON, console marks `ACKNOWLEDGED` with `ack_origin = gateway button`. Press `R` on console to complete `RESOLVED`. |
| **2:25 – 3:15** | Click **VOICE** chip in top bar -> click **Urgent Chest Pain Bypass** (or speak in HI/KN/TE). Arm **Cloud AI** (`Ctrl+Shift+K`, hold 600ms) to trigger `KILL_AI_OFFLINE`. | Layer-2 gate bypasses LLM with zero medical advice (`URGENT_HUMAN_BYPASS`). In Kill-AI mode, 3D visor displays `Local mode · cloud AI off` with open `CRIT` alert underneath while local CareBridge remains operational. |
| **3:15 – 4:00** | Switch to **3 Devices (`Key 3`)**. Trigger **7a. Disconnect USB & Buffer 2**, then **7b. Reconnect USB & Flush Late**, then **8. Verify Audit Hash Chain**. | Link chips show `USB DOWN` / `ESP-NOW DEGRADED`; reconnect flushes queued requests tagged `received_late`; virtualized audit log verifies `chain intact` across gap-free `seq`. |
