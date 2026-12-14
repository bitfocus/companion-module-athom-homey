## Athom Homey

Controls the devices, flows, moods and variables of a **Homey Pro** (Early 2023 or later, firmware 12 or newer). Buttons follow the real state of each device: Homey pushes every change to the module at once.

### Prepare Homey

1. Open the Homey web app at [my.homey.app](https://my.homey.app) and choose your Homey.
2. Go to **Settings → API Keys** and create a new key, for example named _Companion_.
3. Give it the rights you need:
   - **Devices**: view, and control (to switch and dim). Required.
   - **Zones**: view. Needed for zone names and the zone filter.
   - **Flows**: view and start. Optional.
   - **Moods**: view and set. Optional.
   - **Logic / variables**: view and edit. Optional.

   Without an optional right the module still works; that part is simply left out. Give the key no more rights than this.

4. Copy the key. Homey shows it only once.
5. Give the Homey Pro a fixed IP address in your router.

### Connection settings

| Setting                      | Description                                                                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connect via                  | **Local network** talks directly to the Homey (fast, works without internet). **Homey cloud** goes through connect.athom.com, for when the Homey is not reachable on the local network. |
| Homey IP address or hostname | For a local connection, for example `192.168.1.50`.                                                                                                                                     |
| Homey ID                     | Needed for the cloud connection. It is the 24-character id in the web app address (`my.homey.app/homeys/<id>/…`) and is filled in automatically after the first local connection.       |
| API key                      | The key from Homey.                                                                                                                                                                     |
| Only these zones             | Comma separated zone names, for example `Kitchen, Living room`. Devices in those zones and in zones inside them are shown. Empty shows all devices.                                     |
| Realtime updates             | On by default. If realtime is blocked or lost, the module polls at the interval below and keeps trying to reconnect.                                                                    |
| Poll interval                | Used only without realtime. 0 turns polling off.                                                                                                                                        |

**Separate networks:** if Companion and Homey are on different VLANs, allow TCP 80 from the Companion computer to the Homey, and the return traffic back. The cloud connection needs no firewall changes.

### How it keeps up in large homes

- Value changes come from Homey per device, and the module subscribes only to the devices in the chosen zones.
- Only variables whose value actually changed are sent, collected for 100 ms at a time.
- A change re-evaluates only the buttons that show that device.
- Adding, removing, renaming or moving devices, and changes to zones, flows, moods and Homey variables, update the lists automatically.

Use the zone filter and the default variable setting to keep big installations light. A device outside the zone filter does not appear in lists and is not followed live.

### Actions

- **Device: turn on / off / toggle**
- **Device: dim level**: set, increase or decrease in %
- **Light: colour**: pick a colour; sets hue and saturation
- **Light: colour temperature**: 0 = cool, 100 = warm
- **Thermostat: target temperature**: set, increase or decrease
- **Device: adjust a number capability**: steps any number up or down from its current value; made for encoders
- **Device: set any capability**: everything else, such as speaker next/previous, volume, curtains or device modes. On/off values are `true`, `false` or `toggle`; levels that are shown in % (dim, volume, hue, saturation, temperature, curtain position, also on sub-channels such as `dim.output2`) are given in %.
- **Flow: start**: standard and advanced flows that can be started (flows with a _This flow is started_ trigger, or with no trigger)
- **Mood: set**
- **Homey variable: set**

### Feedbacks

- **Device is on**
- **Device is unavailable**: Homey cannot reach the device
- **Device capability compares to a value**: =, ≠, >, ≥, <, ≤ or _is one of_ on any capability. _Is one of_ takes a comma separated list, for example `heat, auto`
- **Several devices are on**: one feedback for a group of devices, true when all, at least one or none of them are on. Add or remove devices in the list instead of stacking one feedback per device
- **Several devices: capability compares to a value**: the same comparison on several devices at once, with all, at least one or none of them matching. Example: all disco lights dimmed to at least 50 %
- **Device capability value**: reports the value itself (levels in %), for feedback variables in Buttons and value feedbacks in Companion
- **Connected to Homey**: the realtime connection is up

### Variables

One variable per exposed capability (see _Variables for_) of every device in the chosen zones, named `<zone>_<device>_<capability>`, for example `$(homey:kitchen_ceiling_light_onoff)`. Levels such as dim and volume are in %.

Also:

- `$(homey:var_<name>)` for every Homey logic variable
- `$(homey:connected)`: `true` while the realtime connection is up
- `$(homey:homey_name)`: the name of the Homey

### Presets

One group per zone with a toggle for each device that switches on and off (green while on, grey while unavailable, with the dim level for dimmers), dim up/down buttons for dimmers, and a temperature button for thermostats. Further groups hold a button for each flow that can be started and each mood.

### Encoders

Each device in a zone gets encoder-ready presets: turning steps the level, pressing toggles.

| Preset                                   | Turn                               | Press                         |
| ---------------------------------------- | ---------------------------------- | ----------------------------- |
| _Device: dim (encoder)_                  | dim −/+ 2 % per click              | on/off                        |
| _Device: volume (encoder)_               | volume −/+ 2 % per click           | mute on/off (red while muted) |
| _Device: position (encoder)_             | curtain position −/+ 5 % per click | –                             |
| _Device: temperature (press or encoder)_ | target −/+ 0.5° per click          | +0.5°                         |

Turning fast is safe: while a write to a device is still running, further clicks only update the target, and the module sends the latest level when the device has answered. The level ends where the clicks add up to, without a write per click.

The action **Device: adjust a number capability** steps any number up or down from its current value (volume, curtain position, colour temperature, and so on), in the unit Companion shows.

#### In Bitfocus Buttons

Buttons offers two ways for an encoder to drive a button. For Homey, **Left and Right** is the right choice in nearly every case:

- **Left / Right** (recommended): put _Device: dim level_ with _Decrease by_ on **Left** and _Increase by_ on **Right** (or _Device: adjust a number capability_ with a negative and a positive step). Every click starts from the device's real level, so the encoder never jumps when someone dims from the Homey app, a wall switch or a flow.
- **Encoder** (absolute): set **Min** `0`, **Max** `20`, **Display** _Start_, and give _Device: dim level → Set to_ the value `$(self.encoderValue) * 5`. The Stream Deck Studio ring then shows a bar in 21 steps. Buttons counts from its own number, so the level jumps if it was changed elsewhere; use this only when Buttons is the only thing that dims that light.

To show the live level on the button, use the variable, for example `$(HomeyPro.<zone>_<device>_dim)%` (with _HomeyPro_ being the connection's variable key), or, for any capability, add a **Feedback** variable on the button's **Variables** tab with **Device capability value** and show it with `$(self.state.<name>)`.

Dropdown fields such as the mood in **Mood: set** can be turned into an **Encoder Selector** in Buttons, to dial through the moods.

### Troubleshooting

- **Homey rejected the API key**: create a new key and paste it again.
- **The API key may not …**: the key lacks a right. Edit it in Homey.
- **Cannot reach Homey**: check the IP address, that the Homey is on, and the firewall between Companion and Homey. Try the cloud connection to rule out the network.
- **Realtime updates unavailable** or **lost**: buttons still work and update at the poll interval (unless it is 0). The module tries to reconnect every 10 seconds.
- **A zone filter is set but the API key may not read zones**: give the key the zones right, or clear the filter.
- A device was renamed or moved to another zone: variables follow the new name. Update buttons that use the old variable name.
