# @three-studio/cli

Builds a project of [Three Studio](https://github.com/three-studio/three-studio) for the web from a terminal or a CI:
the same files the editor exports, byte for byte, with no window and no Electron.

```bash
npx @three-studio/cli build . --out dist
```

It needs Node 22.12 or later, and nothing else.

| Command | What it does |
| --- | --- |
| `build <project> --out <folder> [--profile <id>]` | Builds the project's active build profile, or the one of that id |
| `check <project>` | Reads every scene, sidecar and document, looks for everything they name, and compiles the scripts. Builds nothing |
| `verify <folder>` | Compares a build with its `files.json`, and names each file changed, gone or added since |

What was asked for goes to stdout; the steps, the warnings and the refusals go to stderr. It leaves with `0`; with `1`
when the answer is no — a project or a build refused, an error found, a file that differs —; and with `2` when the
command is badly written.

**Its version is the editor's.** It reads the projects of its own version, and refuses one of another format by naming
both. [Three Studio's README](https://github.com/three-studio/three-studio#-command-line) has the few lines of a CI, and
what a project has to commit for them.

## License

MIT
