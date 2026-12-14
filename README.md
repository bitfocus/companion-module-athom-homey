# companion-module-athom-homey

A [Bitfocus Companion](https://bitfocus.io/companion) and [Bitfocus Buttons](https://bitfocus.io/buttons) connection for the **Athom Homey Pro**.

It reads every device, zone, flow, mood and logic variable from the Homey Web API and keeps buttons in step with the real device state over Homey's realtime connection, falling back to polling when realtime is unavailable.

- Actions: on/off/toggle, dim, light colour and temperature, thermostat target, any settable capability, start flow, set mood, set Homey variable
- Feedbacks: device on, device unavailable, compare any capability (also "is one of"), several devices on, compare a capability on several devices, capability value, connected
- Variables: every capability of every device in the selected zones, plus Homey variables
- Presets: per-zone toggles, dimmer and thermostat buttons, flows and moods

See [companion/HELP.md](./companion/HELP.md) for setup and use.

## Development

```sh
yarn install
yarn test        # unit tests for the model helpers
yarn check       # validate the manifest
yarn package     # build pkg/athom-homey and athom-homey-<version>.tgz
```

Realtime uses the same Socket.IO session as the Homey web app: connect to the Homey, `handshakeClient` with the API key and Homey ID, open the returned namespace, then `subscribe` to `homey:manager:devices` and `homey:manager:logic`. Device changes arrive as `device.update` events carrying the full device.

The module talks to the Homey Web API directly with `fetch` and `socket.io-client` (MIT). It does not bundle Athom's `homey-api` package, whose licence is proprietary.

## Licence

MIT
