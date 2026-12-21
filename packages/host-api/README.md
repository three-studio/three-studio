# @three-studio/host-api

The contract between the desktop app of [Three Studio](https://github.com/three-studio/three-studio) and
its windows: what a window may ask of the host — open a project, list its assets, export a build, drive a
device — the channel each call crosses on, and the handler the host owns for it.

The window's side and the host's side compile against this one package, so a call without a handler, or
a handler for no call, does not build. It depends on `@three-studio/core` alone, for the payloads it
carries.

```bash
npm install @three-studio/host-api
```

## License

MIT
