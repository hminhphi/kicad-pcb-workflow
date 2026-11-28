# Owner defaults (collected 2026-11-26 .. 11-29 on a robot controller hat)

These are one owner's requirements, kept because they recur. On a new board, read them, ask which still apply, and
record the answer with its date. "Board only" items are examples of decisions, not defaults.

## Assembly and parts

* **Hand assembly.** Resistors and capacitors **0805** ("với trở và tụ, dùng size 0805"); LEDs 0805 too. Larger only
  where the part needs it (10 uF / 25 V 1206, bulk 7343 polymer chips, 2512 shunts).
* Small parts **may sit under plug-in modules** (MCU DevKit, sensor breakouts) to save area.
* **Big power pads take a lot of heat when soldered; keep small parts clear of them** (a neighbour reflows and
  shifts). Measured clearances that were accepted: polymer chips 2.7 mm, ICs 3 mm, 0805s 4 mm or more from a solid
  20 A wire pad. Tell the owner to solder those pads with an 80 W class iron and a large chisel tip, or preheat.
* High-current wiring by **soldered wire, not connectors**: battery wires (AWG 18) on two bare pads "like a drone
  board" (no XT60), a main power switch on two pads (the owner's switch is large), battery-out pads for an external
  buck. Above ~15 A: **plated through wire pads** (2.3 mm hole for AWG 14, pads solid to their pours), stacked rather
  than side by side to keep away from small parts. A screw terminal (KF301, 10-16 A) was replaced for 20 A.
* A MOSFET as the main switch was considered (owner has HY1707, TO-220, 10 V gate drive): needs a gate driver above
  the rail, heatsink at 20 A; not done - the switch stays a mechanical one on pads.
* No servo-enable FET: the rails are on whenever the supply is there ("Bỏ FET bật servo").

## Board

* **Two copper layers** (dropped from four on request); **wider copper on the supply nets** - in practice pours, with
  net classes (signals 0.2 mm, logic power 0.5, battery 1.0, servo 2.0 mm).
* **2 oz copper** when a rail carries 10 A or more; write it into the stackup so the Gerber job says it too.
* Board outline = the bay ("khoang lắp đúng"), mounting holes at the corners.
* **One spare row of holes parallel to an MCU header** for later peripherals (a copy of that header's nets).
* Sensor (IMU) breakout: header across the board; its orientation decides the firmware's mount calibration - say so
  when it turns.

## Layout

* **Power entry and its regulator next to the battery pads**; no supply track thinned between header pins ("net từ
  VBAT khúc bắt ngang qua chân ESP32 rất nhỏ ... khối hạ áp lại quá xa cụm chân pin" = the supply went thin between
  the ESP32 pins and the buck sat far from the battery pads). Supply tracks keep their width end to end.
* **MCU module at a corner with the antenna at the board edge**, copper keep-out under the antenna on both layers.
* **Minimise vias and track length**; order connector pins (servo headers) in the order the MCU pins come so no
  track crosses another.
* Mounting screw under a module goes in before the module ("vít trước, cắm DevKit sau").

## From the written spec (design rules that carry over)

* Deliverables: KiCad project with ERC and DRC clean, BOM with MPN (LCSC where possible), Gerbers + drill, STEP of the
  populated board, a one-page pin map, a design note with the current / thermal calculations.
* **Keep the firmware's pin map** unless there is a real conflict, and report it. On an ESP32-S3 avoid strapping pins
  (0, 3, 45, 46), USB D-/D+ (19 / 20) and the octal-PSRAM pins (35-37).
* **Logic supply and servo (motor) supply apart**: motor current never through the MCU module's header pins, motors
  never on the logic regulator; one solid ground, logic GND and motor GND joined at one point near the motor supply's
  minus; motor return currents not under the MCU, IMU or UART header; the UART header gets its own GND pin.
* No small P-FET for reverse polarity at high current (one burnt on the previous board); use an ideal-diode controller
  with a proper FET, or none.
* High-current copper sized for at most 20 degC rise (IPC-2152 asked, IPC-2221 used), 2 oz, pours on both outer layers
  where routing allows, stitching vias; the width calculation goes in the design note (`pcb-current-check`).
* Each servo signal: GPIO -> 1 k series -> header, 47 k pull-down on the header side (servo limp while the MCU boots).
* IMU rigid and flat, near the centre of mass, 15-20 mm from the buck inductor and high-current copper, axes along the
  board edges; ROBOT FORWARD arrow and IMU X / Y on the silkscreen.
* Tall parts at the edge; fuses replaceable without removing the board; USB and BOOT / EN reachable.
* **Pin notes on the silkscreen** for every connector, pad and header (owner, after the 3D preview); check them in the
  3D render (labels hidden under connector bodies were missed in 2D).
* Report measured or looked-up values only; mark everything unconfirmed "(confirm)" with the default chosen.
* State which numbering you mean (GPIO 8 vs. header pin 8) and read the answer back from KiCad's netlist.
* Offer to drop optional circuits (a 5 V servo-signal buffer, an enable FET) when they block routing on a dense board.

## Working style

* Vietnamese replies; short status lines while working; pictures early.
* "Đo kĩ các kích thước" - take real dimensions (photos with a known pitch as ruler, footprint files), do not assume.
* Prefer small direct edits over hour-long re-routes; say how long a step takes before starting it.
* Do not commit unless asked; keep the KiCad file closed while tools write it, reload after.
