# @three-studio/project

A project of [Three Studio](https://github.com/three-studio/three-studio) on disk: its `project.json`, its scenes
and its assets, read and decoded, and written whole or not at all; what an import copies and scales, the scripts it
compiles, and the builds it exports.

It is Node and nothing of Electron: the desktop app runs it in its main process, and its tests run it as it is.
It depends on `@three-studio/core`, for the formats, and on `@three-studio/host-api`, for the payloads a window
gets; and on `esbuild`, `sharp` and `meshoptimizer`, which compile the scripts, scale the images and compress the
geometry.

```bash
npm install @three-studio/project
```

## License

MIT
