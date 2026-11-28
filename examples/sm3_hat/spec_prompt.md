# Prompt: NOVA SM3 controller hat (ESP32-S3, 12 servos, BNO08x, UART to a Linux computer)

Hand the text below the line to a PCB-design agent. Facts are from this repo on 2026-11-26
(`firmware/esp32s3_idf/main/config.h`, `firmware/README.md`, `docs/notes/servo_calibration_plan.md`,
`docs/notes/research_directions.md`). Items marked **(confirm)** have not been measured or confirmed by the owner.

---

## Task

Design a two- or four-layer PCB ("hat") in **KiCad 8 or 9** that becomes the whole control and power-distribution board
of NOVA SM3, a 12-DOF quadruped robot dog (about 3 kg, 3D-printed frame, hobby servos). It replaces a PCA9685 servo
board that failed: its reverse-polarity FET burnt at the servo V+ terminal, it could not supply the current the servos
draw during a get-up, and its oscillator drifted. On the hat, the ESP32-S3 drives the 12 servo pulses directly
(MCPWM, already written and built in the firmware). The hat also carries the BNO08x IMU, the 5 V step-down for the
logic (mounted on the hat and fed by its own 3S battery lead), screw posts for the separate servo power, two fused
servo rails, and a 3.3 V UART header for a Linux computer.

**Deliverables:** KiCad project (schematic and PCB) with ERC and DRC clean; a BOM with manufacturer part numbers and LCSC
numbers where possible (JLCPCB assembly for the SMD parts; through-hole parts hand-soldered); Gerbers and drill files;
a STEP model of the populated board (to check the fit in the robot's CAD); a one-page pin-map table; and a short design
note with the current and thermal calculations. Keep the pin map below unchanged unless you report a real conflict,
because the firmware already uses it.

## The robot's electronics now

* **MCU:** ESP32-S3-DevKitC-1 with 8 MB flash (ESP-IDF 5.4.2). Whether the module has octal PSRAM (N8R8) is unknown,
  so **do not use GPIO 35, 36 or 37**. Its USB-UART port (CH343, console on GPIO 43 / 44 at 921600 baud) is how the
  board is flashed. A USB cable runs from it to the robot's tail, so that connector must stay reachable. The robot also
  joins Wi-Fi, so the antenna end of the module must overhang the board edge or sit over a copper keep-out, away from
  the servo power copper.
* **Default build: a carrier for the DevKitC-1.** It plugs into 2 x 22 female 2.54 mm headers, so the firmware and the
  flashing path stay as they are. Option B **(confirm)**: an ESP32-S3-WROOM-1-N8 module soldered directly to the hat,
  with a USB-UART bridge (CH343 or CP2102N) and its auto-reset circuit, a USB-C connector, BOOT and EN buttons, and a
  3V3 LDO of at least 600 mA. Lay the board out for option A unless the owner chooses B.
* **Servos (12):**
  * 4 hips: DS3235SSG, 35 kg.cm, 180 deg, rated at 6.0 to 7.4 V.
  * 8 thigh / knee: DS3218 20 kg, 270 deg version, **6.8 V maximum**.
  * One shared servo voltage therefore has to stay at or below 6.8 V. The external servo supplies are set to about
    6.8 V **(confirm)**.
  * Stall current: about 3 to 4 A per 35 kg servo (repo note) and about 2.5 to 3 A per DS3218 (datasheet estimate,
    **not measured**).
  * The worst case is the get-up: the learned policy drives several thighs and knees to their joint limits at once.
    Design for **30 A peak in total** (about 15 A per rail, for under 1 s), 8 to 10 A continuous while walking, and a
    50 Hz pulse load.
* **Battery:** 3S LiPo, 11.1 V nominal, 12.6 V full, 9.0 V empty **(confirm)**. The main power switch is in the robot's
  tail, between the battery and the hat. Today the servos run from an external 12 A buck.
* **IMU:** GY-BNO08X breakout. Its 10 pins in a row are VCC, GND, SCL, SDA, AD0, CS, INT, RST, PS1 and PS0, plus a BOOT
  pad and two mounting holes. It runs on SPI at 3.3 V.
* **Logic step-down (owner's module, goes on the hat):** a 22.2 x 17 mm mini buck module with an SOIC-8 controller, a
  15 uH inductor ("150") and no trimpot. Its four corner pads are IN+, IN-, OUT+ and OUT-. It looks like an MP1584-class
  module with a fixed or pad-selected output, rated about 3 A **(confirm the output is 5.0 V and the input is rated
  above 13 V)**.
  * Make a footprint from the real module: measure the pad pitch and use castellated or through-hole pads so the
    module can be soldered flat or on pins.
  * Add a fallback footprint for a discrete MP1584EN (or a similar 3 A, 28 V-input buck), not populated.
* **Linux computer:** a separate Linux machine, most likely the Jetson Orin Nano dev kit that will sit in the trunk
  **(confirm)**. It is powered on its own and connects only by a 3.3 V UART and a ground. On the Jetson's 40-pin
  header, UART1 is pin 8 = TX, pin 10 = RX and pin 6 = GND (verify against the dev kit's pinout).

## Pin map (fixed: the firmware uses it)

| function | GPIO | DevKitC-1 header pin |
|---|---|---|
| servo fl hip / thigh / knee | 4 / 5 / 6 | J1-4 / 5 / 6 |
| servo fr hip / thigh / knee | 7 / 15 / 16 | J1-7 / 8 / 9 |
| servo rl hip / thigh / knee | 1 / 2 / 42 | J3 (right header): verify each pin from Espressif's pinout |
| servo rr hip / thigh / knee | 41 / 40 / 39 | J3 |
| BNO08x SPI SCK (module pin SCL) | 10 | J1-16 |
| BNO08x MISO (module pin SDA) | 11 | J1-17 |
| BNO08x MOSI (module pin AD0) | 12 | J1-18 |
| BNO08x CS | 13 | J1-19 |
| BNO08x INT | 14 | J1-20 |
| BNO08x RST | 18 | J1-11 |
| I2C SDA / SCL (power monitors, expansion header) | 8 / 9 | J1-12 / 15 |
| console UART0 TX / RX (via the DevKit's CH343) | 43 / 44 | J3: do not use |
| onboard RGB LED | 48 | J3: do not use |
| **new:** UART1 TX / RX to the Linux computer | **17 / 21** | J1-10 / J3 |
| **new:** BNO08x PS0 / WAKE (optional, via solder jumper) | **47** | J3 |
| **new:** servo power enable (optional, see below) | **38** | J3 |

* Do not use the strapping pins (0, 3, 45, 46), USB D- / D+ (19 / 20) or GPIO 35 to 37.
* GPIO 1 to 10 are the only ADC1 pins and all of them are used, so battery voltage is measured by the INA226 below,
  not by an ADC divider.

## Requirements

### 1. Power, with the logic supply and the servo supplies kept apart ("nguồn rời")

**Owner's decision (2026-11-26): two separate power entries on the hat.**

* **Entry 1, battery lead for the logic:** a dedicated 3S LiPo lead (12 V nominal, 12.6 V full) on its own locking
  connector (JST-XH 2-pin, or XT30 for a robust lead; confirm). It feeds **only** the logic buck, which sits on the
  hat.
  * Protection: a reverse-polarity P-FET, a 1 to 2 A fuse or PTC, a TVS diode (SMBJ15A class) and 22 to 47 uF input
    capacitance.
  * The current here is under 1 A, so a small P-FET is fine on this entry and only here.
* **Entry 2, servo power:** **screw posts / screw terminals** (SERVO+ and SERVO-), rated at least 40 A. Use M3 or M4
  PCB screw terminals or threaded inserts that take ring lugs (Würth REDCUBE or Keystone class), placed at the board
  edge.
  * Servo power comes from the owner's external high-current buck (fed from the battery outside the hat). It never
    passes through the logic entry, and the logic buck never feeds the servos.
  * The hat splits this entry into rail L and rail R, each with its own fuse (below).
  * Optional: a second pair of posts so that rail R can come from its own buck. Join the rails with a solder bridge
    or bus link by default, and open it when a second buck is used.
  * Reverse-polarity protection on this entry must carry the full 30 A peak: an N-FET in the ground return, or an
    ideal-diode controller with a P-FET. Never a small P-FET at this current: that is exactly what burnt on the
    PCA9685 board. At minimum, add a TVS diode (SMBJ8.5A class) and a polarity marking on the silkscreen.
* **Logic path:** battery lead (entry 1) -> fuse -> the owner's mini buck, mounted on the hat -> 5 V -> a Schottky or
  ideal diode -> the DevKitC-1 "5V" pin.
  * The diode lets the USB cable be plugged in while the battery is on without the two 5 V sources fighting.
  * The IMU takes its 3.3 V from the DevKit's 3V3 pin. Add 100 nF and 10 uF at the IMU.
  * Add a 5 V auxiliary header (2 pins, 1 A) for small loads such as the head LED rings **(confirm whether they are
    on this board or on the Jetson)**.
* **Servo rails: two rails of six servos, split left / right.** Rail L = fl + rl, rail R = fr + rr. In a trot, each
  side always has one leg in stance, so the two rails share the load evenly; a diagonal split would not.
  * Both rails take their power from the servo screw posts (entry 2). There are no servo bucks on the hat.
  * Each rail has its own fuse (15 to 20 A blade fuse, or an eFuse / hot-swap controller with a current limit),
    1000 to 2200 uF of low-ESR bulk capacitance close to its servo headers, plus 10 uF ceramics along the header row.
  * Add a green LED on each rail.
  * Copper: size every high-current path with IPC-2152 for at most a 20 degC rise. That means 2 oz copper, pours on
    both outer layers, stitching vias, and soldered wire or bus-bar pads where a pour is not enough. Put the width
    calculation in the design note.
* **Ground:** one solid ground plane. Servo return currents flow from the servo headers to the SERVO- post on their own
  copper and must not pass under the ESP32, the IMU or the UART header. The battery lead's ground (logic) and SERVO-
  join at one point on the hat, near the SERVO- post. Outside the hat both come from the same battery, so this is a
  single tie point, not a ground loop through the logic.
  * The ground has to be common, because the PWM signals are referenced to it.
  * Give the UART header its own GND pin.
* **Optional servo enable (GPIO 38):** a high-side switch on each rail (low-RDS(on) P-FET with an NPN or N-FET driver,
  or a load-switch / eFuse enable).
  * Default off: servos stay unpowered until the firmware is running and sets GPIO 38 high.
  * Include a solder jumper or 0 ohm link to bypass it.
  * The firmware does not use GPIO 38 yet; it will be added.
* **Power monitoring (I2C on GPIO 8 / 9, optional to populate):** three INA226s.
  * Servo entry: the posts' voltage and the total servo current, address 0x40 (the battery lead carries only the
    logic).
  * Rail L: address 0x41. Rail R: address 0x44.
  * Shunts are 2 mOhm, 2512, at least 3 W, with Kelvin traces (41 A range).
  * They let the owner measure the voltage sag at the servos, which the research notes ask for: servo torque falls
    roughly with V squared.
  * Add 4.7 k pull-ups on the I2C lines and a 4-pin JST-GH I2C expansion header (3V3, SDA, SCL, GND).

### 2. Servo outputs

* 12 x 3-pin 2.54 mm headers with the standard servo order: signal, V+, GND. Group them by leg (hip, thigh, knee) on the
  board edges nearest each leg's cable path, label each with its leg and joint, and mark pin 1 and the signal pin on the
  silkscreen.
* Rail L feeds the fl and rl headers; rail R feeds the fr and rr headers.
* Each signal: GPIO -> **1 kOhm in series** (protects the 3.6 V-max GPIO if a cable shorts to 6.8 V) -> header, with a
  **47 kOhm pull-down** on the header side, so the servos see "no pulse" (limp) while the ESP32 boots and its pins
  float.
* 3.3 V pulses drive these servos today. Leave room for an optional, not-populated buffer to 5 V levels (for example
  74AHCT125 or 74LVC2T45 class, powered from 5 V) with 0 ohm bypass links, in case a servo needs 5 V logic.

### 3. IMU (BNO08x on the hat)

* Mount the GY-BNO08X breakout on a 1 x 10 2.54 mm header, or design an equivalent BNO085 circuit if the hat is
  assembled by JLCPCB **(confirm; default: the breakout)**.
* Wire it to the SPI pins in the pin map. Tie **PS0 and PS1 to 3V3 on the hat** (SPI mode), so the breakout's solder
  jumpers no longer matter. Add a solder jumper so PS0 can go to GPIO 47 (WAKE) instead.
* Placement:
  * Rigid, flat, and as close to the robot's centre of mass as the board allows.
  * At least 15 to 20 mm from the buck inductor and from the high-current copper.
  * Not over a board cut-out or a flexing area.
  * Use two M2.5 screws through the breakout's holes onto standoffs.
* **Axes:** align the breakout's X and Y with the board edges, so the robot-frame mount is a 90-degree rotation the
  firmware can store. Print on the silkscreen an arrow marked ROBOT FORWARD and the IMU's X and Y directions as
  mounted.

### 4. UART to the Linux computer

* Use a 4-pin JST-GH connector (GND, TX, RX, plus one spare: either a 3.3 V reference through a 1 k resistor or no
  connection) and a parallel 1 x 4 2.54 mm header.
* ESP32 TX on GPIO 17 and RX on GPIO 21, at 3.3 V levels only, with no power supplied over this cable.
* Put 1 kOhm series resistors on TX and RX. They stop either side from back-powering the other when only one is on.
* Add ESD diodes (for example a TPD2E001 or ESD5V3 class) at the connector.
* Optional footprints for RTS / CTS on two free pins if any remain, otherwise leave them out.
* The firmware will add UART1 with the same text line protocol that serial and UDP use now, at up to 921600 baud.

### 5. Mechanical

* **(Confirm) board outline and holes.** The hat goes in the front shoulder bay of the trunk (the former speaker bay,
  under the top cover). The trunk tray's inner width is 97 mm and the Jetson Orin Nano sits on top of the tray. The
  battery and the bucks are under the trunk.
* Before routing, ask the owner for the bay's size and the cable exits, or take them from the CAD in
  `assets/cad/head_v2/` (CAD frame: +y up, -z forward). Until then, design for at most 95 x 60 mm, with four M3 holes
  on a rectangle.
* Keep the parts low: at most 12 mm above the board including the DevKit, if it fits under the cover. Put the tall
  capacitors at the edge.
* Make the fuses replaceable without removing the board.
* Leave the DevKit's USB-UART connector and its BOOT / EN buttons reachable.

### 6. Checks to report

* ERC and DRC pass.
* Every GPIO in the pin map is checked against Espressif's ESP32-S3-DevKitC-1 pinout and the ESP32-S3 datasheet
  (strapping pins, PSRAM pins, ADC2 not used with Wi-Fi).
* The current and temperature-rise calculation for the input, each rail and the fuses.
* Logic-buck budget: the ESP32-S3 with Wi-Fi peaks at about 0.5 A; the IMU, LED and INA226s are small. Report the
  total.
* A list of everything left **(confirm)**, with the default chosen.

Do not change the servo or IMU pin map, do not route servo current through the DevKit's header pins, and do not power
the servos from the 5 V logic rail.
