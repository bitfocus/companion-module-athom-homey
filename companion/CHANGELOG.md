# Changelog

## 1.0.1

First stable release.

- New feedback _Several devices are on_: one check for a group of devices (all, at least one or none of them on), chosen in a multi-select list. Adding or removing a device no longer means adding or removing a feedback.
- New feedback _Several devices: capability compares to a value_: compares the same capability on several devices, with all, at least one or none of them matching.
- _Device capability compares to a value_ has a new operator _is one of_ with a comma separated list, for example `heat, auto`.
- A feedback that follows several devices is re-evaluated when any of them changes, and only then.
- Realtime updates now work after the connection is pointed at a different Homey: the realtime session uses the Homey ID of the Homey it reaches, not the one stored earlier.
- Runs on Node 26 (needs Companion 5.0 or later).

## 0.3.1

- Encoders: writes to the same device capability are merged while one is in flight, so a fast turn sends a few writes ending on the right level instead of one per click.
- New action _Device: adjust a number capability_: steps volume, curtain position, colour temperature and other numbers from their current value.
- _Set any capability_ accepts `toggle` for on/off capabilities.
- New value feedback _Device capability value_, for feedback variables in Buttons and value feedbacks in Companion.
- Encoder presets per device: dim, volume (press mutes), curtain position and thermostat, with turn and press actions.
- HELP: how to use encoders in Buttons (Left/Right versus Encoder).

## 0.3.0

Fixes from a full code review.

- Realtime: a failed refresh right after connecting no longer starts an endless reconnect every 10 s. Closing a session on purpose no longer counts as a lost connection, an old connection attempt can no longer close a newer one, and only one reconnect runs at a time.
- Changing the address while the module is still loading no longer mixes data from the old Homey into the new one.
- A rejected API key no longer retries every 5 s; the module waits for a new key.
- Realtime no longer depends on the Homey variables right; variables, zones, flows and moods are followed when the key allows it.
- Zones, flows, moods and Homey variables (including renames and deletions) update without a restart.
- Quick repeated presses of toggle, dim up/down and temperature up/down now build on the value just sent instead of the value before it.
- Device subscriptions can no longer be set up twice for the same device.
- Sub-capabilities such as `dim.output2` are shown and set in % like their base capability.
- The status no longer flips between two messages while Homey is unreachable.
- Device and flow lists may take up to 30 s to download; large homes poll at most every 30 s.
- Presets: zones with the same name no longer merge and are labelled with their parent zone ("Basement › Living room"); device names containing `$(` are shown as text.
- Homey variables with names that differ only in punctuation get separate variables.
- Clear errors when an action runs while not connected, for colours that are not a colour, and for unknown flows; thermostat steps are rounded.

## 0.2.1

- Presets: toggles for devices that cannot dim showed `$%`; they now show only the name. (Regression in 0.2.0.)
- Presets: names are wrapped at spaces and the text size is chosen so the name fits, so words are no longer split mid-word or cut off.
- Momentary buttons (such as _refresh battery_) are no longer exposed as variables.

## 0.2.0

- Value changes are followed per device (`homey:device:<id>`). The device manager stream alone does not report every value change, so 0.1.0 could miss updates.
- Only devices in the zone filter are subscribed to.
- Unchanged values are not sent again between rebuilds; changes are sent in batches of 100 ms.
- A device change re-evaluates only the buttons that follow that device.
- New setting _Variables for_: control and status (default), all, a custom list, or none.
- New setting _Variable names_: by zone and device name, or by device id.
- _Set any capability_ and _Device capability compares to a value_ now have separate device and capability fields. Buttons made with 0.1.0 are upgraded automatically.

## 0.1.0

- First version: devices, zones, flows, moods and Homey variables, realtime updates, local or cloud connection.
