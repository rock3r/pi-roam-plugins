# Pi provider bridge

Generic wrapper that loads any Pi coding-agent provider extension (`pi.registerProvider(id, config)`) configured on your Pi and bridges its OAuth or API-key sign-in, model catalog/refresh, and custom `streamSimple` / built-in `pi-ai` streaming into Pi Roam.

## Configuration

Create `rock3r.pi-provider-bridge.json` in your Pi's config directory (for example `~/.config/pi/server/default/rock3r.pi-provider-bridge.json`):

```json
{
  "extensions": [
    {
      "module": "/path/to/my-pi-provider/index.ts",
      "provider": "my-provider",
      "name": "My Provider"
    },
    {
      "module": "/path/to/another-provider/index.mjs"
    }
  ]
}
```

Each entry in `extensions` supports:

- `module` *(required)*: local path (`/…`, `~/…`) or package specifier exporting a Pi extension factory (`export default function (pi) { pi.registerProvider(…); }`).
- `provider` *(optional)*: filter to one provider ID registered by the module. When omitted, every provider registered by the module is bridged.
- `name` *(optional)*: display name override in Pi Roam's UI.
- `deviceCode` *(optional, default `true`)*: prevents opening a blank browser tab ahead of an OAuth URL.

## Usage

Once configured, open **+ New → Pi provider extension** in Pi Roam (at Global or any workspace), pick one of the configured extensions, and complete its OAuth or API-key sign-in. Credentials are stored encrypted in Pi Roam's Secrets vault, and models refresh automatically every 4 hours (or on demand in Settings).
