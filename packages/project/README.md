# @three-studio/project

A project of [Three Studio](https://github.com/three-studio/three-studio) on disk: its `project.json` and its
scenes, read and decoded, and written whole or not at all.

It is Node and nothing of Electron: the desktop app runs it in its main process, and its tests run it as it is.
It depends on `@three-studio/core`, for the formats, and on `@three-studio/host-api`, for the payloads a window
gets.

```bash
npm install @three-studio/project
```

## License

MIT
