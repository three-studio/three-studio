# @three-studio/project

A project of [Three Studio](https://github.com/three-studio/three-studio) on disk: its `project.json`, its scenes
and its assets, read and decoded, and written whole or not at all; what an import copies and scales, and what a game
made of it holds.

It is Node and nothing of Electron: the desktop app runs it in its main process, and its tests run it as it is.
It depends on `@three-studio/core`, for the formats, and on `@three-studio/host-api`, for the payloads a window
gets; and on `sharp`, which scales the images. A kind of asset a module brings has its copies made by the module.

```bash
npm install @three-studio/project
```

## License

MIT
