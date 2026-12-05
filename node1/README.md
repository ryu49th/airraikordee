# Node 1 — ESP32-S3 in the unit
PMS5003, fan PWM + tach, 28BYJ-48 pan, MG90S louver, stop button, NTC, INMP441 wake word, USB JSON link to the Jetson.

`examples/pan_stepper.ino` = pan test with homing + limit switch.

`examples/voice_stream_test/` = voice command clip after the wake word (AIR-20). `VoiceStream.h` is header-only:
copy it next to the main sketch, call `onWake()` logic (wake event + `voice.startClip()`) when "hellofoon" fires,
pass every 16 kHz mic block to `voice.feed()`, every line from the Jetson to `voice.handleLine()`, and call
`voice.loop()` often. Needs Tools -> USB CDC On Boot: Enabled (native USB port) and PSRAM: OPI PSRAM. Test it
without the model: press BOOT, speak, and watch `voice.py` on the Jetson. INMP441 pins in the sketch
(SCK 41, WS 42, SD 40) are a proposal: change them to the real harness.

`node1_firmware/` streams the spoken command after the wake word itself (clip states in `node1_firmware.ino`:
`micTask` records into PSRAM with an energy VAD, `rxTask` on core 1 sends the 50 ms frames, paced by
`Serial.availableForWrite()` so the USB TX buffer never drops a frame, and answers `audio_ack`). Wake word: Edge
Impulse library `hello_inferencing` (word "hello", threshold 0.77). Needs Tools -> PSRAM -> OPI PSRAM.
Flashed and tested end to end on 5 Dec 2026 (wake -> greeting -> command -> spoken reply).
`VoiceStream.h` (PR #45, same as `examples/voice_stream_test/`) is kept but no longer included: it was not flashed,
sent the wake event from core 0 (HWCDC drops bytes written from core 0) and had no TX pacing. Merge 5 Dec 2026.

