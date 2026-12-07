// AirRaiKorDee Node 1 firmware - ESP32-S3 <-> Jetson uart_bridge (JSON lines over USB, 115200)
// Contract: docs/protocol.md + gateway/bridge/uart_bridge.py
//
// Arduino IDE: Board "ESP32S3 Dev Module", PSRAM "OPI PSRAM", USB CDC On Boot "Enabled" (cable in the "USB" port)
// Libraries (Library Manager): ArduinoJson (v7), ESP32Servo 3.0.8 (NOT 3.2.x: with it the board sends nothing over USB)
// Wake word: Edge Impulse library "hello_inferencing" (zip from the EI project). ENABLE_WAKE 0 drops it.
//
// Node 1 -> Jetson, one JSON object per line:
//   telemetry every 1 s : {"node_id":"node1","seq":N,"ts":<unix s>,"pm1","pm25","pm10","fan_rpm","fan_pct",
//                          "pan_deg","tilt_deg","button","batt_temp_c"}
//   events              : {"node_id":"node1","seq":N,"ts":..,"type":"stop_pressed"|"servo_timeout"|"wake"}
//   ack                 : {"ack":<seq of the command>}            (within a few ms)
//   diag (on request)   : {"type":"diag","heap_free":..,"heap_min":..,"tasks":[...],"wake":{...}}  (no seq, no ack)
// Jetson -> Node 1:
//   {"cmd":"hb","ts":..}                    heartbeat every 0.5 s, no ack; also sets our clock
//   {"seq":N,"cmd":"fan","pct":0..100}
//   {"seq":N,"cmd":"aim","pan_deg":..,"tilt_deg":..}   pan 0 = front (+ right), tilt 0 = middle, +-20 (servo 90..130)
//   {"seq":N,"cmd":"survey_step","pan_deg":..}
//   {"seq":N,"cmd":"stop"}                  fan off, head and louver hold
//   {"cmd":"diag"}                          stack high-water marks + heap, one JSON line (bench/report only)
// Safety: no line from the Jetson for 2 s -> head stops (event servo_timeout). Stop button -> everything stops,
// commands are ignored while it is held (they are still ACKed so the bridge does not resend). "stop" always works.
// Head: no limit switch yet -> power on with the head facing FRONT (pan 0). Range +-PAN_LIMIT.
//
// ===================================== FreeRTOS design (E1, E2) =====================================
// Tasks (stack = bytes; "min free" = stack high-water mark from {"cmd":"diag"} after a full bench test, 4 Dec 2026,
// all >= 60 % free, target was >= 25 %. Heap: 280 kB free, 273 kB minimum, with the wake model running):
// | Task          | Core | Prio | Trigger / period                         | Stack | Job                                    |
// |---------------|------|------|------------------------------------------|-------|----------------------------------------|
// | stopTask      | 1    | 5    | stopSem from the button ISR; 20 ms poll   | 3072  | debounce, buttonDown, STOP to queue    |  free 2292 (74 %)
// |               |      |      | only while held (release detection)       |       | front, event "stop_pressed"            |
// | motorTask     | 1    | 4    | vTaskDelayUntil STEP_PERIOD_MS when moving| 2048  | one stepper step toward the target;    |  free 1248 (60 %)
// |               |      |      | 10 ms idle poll                           |       | coils off when it arrives              |
// | rxTask        | 1    | 3    | 2 ms poll of the USB serial RX            | 4096  | parse JSON, ack, duplicate-seq skip,   |  free 2576 (62 %)
// |               |      |      |                                           |       | hb clock sync, push Cmd to cmdQueue    |
// | actuatorTask  | 1    | 3    | blocks on cmdQueue                        | 3072  | ONLY caller of setFan / setTilt /      |  free 2280 (74 %)
// |               |      |      |                                           |       | setPanTarget / holdHead / haltAll      |
// | sensorTask    | 1    | 2    | 5 ms poll                                 | 3072  | PMS5003 frames, fan RPM, 2 s watchdog  |  free 1856 (60 %)
// | telemetryTask | 1    | 1    | vTaskDelayUntil 1000 ms (no drift)        | 4096  | build + send telemetry                 |  free 2760 (67 %)
// | irTask        | 1    | 5    | blocks on irQueue from the IR ISR         | 3072  | remote power key: toggle powerOff,     |
// |               |      |      |                                           |       | STOP to queue front, power_off/_on evt |
// | micTask       | 0    | 4    | blocks in i2s.readBytes (DMA)             | 3072  | INMP441 -> 250 ms slices, double buffer|  free 2144 (69 %)
// | wakeTask      | 0    | 1    | ulTaskNotifyTake from micTask             | 8192  | Edge Impulse model (E7), event "wake"  |  free 6104 (74 %)
// Arduino loopTask is deleted in loop(). Core 0 = audio + model only, core 1 = control, so a slow inference never
// delays a step pulse, an ack or the stop button.
//
// Sync objects:
// | Object        | Type                         | Why                                                         |
// |---------------|------------------------------|-------------------------------------------------------------|
// | cmdQueue      | queue, 8 x Cmd               | rx parses + acks fast, actuator applies; one owner for the  |
// |               |                              | actuators, no races between rx / stop / watchdog. STOP and  |
// |               |                              | HOLD go to the FRONT (xQueueSendToFront) so they overtake    |
// |               |                              | queued moves.                                               |
// | txMutex       | mutex                        | 6 tasks write Serial: one whole JSON line at a time; seq and |
// |               |                              | ts are filled while holding it, so seq on the wire is always |
// |               |                              | increasing                                                  |
// | stopSem       | binary semaphore             | button ISR -> stopTask (ISR does nothing else, E2)          |
// | irQueue       | queue, 4 x uint32_t          | IR ISR -> irTask: one complete, checked NEC code (E2)       |
// | stateMux      | spinlock (critical section)  | panSteps / panTargetSteps: motorTask vs actuatorTask        |
// | sensMux       | spinlock                     | pm1/pm25/pm10/pmsLastMs/fanRpm published as ONE struct, so  |
// |               |                              | telemetry never reads half-updated values                   |
// | clockMux      | spinlock                     | tsOffset is a 64-bit double: no torn read while hb writes it |
// | (tach)        | none: PCNT hardware counter   | fan tach counted in hardware, sensorTask reads + clears      |
// | wake notify   | direct-to-task notification  | micTask -> wakeTask "a slice is ready" (cheapest signal)    |
// ISRs (IRAM_ATTR): onStopISR (PIN_STOP FALLING -> give stopSem + yield), onIrISR (PIN_IR FALLING: NEC decoder from the
// time between falling edges, a full 32-bit code -> irQueue + yield), fan tach counted by PCNT hardware (glitch filter), no ISR.
// =====================================================================================================
//
// Test without the Jetson: Serial Monitor 115200, "Newline", paste lines such as
//   {"cmd":"hb","ts":1763330000}
//   {"seq":1,"cmd":"fan","pct":50}
//   {"seq":2,"cmd":"aim","pan_deg":30,"tilt_deg":10}
// (the head stops again 2 s after your last line - that is the watchdog working)
#include <ArduinoJson.h>
#include <ESP32Servo.h>
#include <OneWire.h>
#include <driver/pulse_cnt.h>
#include <esp_system.h>
#include <soc/gpio_reg.h>
#include <DallasTemperature.h>

#define ENABLE_WAKE 1              // 1 = wake-word model on core 0 (I2S pins 16/17/18)

#if ENABLE_WAKE
#include <hello_inferencing.h>
#include <ESP_I2S.h>
#include <mbedtls/base64.h>
#endif

// ---------- pins (agreed table) ----------
const int STEP_PINS[4] = {7, 5, 4, 6};   // IN1..IN4 (IN2/IN3 swapped to match the wiring, tested 24 Nov)
const int PIN_STOP = 3;            // button to GND
const int PIN_SERVO = 8;
const int PMS_RX = 9, PMS_TX = 46; // PMS TX -> 9
const int PIN_BATT_DS = 10;         // battery DS18B20 DATA, 4.7k to 3V3 (replaced the NTC, 5 Dec 2026)
const int FAN_PWM = 11, FAN_TACH = 12, PIN_RELAY = 13;
const int PIN_IR = 14;              // HW-477 IR receiver OUT (VCC 3V3!), 17-key NEC remote (5 Dec 2026)
const uint8_t IR_POWER_KEY = 0x16;  // "*" on the remote: power off / on (NEC command byte)
const int MIC_SCK = 16, MIC_WS = 17, MIC_SD = 18;   // INMP441, L/R -> GND

// ---------- settings ----------
const char *NODE_ID = "node1";
const bool RELAY_ACTIVE_HIGH = true;
const float STEPS_PER_HEAD_DEG = 2037.8864f * (89.0f / 12.0f) / 360.0f;   // ~42 full steps per head degree
const float PAN_LIMIT = 100;        // head range -100..+100 from front (5 Dec 2026); no limit switch yet
const float TILT_LIMIT = 20;        // louver travel: servo 90..130 deg
const int STEP_PERIOD_MS = 6;      // 167 steps/s ~ 4 deg/s at the head (more torque: 4 ms stalled on the real head, 5 Dec)
const uint32_t WATCHDOG_MS = 2000;
const uint32_t TELEMETRY_MS = 1000;
const uint32_t DEBOUNCE_MS = 30;
OneWire battWire(PIN_BATT_DS);
DallasTemperature battDs(&battWire);
int battDsCount = 0;                // DS18B20s found at boot (want 1)
bool battDsRequested = false;
float battLastGood = NAN;           // last valid reading, held through a few failed reads
int battMisses = 0;
const int BATT_MAX_MISSES = 3;      // ~5 % of 1-Wire reads fail (timing); more in a row = really gone -> null

// wake word (same values as wakeword.ino)
const int WAKE_SHIFT = 12;              // MUST match the value used when recording the training clips
const float WAKE_THRESHOLD = 0.77;        // tuned on the device 5 Dec: 0.85 missed some "hello"s
const int WAKE_NEED_HITS = 2;           // consecutive slices above threshold
const uint32_t WAKE_COOLDOWN_MS = 1500;

// voice clip after the wake word -> Jetson (voice/voice.py: Gemini speech-to-text, LLM, spoken reply)
const int FRAME_SAMPLES = 800;            // 50 ms at 16 kHz: 1600 bytes -> 2136 base64 chars per line
const int CLIP_MAX_FRAMES = 200;          // 10 s in PSRAM (320 KB)
const int CLIP_WAIT_FRAMES = 160;         // no speech within 8 s (the greeting plays first) -> give up
const int CLIP_SPEECH_FRAMES = 3;         // 150 ms above the threshold = speech started
const int CLIP_QUIET_END_FRAMES = 16;     // 0.8 s quiet after speech = sentence finished
const int CLIP_PREROLL_FRAMES = 6;        // send 300 ms from before the speech started
const int CLIP_MAX_SPEECH_FRAMES = 120;   // at most 6 s from speech start
const int VAD_MIN_RMS = 300;              // never call quieter than this speech
const float VAD_FACTOR = 3.0;             // speech = RMS above 3x the room noise
const uint32_t CLIP_KEEP_MS = 15000;      // keep the clip this long for resends (audio_ack)

// ---------- task stacks (bytes) / priorities ----------
const uint32_t STK_IR = 3072;
const uint32_t STK_STOP = 3072, STK_MOTOR = 2048, STK_RX = 4096, STK_ACT = 3072, STK_SENS = 3072,
               STK_TELEM = 4096, STK_MIC = 3072, STK_WAKE = 8192;
enum { PRIO_TELEM = 1, PRIO_SENS = 2, PRIO_ACT = 3, PRIO_RX = 3, PRIO_MOTOR = 4, PRIO_STOP = 5 };
enum { PRIO_WAKE = 1, PRIO_MIC = 4 };   // core 0

// ---------- commands: rxTask / stopTask / sensorTask -> cmdQueue -> actuatorTask ----------
enum CmdKind : uint8_t { CMD_FAN, CMD_AIM, CMD_SURVEY, CMD_STOP, CMD_HOLD, CMD_PAN_ZERO };
struct Cmd {
  CmdKind kind;
  bool hasPan, hasTilt;
  float pan, tilt;
  int pct;
};

// ---------- sync objects ----------
QueueHandle_t cmdQueue;
SemaphoreHandle_t txMutex;         // one writer at a time on Serial
SemaphoreHandle_t stopSem;         // button ISR -> stopTask
QueueHandle_t irQueue;             // IR ISR -> irTask (decoded NEC codes)
portMUX_TYPE stateMux = portMUX_INITIALIZER_UNLOCKED;   // panSteps / panTargetSteps
portMUX_TYPE sensMux = portMUX_INITIALIZER_UNLOCKED;    // SensorShared
portMUX_TYPE clockMux = portMUX_INITIALIZER_UNLOCKED;   // tsOffset / timeSynced

TaskHandle_t hIr;
TaskHandle_t hStop, hMotor, hRx, hAct, hSens, hTelem, hMic, hWake;

// ---------- shared state ----------
volatile long panSteps = 0;        // current head position (motor steps, 0 = front); written by motorTask only
volatile long panTargetSteps = 0;  // written by actuatorTask only
volatile int tiltDeg = 0;          // written by actuatorTask only
volatile int fanPct = 0;           // written by actuatorTask only
volatile bool buttonDown = false;  // written by stopTask only
volatile bool powerOff = false;    // written by irTask only: remote switched the unit off (fan 0, head held)
volatile uint32_t lastRxMs = 0;    // written by rxTask only (32-bit store = atomic)

struct SensorShared {              // written by sensorTask as one unit, read by telemetryTask as one unit
  uint16_t pm1, pm25, pm10;
  uint32_t pmsLastMs;              // 0 = never had a frame
  uint32_t fanRpm;
};
SensorShared sensors = {0, 0, 0, 0, 0};

double tsOffset = 0;               // unix seconds - millis()/1000, set by the heartbeat (clockMux)
bool timeSynced = false;           // (clockMux)
uint32_t txSeq = 0;                // (txMutex)
long lastCmdSeq = -1;              // rxTask only

Servo louver;

// ---------- output (all Serial writes go through txMutex) ----------
void sendJson(JsonDocument &doc) {
  xSemaphoreTake(txMutex, portMAX_DELAY);
  serializeJson(doc, Serial);
  Serial.print('\n');
  xSemaphoreGive(txMutex);
}

// Adds node_id / seq / ts and sends, all under txMutex: seq numbers leave in order even with 6 writers.
void sendWithHeader(JsonDocument &doc) {
  portENTER_CRITICAL(&clockMux);
  bool synced = timeSynced;
  double off = tsOffset;
  portEXIT_CRITICAL(&clockMux);

  xSemaphoreTake(txMutex, portMAX_DELAY);
  doc["node_id"] = NODE_ID;
  doc["seq"] = ++txSeq;
  if (synced) doc["ts"] = round((off + millis() / 1000.0) * 1000.0) / 1000.0;
  else doc["ts"] = nullptr;                      // protocol: unknown = null (uploader then uses the Jetson clock)
  serializeJson(doc, Serial);
  Serial.print('\n');
  xSemaphoreGive(txMutex);
}

void sendEvent(const char *type) {
  JsonDocument doc;
  doc["type"] = type;
  sendWithHeader(doc);
}

void sendAck(long seq) {
  JsonDocument doc;
  doc["ack"] = seq;
  sendJson(doc);
}

// ---------- actuators: called from actuatorTask ONLY (setup() runs before the tasks start) ----------
void setRelay(bool on) { digitalWrite(PIN_RELAY, (on == RELAY_ACTIVE_HIGH) ? HIGH : LOW); }

void setFan(int pct) {
  fanPct = constrain(pct, 0, 100);
  setRelay(fanPct > 0);                          // relay cuts fan power completely at 0 %
  ledcWrite(FAN_PWM, fanPct * 255 / 100);
}

void setTilt(float deg) {
  tiltDeg = (int)constrain(deg, -TILT_LIMIT, TILT_LIMIT);
  louver.write(110 + tiltDeg);                 // tilt -20..+20 -> servo 90..130, 0 = 110
}

void setPanTarget(float deg) {
  deg = constrain(deg, -PAN_LIMIT, PAN_LIMIT);
  portENTER_CRITICAL(&stateMux);
  panTargetSteps = lroundf(deg * STEPS_PER_HEAD_DEG);
  portEXIT_CRITICAL(&stateMux);
}

void holdHead() {
  portENTER_CRITICAL(&stateMux);
  panTargetSteps = panSteps;
  portEXIT_CRITICAL(&stateMux);
}

void haltAll() { setFan(0); holdHead(); }

// No limit switch: the step count is the only idea of where the head points (0 at boot). "pan_zero" tells Node 1
// where the head really points now (default 0 = front) without moving it.
void setPanHere(float deg) {
  long steps = lroundf(constrain(deg, -PAN_LIMIT, PAN_LIMIT) * STEPS_PER_HEAD_DEG);
  portENTER_CRITICAL(&stateMux);
  panSteps = steps;
  panTargetSteps = steps;
  portEXIT_CRITICAL(&stateMux);
}

const char *resetReasonName() {                  // why this boot happened (telemetry "reset")
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "power_on";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "panic";
    case ESP_RST_INT_WDT: case ESP_RST_TASK_WDT: case ESP_RST_WDT: return "watchdog";
    case ESP_RST_BROWNOUT: return "brownout";
    case ESP_RST_USB: return "usb";
    case ESP_RST_DEEPSLEEP: return "deep_sleep";
    case ESP_RST_EXT: return "external";
    default: return "other";
  }
}

float panDeg() { return panSteps / STEPS_PER_HEAD_DEG; }

// Queue helpers. STOP / HOLD jump the queue so they overtake moves that are still waiting.
void queueUrgent(CmdKind kind) {
  Cmd c = {kind, false, false, 0, 0, 0};
  if (xQueueSendToFront(cmdQueue, &c, pdMS_TO_TICKS(20)) != pdTRUE) {
    // Queue full of moves: drop them all, the stop must win.
    xQueueReset(cmdQueue);
    xQueueSendToFront(cmdQueue, &c, 0);
  }
}

// ---------- diagnostics ----------
void addTaskDiag(JsonArray arr, const char *name, TaskHandle_t h, uint32_t stack) {
  if (!h) return;
  JsonObject o = arr.add<JsonObject>();
  uint32_t freeB = uxTaskGetStackHighWaterMark(h);   // ESP-IDF: bytes
  o["name"] = name;
  o["stack"] = stack;
  o["free"] = freeB;
  o["free_pct"] = (int)(freeB * 100 / stack);
}

#if ENABLE_WAKE
volatile uint32_t wakeDropped = 0;
volatile uint32_t wakeCount = 0;
volatile bool wakeOk = false;
volatile float wakeMaxScore = 0;    // highest score since the last diag
void clipService();                  // rxTask: stream the recorded clip (wake section below)
void clipAudioAck(JsonDocument &doc);
void clipDiag(JsonObject w);
#endif

void sendDiag() {
  JsonDocument doc;
  doc["type"] = "diag";              // routed to ab/node1/event by the bridge; no consumer acts on "diag"
  doc["heap_free"] = ESP.getFreeHeap();
  doc["heap_min"] = ESP.getMinFreeHeap();
  doc["batt_ds_count"] = battDsCount;
  doc["psram_free"] = ESP.getFreePsram();
  JsonArray t = doc["tasks"].to<JsonArray>();
  addTaskDiag(t, "stop", hStop, STK_STOP);
  addTaskDiag(t, "ir", hIr, STK_IR);
  addTaskDiag(t, "motor", hMotor, STK_MOTOR);
  addTaskDiag(t, "rx", hRx, STK_RX);
  addTaskDiag(t, "actuator", hAct, STK_ACT);
  addTaskDiag(t, "sensors", hSens, STK_SENS);
  addTaskDiag(t, "telemetry", hTelem, STK_TELEM);
  addTaskDiag(t, "mic", hMic, STK_MIC);
  addTaskDiag(t, "wake", hWake, STK_WAKE);
  doc["queue_waiting"] = uxQueueMessagesWaiting(cmdQueue);
#if ENABLE_WAKE
  JsonObject w = doc["wake"].to<JsonObject>();
  w["ok"] = (bool)wakeOk;
  w["wakes"] = wakeCount;
  w["dropped_slices"] = wakeDropped;
  w["max_score"] = round(wakeMaxScore * 100) / 100.0;
  clipDiag(w);
  wakeMaxScore = 0;
#else
  doc["wake"] = nullptr;
#endif
  sendJson(doc);
}

// ---------- command parsing (rxTask) ----------
void handleLine(const char *line) {
  JsonDocument doc;
  if (deserializeJson(doc, line)) return;        // not JSON: ignore
  lastRxMs = millis();
  const char *cmd = doc["cmd"] | "";

  if (strcmp(cmd, "hb") == 0) {                  // heartbeat: sync clock, no ack
    if (doc["ts"].is<double>()) {
      double off = doc["ts"].as<double>() - millis() / 1000.0;
      portENTER_CRITICAL(&clockMux);
      tsOffset = off;
      timeSynced = true;
      portEXIT_CRITICAL(&clockMux);
    }
    return;
  }
  if (strcmp(cmd, "diag") == 0) { sendDiag(); return; }   // bench only, no ack

  bool hasSeq = doc["seq"].is<long>();
  long seq = hasSeq ? doc["seq"].as<long>() : -1;
  if (hasSeq) sendAck(seq);                      // ack first: the bridge waits only 300 ms
  if (hasSeq && seq == lastCmdSeq) return;       // resend of a command we already applied
  if (hasSeq) lastCmdSeq = seq;

  if (strcmp(cmd, "stop") == 0) { queueUrgent(CMD_STOP); return; }   // always works, overtakes queued moves
#if ENABLE_WAKE
  if (strcmp(cmd, "audio_ack") == 0) { clipAudioAck(doc); return; }  // voice.py: frames to resend / free
#endif
  if (buttonDown || powerOff) return;            // stop button held / switched off by the remote (already acked)

  Cmd c = {CMD_FAN, false, false, 0, 0, 0};
  if (strcmp(cmd, "fan") == 0) {
    c.kind = CMD_FAN;
    c.pct = doc["pct"] | 0;
  } else if (strcmp(cmd, "aim") == 0) {
    c.kind = CMD_AIM;
    c.hasPan = doc["pan_deg"].is<float>();
    c.hasTilt = doc["tilt_deg"].is<float>();
    if (c.hasPan) c.pan = doc["pan_deg"].as<float>();
    if (c.hasTilt) c.tilt = doc["tilt_deg"].as<float>();
  } else if (strcmp(cmd, "pan_zero") == 0) {
    c.kind = CMD_PAN_ZERO;
    c.pan = doc["pan_deg"].is<float>() ? doc["pan_deg"].as<float>() : 0.0f;
  } else if (strcmp(cmd, "survey_step") == 0) {
    if (!doc["pan_deg"].is<float>()) return;
    c.kind = CMD_SURVEY;
    c.hasPan = true;
    c.pan = doc["pan_deg"].as<float>();
  } else {
    return;                                      // unknown command: acked, ignored
  }
  xQueueSend(cmdQueue, &c, pdMS_TO_TICKS(20));   // full for 20 ms = actuator stuck; the bridge does not resend
}

// ---------- tasks (FreeRTOS, E1) ----------
// Reads JSON lines from the Jetson.
void rxTask(void *) {
  static char buf[512];
  size_t n = 0;
  for (;;) {
    while (Serial.available()) {
      char c = Serial.read();
      if (c == '\n' || c == '\r') {
        if (n) { buf[n] = 0; handleLine(buf); n = 0; }
      } else if (n < sizeof(buf) - 1) {
        buf[n++] = c;
      } else {
        n = 0;                                   // line too long: drop it
      }
    }
#if ENABLE_WAKE
    static uint32_t wakesSent = 0;
    if (wakesSent != wakeCount) {                // 32-bit read is atomic; only wakeTask writes it
      wakesSent = wakeCount;
      sendEvent("wake");
    }
    clipService();
#endif
    vTaskDelay(pdMS_TO_TICKS(2));
  }
}

// The only task that touches the fan, louver and pan target.
void actuatorTask(void *) {
  Cmd c;
  for (;;) {
    if (xQueueReceive(cmdQueue, &c, portMAX_DELAY) != pdTRUE) continue;
    switch (c.kind) {
      case CMD_STOP: haltAll(); break;
      case CMD_HOLD: holdHead(); break;
      default:
        if (buttonDown || powerOff) break;       // queued before the press: dropped, the stop already won
        if (c.kind == CMD_FAN) {
          setFan(c.pct);
        } else if (c.kind == CMD_AIM) {
          if (c.hasPan) setPanTarget(c.pan);
          if (c.hasTilt) setTilt(c.tilt);
        } else if (c.kind == CMD_PAN_ZERO) {
          setPanHere(c.pan);
        } else if (c.kind == CMD_SURVEY) {
          float d = c.pan;
          if (d > 180) d -= 360;                 // 0..360 -> -180..180
          setPanTarget(d);
        }
        break;
    }
  }
}

// Steps the head toward its target; de-energises the coils when it arrives.
void motorTask(void *) {
  const uint8_t SEQ[4][4] = {{1,1,0,0},{0,1,1,0},{0,0,1,1},{1,0,0,1}};
  int idx = 0;
  bool energised = false;
  TickType_t last = xTaskGetTickCount();
  for (;;) {
    long diff = panTargetSteps - panSteps;
    if (diff != 0) {
      int dir = diff > 0 ? 1 : -1;
      idx = (idx + dir + 4) % 4;
      for (int p = 0; p < 4; p++) digitalWrite(STEP_PINS[p], SEQ[idx][p]);
      energised = true;
      portENTER_CRITICAL(&stateMux);
      panSteps += dir;
      portEXIT_CRITICAL(&stateMux);
      vTaskDelayUntil(&last, pdMS_TO_TICKS(STEP_PERIOD_MS));
    } else {
      if (energised) { for (int p = 0; p < 4; p++) digitalWrite(STEP_PINS[p], LOW); energised = false; }
      vTaskDelay(pdMS_TO_TICKS(10));
      last = xTaskGetTickCount();
    }
  }
}

// Stop button (E2): the ISR only gives stopSem; all the work happens here.
void IRAM_ATTR onStopISR() {
  BaseType_t woken = pdFALSE;
  xSemaphoreGiveFromISR(stopSem, &woken);
  portYIELD_FROM_ISR(woken);
}

void stopTask(void *) {
  if (digitalRead(PIN_STOP) == LOW) xSemaphoreGive(stopSem);   // held at power-on: no falling edge will come
  for (;;) {
    if (xSemaphoreTake(stopSem, pdMS_TO_TICKS(20)) == pdTRUE) {
      vTaskDelay(pdMS_TO_TICKS(DEBOUNCE_MS));
      if (digitalRead(PIN_STOP) == LOW && !buttonDown) {       // still pressed after 30 ms = real press
        buttonDown = true;
        queueUrgent(CMD_STOP);
        sendEvent("stop_pressed");
      }
      xSemaphoreTake(stopSem, 0);                              // clear gives from contact bounce
    } else if (buttonDown && digitalRead(PIN_STOP) == HIGH) { // release: polled while held
      vTaskDelay(pdMS_TO_TICKS(DEBOUNCE_MS));
      if (digitalRead(PIN_STOP) == HIGH) buttonDown = false;
    }
  }
}

// IR remote (E2). NEC frame on the receiver output (active low): 9 ms burst + 4.5 ms space, then 32 bits LSB first,
// each a 562 us burst + 562 us (0) or 1687 us (1) space; a held key sends 9 ms + 2.25 ms repeats. So the time between
// two FALLING edges is 13.5 ms (start), 11.25 ms (repeat, ignored), 1.125 ms (bit 0) or 2.25 ms (bit 1). The ISR only
// measures that, shifts bits in and, after 32 bits whose command byte matches its inverse, queues the code.
// A falling edge < 400 us after the last one cannot be NEC (shortest gap 1.125 ms): it is a spike, e.g. the fan's
// 25 kHz PWM coupling into the wire as it does into the tach. It is skipped and the timing kept from the real edge,
// so one spike no longer throws the whole press away. A real burst keeps the line low for 562 us, so an edge whose
// line is already high when the ISR reads it is a spike too (GPIO_IN_REG: PIN_IR < 32). Windows are wide (±25 %) for cheap remotes.
volatile uint32_t irLastUs = 0, irBits = 0;
volatile int irCount = -1;                       // -1 = waiting for a start

void IRAM_ATTR onIrISR() {
  uint32_t now = micros();
  uint32_t dt = now - irLastUs;
  if (dt < 400) return;                          // spike: ignore, keep irLastUs
  if ((REG_READ(GPIO_IN_REG) >> PIN_IR) & 1) return;   // line already high again: a spike, not a 562 us burst
  irLastUs = now;
  if (dt > 12000 && dt < 15000) {                // start of a new frame
    irBits = 0;
    irCount = 0;
    return;
  }
  if (irCount < 0) return;
  if (dt > 800 && dt < 1500) {
    irCount++;                                   // bit 0
  } else if (dt > 1700 && dt < 2800) {
    irBits |= (1UL << irCount);                  // bit 1
    irCount++;
  } else {
    irCount = -1;                                // noise: wait for the next start
    return;
  }
  if (irCount == 32) {
    irCount = -1;
    uint32_t code = irBits;
    uint8_t cmd = (code >> 16) & 0xFF, inv = (code >> 24) & 0xFF;
    if ((uint8_t)(cmd ^ inv) == 0xFF) {          // NEC check: command byte + its inverse
      BaseType_t woken = pdFALSE;
      xQueueSendFromISR(irQueue, &code, &woken);
      if (woken) portYIELD_FROM_ISR();
    }
  }
}

// Remote keys: "*" works like the stop button, latched: first press = stop (fan 0, head held, commands ignored,
// telemetry "button": true, event stop_pressed -> the gateway's stop alert and LINE message), second press =
// release. Other keys are reported (event "ir") so their codes can be read in the logs.
void irTask(void *) {
  uint32_t code;
  TickType_t lastToggle = 0;
  int pctBeforeOff = 0;                          // fan speed to restore at once on "on"
  for (;;) {
    if (xQueueReceive(irQueue, &code, portMAX_DELAY) != pdTRUE) continue;
    uint8_t cmd = (code >> 16) & 0xFF;
    if (cmd == IR_POWER_KEY) {
      // 1.5 s: some remotes resend the whole frame while the key is held, and a second press right after "on"
      // (before the fan was heard) used to switch it straight off again (7 Dec 2026)
      if (xTaskGetTickCount() - lastToggle < pdMS_TO_TICKS(1500)) continue;   // one toggle per press
      lastToggle = xTaskGetTickCount();
      if (!powerOff) {
        pctBeforeOff = fanPct;
        powerOff = true;                         // gate first: no command can slip in after the stop
        queueUrgent(CMD_STOP);                   // fan 0 + head held, overtakes queued moves
        sendEvent("stop_pressed");               // same as the physical stop button
        sendEvent("power_off");
      } else {
        powerOff = false;                        // the Jetson's next fan / aim command applies again
        // fan back at once (the last speed, at least 30 %) so "on" is seen and heard; the gateway corrects it
        Cmd c = {CMD_FAN, false, false, 0, 0, max(pctBeforeOff, 30)};
        xQueueSendToFront(cmdQueue, &c, pdMS_TO_TICKS(20));
        sendEvent("power_on");
      }
    } else {
      JsonDocument doc;
      doc["type"] = "ir";
      doc["key"] = cmd;
      sendWithHeader(doc);
    }
  }
}

// Fan tach on the PCNT hardware counter with its glitch filter. The 25 kHz PWM couples into the tach wire: a GPIO
// interrupt counted every spike (~280 000 "rpm" at 35-60 %, clean only at 100 % where the PWM stops switching).
// A real tach pulse is low for milliseconds; the spikes are far shorter than the 10 us filter (5 Dec 2026).
pcnt_unit_handle_t tachUnit = nullptr;

void startTach() {                               // setup() only
  pcnt_unit_config_t unit = {};
  unit.low_limit = -1;
  unit.high_limit = 32767;                       // 1 s at 1650 rpm = 55 pulses: never near the limit
  pcnt_new_unit(&unit, &tachUnit);
  pcnt_glitch_filter_config_t filter = {};
  filter.max_glitch_ns = 10000;                  // hardware max ~12.7 us (1023 APB cycles)
  pcnt_unit_set_glitch_filter(tachUnit, &filter);
  pcnt_chan_config_t ch = {};
  ch.edge_gpio_num = FAN_TACH;                   // input with pull-up
  ch.level_gpio_num = -1;
  pcnt_channel_handle_t chan = nullptr;
  pcnt_new_channel(tachUnit, &ch, &chan);
  pcnt_channel_set_edge_action(chan, PCNT_CHANNEL_EDGE_ACTION_HOLD, PCNT_CHANNEL_EDGE_ACTION_INCREASE);  // falling
  pcnt_unit_enable(tachUnit);
  pcnt_unit_clear_count(tachUnit);
  pcnt_unit_start(tachUnit);
}

// PMS5003 frames, fan RPM, Jetson watchdog.
void sensorTask(void *) {
  uint8_t frame[32];
  int n = 0;
  uint32_t lastRpmMs = millis();
  bool watchdogTripped = false;
  for (;;) {
    while (Serial1.available()) {
      uint8_t c = Serial1.read();
      if (n == 0 && c != 0x42) continue;
      if (n == 1 && c != 0x4D) { n = 0; continue; }
      frame[n++] = c;
      if (n == 32) {
        n = 0;
        uint16_t sum = 0;
        for (int i = 0; i < 30; i++) sum += frame[i];
        if (sum == ((frame[30] << 8) | frame[31])) {
          portENTER_CRITICAL(&sensMux);
          sensors.pm1 = (frame[10] << 8) | frame[11];
          sensors.pm25 = (frame[12] << 8) | frame[13];
          sensors.pm10 = (frame[14] << 8) | frame[15];
          sensors.pmsLastMs = millis();
          portEXIT_CRITICAL(&sensMux);
        }
      }
    }

    // fan RPM once a second (2 tach pulses per revolution)
    if (millis() - lastRpmMs >= 1000) {
      int c = 0;
      pcnt_unit_get_count(tachUnit, &c);
      pcnt_unit_clear_count(tachUnit);
      uint32_t ms = millis() - lastRpmMs;
      portENTER_CRITICAL(&sensMux);
      sensors.fanRpm = (uint32_t)c * 30000UL / ms;  // pulses / 2 per turn * 60 s, over the real interval
      portEXIT_CRITICAL(&sensMux);
      lastRpmMs = millis();
    }

    // watchdog: no line from the Jetson for 2 s -> stop the head (fan keeps its speed)
    bool silent = millis() - lastRxMs > WATCHDOG_MS;
    if (silent && !watchdogTripped) {
      watchdogTripped = true;
      queueUrgent(CMD_HOLD);
      sendEvent("servo_timeout");
    } else if (!silent) {
      watchdogTripped = false;
    }
    vTaskDelay(pdMS_TO_TICKS(5));
  }
}

// ---------- battery temperature (DS18B20 on PIN_BATT_DS) ----------
void startBattDs() {                             // setup() only, before telemetryTask starts
  pinMode(PIN_BATT_DS, INPUT_PULLUP);            // helps a short wire if the 4.7k is missing
  battDs.begin();
  battDsCount = battDs.getDeviceCount();
  battDs.setResolution(11);                      // 0.125 C, 375 ms conversion
  battDs.setWaitForConversion(false);            // never block the telemetry task
}

// Called once a second by telemetryTask: read the conversion started last time, start the next one.
// No answer -> NAN -> batt_temp_c null -> the Jetson does not allow charging (safety rule 4.3).
float readBattC() {
  float t = NAN;
  if (battDsRequested) {
    float c = battDs.getTempCByIndex(0);
    // -127 = no answer (wire loose); 85.0 = power-on value before any conversion: neither is a reading
    if (c > -55 && c < 125 && c != 85.0f) t = c;
  }
  if (!isnan(t)) { battLastGood = t; battMisses = 0; }
  else if (++battMisses <= BATT_MAX_MISSES) t = battLastGood;   // NAN until the first good read
  battDs.requestTemperatures();
  battDsRequested = true;
  return t;
}

// Telemetry every TELEMETRY_MS, on an absolute schedule (vTaskDelayUntil: no drift from the send time).
void telemetryTask(void *) {
  TickType_t last = xTaskGetTickCount();
  for (;;) {
    vTaskDelayUntil(&last, pdMS_TO_TICKS(TELEMETRY_MS));
    portENTER_CRITICAL(&sensMux);
    SensorShared s = sensors;                    // one consistent copy
    portEXIT_CRITICAL(&sensMux);

    JsonDocument doc;
    if (s.pmsLastMs && millis() - s.pmsLastMs < 5000) {
      doc["pm1"] = s.pm1;
      doc["pm25"] = s.pm25;
      doc["pm10"] = s.pm10;
    } else {                                     // PMS5003 silent: null, never 0 or -1 (protocol.md)
      doc["pm1"] = nullptr;
      doc["pm25"] = nullptr;
      doc["pm10"] = nullptr;
    }
    doc["fan_rpm"] = s.fanRpm;
    doc["fan_pct"] = fanPct;
    doc["pan_deg"] = round(panDeg() * 10) / 10.0;
    doc["tilt_deg"] = tiltDeg;
    doc["button"] = (bool)(buttonDown || powerOff);   // remote "*" counts as the stop button
    doc["power"] = !powerOff;
    doc["up_s"] = (uint32_t)(millis() / 1000);     // drops to ~0 after a reboot: the head position is lost
    doc["reset"] = resetReasonName();
    float t = readBattC();
    if (!isnan(t)) doc["batt_temp_c"] = round(t * 10) / 10.0;
    else doc["batt_temp_c"] = nullptr;
    sendWithHeader(doc);
  }
}

// ---------- wake word on core 0 (E7) ----------
#if ENABLE_WAKE
I2SClass i2s;
static int16_t bufA[EI_CLASSIFIER_SLICE_SIZE], bufB[EI_CLASSIFIER_SLICE_SIZE], inferBuf[EI_CLASSIFIER_SLICE_SIZE];
static int16_t *volatile readyBuf = nullptr;
static volatile bool sliceBusy = false;          // wakeTask has not copied the last slice yet
int wakeIdx = -1;

// Clip states. ARM: wakeTask asks for a recording. REC: micTask records (core 0). SEND: rxTask streams it
// (core 1: USB CDC writes from core 0 lose bytes). HOLD: kept for resends until audio_ack [] or CLIP_KEEP_MS.
enum ClipState : uint8_t { CLIP_IDLE, CLIP_ARM, CLIP_REC, CLIP_SEND, CLIP_HOLD };
volatile ClipState clipState = CLIP_IDLE;
int16_t *clipBuf = nullptr;                      // PSRAM, CLIP_MAX_FRAMES * FRAME_SAMPLES
volatile int clipFirst = 0, clipCount = 0;       // frames to send: clipFirst .. clipFirst + clipCount - 1
volatile int clipSid = 0;
volatile const char *clipReason = "max";
volatile float noiseRms = 200;                   // room noise, tracked while not recording
volatile uint32_t clipsSent = 0;

// Mic -> 250 ms slices (double buffer). Notifies wakeTask for every full slice.
void micTask(void *) {
  static int32_t raw[256];
  int16_t *fill = bufA;
  size_t pos = 0;
  int fpos = 0;                                  // sample index inside the current 50 ms frame
  double fsum = 0, fsq = 0;
  int recFrames = 0, speechRun = 0, quietRun = 0, speechStart = -1;
  float thresh = VAD_MIN_RMS;
  for (;;) {
    size_t n = i2s.readBytes((char *)raw, sizeof(raw)) / 4;
    for (size_t i = 0; i < n; i++) {
      int32_t v = raw[i] >> WAKE_SHIFT;
      if (v > 32767) v = 32767;
      if (v < -32768) v = -32768;

      if (clipState == CLIP_ARM && fpos == 0) {  // start on a frame boundary
        recFrames = 0; speechRun = 0; quietRun = 0; speechStart = -1;
        thresh = max((float)VAD_MIN_RMS, noiseRms * VAD_FACTOR);
        clipState = CLIP_REC;
      }
      if (clipState == CLIP_REC) clipBuf[recFrames * FRAME_SAMPLES + fpos] = (int16_t)v;
      fsum += v; fsq += (double)v * v;
      if (++fpos == FRAME_SAMPLES) {             // one 50 ms frame done: loudness without the DC offset
        double mean = fsum / FRAME_SAMPLES;
        float rms = sqrt(max(0.0, fsq / FRAME_SAMPLES - mean * mean));
        fpos = 0; fsum = 0; fsq = 0;
        if (clipState == CLIP_REC) {
          recFrames++;
          bool loud = rms > thresh;
          speechRun = loud ? speechRun + 1 : 0;
          quietRun = loud ? 0 : quietRun + 1;
          if (speechStart < 0 && speechRun >= CLIP_SPEECH_FRAMES) speechStart = recFrames - CLIP_SPEECH_FRAMES;
          const char *why = nullptr;
          if (speechStart < 0 && recFrames >= CLIP_WAIT_FRAMES) why = "no_speech";
          else if (speechStart >= 0 && quietRun >= CLIP_QUIET_END_FRAMES) why = "silence";
          else if (speechStart >= 0 && recFrames - speechStart >= CLIP_MAX_SPEECH_FRAMES) why = "max";
          else if (recFrames >= CLIP_MAX_FRAMES) why = "max";
          if (why) {
            int first = speechStart < 0 ? 0 : max(0, speechStart - CLIP_PREROLL_FRAMES);
            clipFirst = first;
            clipCount = speechStart < 0 ? 0 : recFrames - first;
            clipReason = why;
            clipSid = clipSid + 1;
            clipState = CLIP_SEND;               // rxTask takes over
          }
        } else if (clipState == CLIP_IDLE) {
          noiseRms = (rms < noiseRms * 2) ? noiseRms * 0.95f + rms * 0.05f : noiseRms;   // ignore loud bursts
        }
      }
      fill[pos++] = (int16_t)v;
      if (pos == EI_CLASSIFIER_SLICE_SIZE) {
        pos = 0;
        if (sliceBusy) wakeDropped++;            // inference too slow: the previous slice is overwritten
        readyBuf = fill;
        sliceBusy = true;
        fill = (fill == bufA) ? bufB : bufA;
        xTaskNotifyGive(hWake);
      }
    }
  }
}

static int getAudio(size_t offset, size_t length, float *out) {
  numpy::int16_to_float(&inferBuf[offset], out, length);
  return 0;
}

void wakeTask(void *) {
  int hits = 0;
  uint32_t lastWake = 0;
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    memcpy(inferBuf, (const void *)readyBuf, sizeof(inferBuf));   // copy fast, the mic fills the other buffer
    sliceBusy = false;

    signal_t signal;
    signal.total_length = EI_CLASSIFIER_SLICE_SIZE;
    signal.get_data = &getAudio;
    ei_impulse_result_t result = {0};
    if (run_classifier_continuous(&signal, &result, false) != EI_IMPULSE_OK) continue;

    float score = (wakeIdx >= 0) ? result.classification[wakeIdx].value : 0;
    if (score > wakeMaxScore) wakeMaxScore = score;
    hits = (score >= WAKE_THRESHOLD) ? hits + 1 : 0;
    if (hits >= WAKE_NEED_HITS && millis() - lastWake > WAKE_COOLDOWN_MS && clipState == CLIP_IDLE) {
      lastWake = millis();
      hits = 0;
      if (clipBuf) clipState = CLIP_ARM;         // record what is said next
      wakeCount++;                               // rxTask (core 1) sends the "wake" event: USB CDC writes
                                                 // from core 0 lost bytes mid-line (seen 5 Dec)
    }
  }
}

void startWake() {
  for (int i = 0; i < EI_CLASSIFIER_LABEL_COUNT; i++)
    if (strcmp(ei_classifier_inferencing_categories[i], "hello") == 0) wakeIdx = i;
  i2s.setPins(MIC_SCK, MIC_WS, -1, MIC_SD);
  if (wakeIdx < 0 ||
      !i2s.begin(I2S_MODE_STD, EI_CLASSIFIER_FREQUENCY, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO,
                 I2S_STD_SLOT_LEFT)) {
    wakeOk = false;                              // reported in diag; the rest of the node keeps working
    return;
  }
  run_classifier_init();
  clipBuf = (int16_t *)ps_malloc(CLIP_MAX_FRAMES * FRAME_SAMPLES * sizeof(int16_t));   // NULL: wake only
  xTaskCreatePinnedToCore(wakeTask, "wake", STK_WAKE, nullptr, PRIO_WAKE, &hWake, 0);   // before micTask: it notifies hWake
  xTaskCreatePinnedToCore(micTask, "mic", STK_MIC, nullptr, PRIO_MIC, &hMic, 0);
  wakeOk = true;
}

// ---- clip streaming: rxTask only (core 1) ----
// Frame: {"audio":sid,"i":k,"pcm":"<base64 16-bit LE mono>"}   End: {"audio":sid,"end":n,"rate":16000,"reason":..}
static int clipNext = 0;                         // next frame to stream in CLIP_SEND
static uint32_t clipHoldSince = 0;
static uint8_t clipResend[CLIP_MAX_FRAMES];      // 1 = asked for again
static int clipResendLeft = 0;
const int FRAME_LINE_BYTES = 2200;               // {"audio":..,"pcm":"<2136 chars>"}\n

// USB CDC drops what does not fit in its TX buffer (seen 5 Dec: 34 of 37 frames lost when sending 4 per 2 ms),
// so a frame goes out only when the whole line fits. The host's read speed sets the pace.
static bool frameFits() { return Serial.availableForWrite() >= FRAME_LINE_BYTES; }

static void sendClipFrame(int i) {
  static unsigned char b64[2200];
  size_t olen = 0;
  const int16_t *src = clipBuf + (size_t)(clipFirst + i) * FRAME_SAMPLES;
  mbedtls_base64_encode(b64, sizeof(b64), &olen, (const unsigned char *)src, FRAME_SAMPLES * sizeof(int16_t));
  char head[48];
  int hn = snprintf(head, sizeof(head), "{\"audio\":%d,\"i\":%d,\"pcm\":\"", (int)clipSid, i);
  xSemaphoreTake(txMutex, portMAX_DELAY);
  Serial.write((const uint8_t *)head, hn);
  Serial.write(b64, olen);
  Serial.print("\"}\n");
  xSemaphoreGive(txMutex);
}

static void sendClipEnd() {
  JsonDocument doc;
  doc["audio"] = (int)clipSid;
  doc["end"] = (int)clipCount;
  doc["rate"] = EI_CLASSIFIER_FREQUENCY;
  doc["reason"] = (const char *)clipReason;
  sendJson(doc);
}

void clipService() {
  if (clipState == CLIP_SEND) {
    for (int k = 0; k < 2 && clipNext < clipCount && frameFits(); k++) sendClipFrame(clipNext++);
    if (clipNext >= clipCount) {
      sendClipEnd();
      clipNext = 0;
      clipResendLeft = 0;
      clipHoldSince = millis();
      clipsSent++;
      clipState = CLIP_HOLD;
    }
  } else if (clipState == CLIP_HOLD) {
    if (clipResendLeft > 0) {
      for (int i = 0, sent = 0; i < clipCount && sent < 2 && frameFits(); i++) {
        if (!clipResend[i]) continue;
        clipResend[i] = 0;
        clipResendLeft--;
        sendClipFrame(i);
        sent++;
      }
      if (clipResendLeft == 0) sendClipEnd();    // tells voice.py the resend round is complete
    } else if (millis() - clipHoldSince > CLIP_KEEP_MS) {
      clipState = CLIP_IDLE;                     // voice.py never answered: free it anyway
    }
  }
}

void clipAudioAck(JsonDocument &doc) {
  if (clipState != CLIP_HOLD || (doc["sid"] | -1) != clipSid) return;
  JsonArray miss = doc["missing"].as<JsonArray>();
  if (miss.isNull() || miss.size() == 0) { clipState = CLIP_IDLE; return; }   // got it all: free the clip
  for (JsonVariant v : miss) {
    int i = v | -1;
    if (i >= 0 && i < clipCount && !clipResend[i]) { clipResend[i] = 1; clipResendLeft++; }
  }
  clipHoldSince = millis();
}

void clipDiag(JsonObject w) {
  static const char *names[] = {"idle", "arm", "rec", "send", "hold"};
  w["clip_state"] = names[clipState];
  w["clips_sent"] = clipsSent;
  w["clip_ok"] = clipBuf != nullptr;
  w["noise_rms"] = (int)noiseRms;
}
#endif

// ---------- setup / loop ----------
void setup() {
  Serial.setTxBufferSize(8192);              // HWCDC: before begin(); voice frames are ~2.2 KB lines
  Serial.begin(115200);
  txMutex = xSemaphoreCreateMutex();
  stopSem = xSemaphoreCreateBinary();
  irQueue = xQueueCreate(4, sizeof(uint32_t));
  cmdQueue = xQueueCreate(8, sizeof(Cmd));

  for (int p = 0; p < 4; p++) { pinMode(STEP_PINS[p], OUTPUT); digitalWrite(STEP_PINS[p], LOW); }
  pinMode(PIN_STOP, INPUT_PULLUP);
  pinMode(PIN_RELAY, OUTPUT);
  setRelay(false);

  // Servo BEFORE the fan: ESP32Servo picks LEDC channel 0 on its own without asking the core. If the fan's
  // ledcAttach() took channel 0 first, the servo pin was put on the fan's 25 kHz channel and never moved.
  louver.setPeriodHertz(50);
  louver.attach(PIN_SERVO, 500, 2400);
  setTilt(0);

  ledcAttach(FAN_PWM, 25000, 8);              // core picks the next free channel + its own timer
  setFan(0);
  pinMode(FAN_TACH, INPUT_PULLUP);
  startTach();

  Serial1.begin(9600, SERIAL_8N1, PMS_RX, PMS_TX);
  analogReadResolution(12);
  lastRxMs = millis();

  // Control on core 1. actuatorTask first so the queue has a reader before anyone writes to it.
  startBattDs();                                 // before telemetryTask reads it
  xTaskCreatePinnedToCore(actuatorTask, "actuator", STK_ACT, nullptr, PRIO_ACT, &hAct, 1);
  xTaskCreatePinnedToCore(motorTask, "motor", STK_MOTOR, nullptr, PRIO_MOTOR, &hMotor, 1);
  xTaskCreatePinnedToCore(stopTask, "stop", STK_STOP, nullptr, PRIO_STOP, &hStop, 1);
  xTaskCreatePinnedToCore(rxTask, "rx", STK_RX, nullptr, PRIO_RX, &hRx, 1);
  xTaskCreatePinnedToCore(sensorTask, "sensors", STK_SENS, nullptr, PRIO_SENS, &hSens, 1);
  xTaskCreatePinnedToCore(telemetryTask, "telemetry", STK_TELEM, nullptr, PRIO_TELEM, &hTelem, 1);
  attachInterrupt(PIN_STOP, onStopISR, FALLING);   // after stopSem exists and stopTask runs
  pinMode(PIN_IR, INPUT_PULLUP);                    // receiver output idles high
  xTaskCreatePinnedToCore(irTask, "ir", STK_IR, nullptr, PRIO_STOP, &hIr, 1);   // the remote is the stop now
  attachInterrupt(PIN_IR, onIrISR, FALLING);        // after irQueue exists and irTask runs
#if ENABLE_WAKE
  startWake();                                   // audio + model on core 0
#endif
}

void loop() { vTaskDelete(NULL); }               // everything runs in the tasks above
