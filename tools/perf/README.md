# The performance harness

Measures what the editor, Play, a device and an exported game cost — time, memory, draw calls — on generated
projects, so that a change can say what it did to them in numbers rather than impressions.

It measures the **production build**: the bundles `electron-builder` packages, run unpackaged by the Electron
binary. A development build (unbundled modules, React's development build, the Vite client) says little about
what ships, and a packaged app costs a minute and 400 MB of scratch per launch for numbers that do not differ.

## Running it

```sh
npm run perf
```

builds the production bundles and the command line (`npm run build`), then runs `tools/perf/run.ts` under its
own Vitest config (`tools/perf/vitest.config.ts`): one worker, one scenario after another. It launches the
editor some sixty times and Chrome a few, each in the background and without taking the focus, so the Mac
stays usable — but an idle Mac measures better, and the run records the load average.

Every launch gets its own application data (`--user-data-dir` inside the run's folder), so a run never reads
or writes `~/Library/Application Support/Three Studio`.

The harness's own tests — the generators, the statistics, the CDP decoding — are in `test/` and run with
`npm test`.

## How a launch is driven

- **The editor** (`launch/electron.ts`): the Electron binary on `apps/desktop`, under the smoke harness
  (`STUDIO_SMOKE=1`, the project given, a setup that holds the window up until the driver sets
  `window.__perfDone`), with `--remote-debugging-port`, and in the *uncapped* mode
  `--disable-frame-rate-limit --disable-gpu-vsync`. Its own process group, ended whole on failure; its output
  in `<run>/logs/<label>.log`, where the harness prints `[smoke] renderer errors:`.
- **Attached once the editor's document has committed.** The page target exists before that document does,
  and running script in the empty one it starts with — `Runtime.evaluate`, `Runtime.enable` — makes
  Electron's sandboxed preload fail ("Cannot destructure property 'preloadScripts' of
  'binding.startupData'"), which the harness counts as a renderer error. `Page.getFrameTree` runs no script;
  polled until the frame is the editor's, it lets the driver in about a quarter of a second after
  navigation, well before a scene is drawn.
- **A second window, and the focus.** `openBeside` opens another scene of the project in a window of its own and
  attaches to its page; the smoke harness counts the first window's errors only, so the scenario reads the second's.
  A harness window never takes the focus, so `raiseFocus` has the main process hear that its first window did,
  through the main's own inspector (`--inspect`, for a launch given an `inspectPort`): the app keeps no door for it.
- **Page functions** (`page/`) are TypeScript, typechecked against the editor's own declarations
  (`packages/editor/src/devtools.ts`) and the harness's (`page/globals.ts`), and run with `toString()` through
  `Runtime.evaluate`. Each is whole in itself: no import but types, nothing from its module's scope.
  `test/pageFunctions.test.ts` holds every one to that.
- **Chrome** (`launch/chrome.ts`), for exported builds: `open -g -n` on a fresh profile in the run's folder, so
  every launch is a first visit behind the person's work; served from `127.0.0.1` (`launch/serve.ts`). What a network
  adds is read apart, in launches of their own: the same folder gzipped, on a Chrome held to 10 Mbit/s and 40 ms
  (`slowFirstFrame`).

## The projects

Each scenario writes the scratch projects it measures, with the app's own code (`generate/projects.ts`): the
layout from `createProject`, sidecars and asset ids from its first look at `assets/`, scenes from `createScene` and
`saveScene`, models through `writeGlb`. Deterministic in everything measured; only the ids are random.

| Recipe | What | Written in |
|---|---|---|
| `render` | September's scene: 3 000 props on a 60 × 50 grid (6 shapes × 6 colours, 36 batches), a ground, a shadowed sun, 90 × 90 water, a main camera, the analytic sky; 3 005 entities, 5.4 MB | 0.1 s |
| `body` | the `render` scene and one box that falls: the game that needs physics, exported beside `render`'s | 0.1 s |
| `large` | 1 000 groups of 9 low-poly children on a 40 × 25 grid, a ground, a sun, a camera; 10 003 entities, 17 MB | 0.3 s |
| `assets` | the starter scene, a second empty one for a second window, and 3 000 16 × 16 PNGs of distinct colours, in 30 folders, every one shipped by its build profile; beside it `big.png`, 8192², which each launch imports at the default Max size | 4 s |
| `geometry` | one GLB, 331 MB: 30 groups × 50 meshes, each its own displaced 71 × 71 grid (float positions, normals and uvs, 16-bit indices), 8 untextured materials; about 15 million triangles; loaded as written | 6 s |
| `textures` | one GLB, 66 MB: 8 quads, each material with a base colour, a normal and a metallic-roughness PNG of 4096²; the default import caps them at 2 048 | 8 s |
| `scripted` | scenes `A` and `B` (100 props and a `Director` each), `Loading` (a spinning cube), `Heavy` (the `render` field); 50 ballast scripts of 200 lines on entities of `A`; no loading scene set | 0.3 s |
| `dynamics` | the scene `Dynamics`: 1 000 boxes on a 40 × 25 grid, resting on a solid floor, each a mesh, a dynamic Rigid Body, a box Collider and the script `Spin`; a sun, a main camera; and the prefab `Crate`, a box that falls, which scenario 4 instantiates through the running world | 0.2 s |
| `modules` | a scene per feature that puts something in one, kernel's or module's: the base scene — a box, a sun, a camera — and what its bench says (`test/bench/features/`, `modules/<id>/test/bench.ts`), with the files the benches name | 0.4 s |

Times on an M1 Pro. Two recipes depend on the import pipeline, and say so:

- **`geometry` is loaded as written.** A new model above 2 MB is loaded through a copy whose geometry is
  quantised and meshopt-encoded, a quarter of the size. Right after the scan that makes its sidecar, the
  generator turns `compressGeometry` off, removes the copy, and scans again, which writes the `.none` marker:
  the editor, Play and the export read the source. A change to those rules fails the generators' test first.
- **`textures` keeps the default import**, which is what a user gets: the generator's scan caps its images at
  2 048, and the editor, Play and the export load that copy.

## One module at a time

Scenario 8 reads what each feature costs alone, those still in the kernel and the modules, which it finds on disk as
`test/moduleCosts.test.ts` does. That test holds what no machine changes — garbage, memory given back — and this one the rest,
as `modules.<id>.*`:

- **Its weight**, in the player and in the editor's window: the characters its sources wrote in the bundles, as their source maps
  say. The player that ships has no map, so the scenario builds it again with some. `base` is the kernel: what no feature owns,
  three's own build aside.
- **Its scene**, against `base`'s, in a launch of its own: the first Play of a window, a frame in the edit view and in Play, what is
  held, and what destroying its entities gives back.

A feature with nothing to put in a scene is weighed alone.

## Options

| Variable | Effect |
|---|---|
| `PERF_OUT=<folder>` | Writes the run's report there, `<date>-<commit>-<label>.md` and its `.json` twin, compared with the newest run already in it. Without it the report is printed, and both files stay in the run's folder |
| `PERF_LABEL=<label>` | Names the run in its file name and its title; `run` otherwise |
| `PERF_LAUNCHES=<n>` | Measured launches per scenario; three otherwise |
| `PERF_SHOTS=<folder>` | A capture per reading, for checkpoints |
| `PERF_SCRATCH=<folder>` | The run's folder, kept whole at the end, with each scenario's prepared projects: the next run of this tree there goes straight to its measured launches |
| `PERF_RESULT=<file>` | The run's result JSON, alone: what an A/B reads from the other tree |
| `PERF_AGAINST=<commit>` | An A/B against that commit (below) |
| `-t S3` | One scenario, or several: `-t "S1 —\|S3 —"` |

These, the `vitest.config.ts` path and the result JSON — metrics by name, each with its kind, its unit and its
launches — are the interface an older tree keeps: later versions add variables and metrics, and none renames these.
A tree reads another's result through a decoder that leaves out a metric of a kind it does not know, and calls one
the other lacks *not comparable*.

## Reading a run

Each metric is one of four kinds:

- a **count** must stay identical: draw calls, triangles, bytes over IPC, chunk sizes. A count that moves is
  *changed*, and the feature that moved it says why;
- a **timing** or a **memory** is judged on its median over the launches, against the previous run's: within +5 %
  it is *ok*, beyond it *suspected* (D23). JS memory is the V8 heap plus the ArrayBuffers behind it;
- a **reported** value — a p95, a maximum, a growth, an allocation rate — is shown, never judged.

A frame of scenarios 3, 4 and 8 is two timings, each a mean over two seconds, since the page's timer steps by a tenth of a
millisecond and a light scene's frame takes nine of them: `frameMs`, how long it takes, by the slower of the page, which makes it, and
the GPU, which draws it; and `cpuMs`, how long the page's thread works in it. What a change to the code costs is in the second:
while the GPU is the slower of the two, the first does not move.

The previous run is the newest run JSON in `PERF_OUT` by its finish; an A/B's twin is never taken. Timings and
memory are *not comparable* when the machine, the system, Electron's Chromium, Chrome, three, the power source or
Low Power Mode differ, or the scenario's window: an A/B decides then.

## Confirming a breach

A suspected breach does not stop a feature: one launch of a busy Mac moves a median by 5 %. The run prints the
command that confirms it, an A/B against the previous run's commit:

```sh
PERF_AGAINST=<commit> npm run perf -- -t "S3 —"
```

The A/B makes a worktree of that commit inside the run's folder, its `node_modules` this tree's, builds it, and
alternates launches: the other tree's own harness for one (`PERF_LAUNCHES=1`, `PERF_RESULT`, its own
`PERF_SCRATCH`), then this tree's, started the same way, as many pairs as a run has launches. Each launch is a
process of its own on both sides: a launch run in the A/B's own process found it warm — its JIT, its heap, the
scenarios before — where the other tree's started cold, and on the same commit the warm scan of 3 000 assets came
out a fifth apart. Each tree prepares its projects once, in a pair 0 that is thrown away — that launch shares its
process with the generation and the warm-up launch, and S1's Play came out 16–19 % slower in it — and keeps them
between its launches: an A/B takes about two and a half times what it confirms. A breach that holds on the
paired medians is *confirmed*, and only a confirmed one stops a feature until the user decides; a count needs no
confirmation. Each tree measures with its own harness and its own generators: an older tree may read another
format, or other editor internals.

The A/B writes `<date>-<commit>-ab-<other commit>.md` and its twin beside the run's own report, which is made of
this tree's side of the pairs. Run against this tree's own commit, an A/B measures each metric's noise — how far its
paired medians fall apart on identical code — which the baseline records and later reports show beside each change.
Not the largest difference within a pair: with six launches a metric, one launch out of line put a dozen timings past
half the budget whose medians agreed. A metric whose medians fell further apart than half the budget on the baseline
is reported, not judged; its declaration says by how much.

## Traps

- **September's: a layout saved by one launch decides the next.** The editor saves the dock's layout as it loads,
  and a layout comes back two pixels off: the edit canvas grew 4 × 2 device pixels a launch, the GPU memory with it.
  Every launch removes the harness's `layouts.json` first.
- **September's: a frame held to the display measures the display.** At 120 Hz a median frame time does not move
  until a frame misses its slot; frame costs are read *uncapped*.

Each of these cost a run before it was known.

- **The uncapped mode crashes the first GPU process.** On Electron 43, `--disable-frame-rate-limit` makes the
  GPU process exit at start (`GPU process exited unexpectedly: exit_code=11` in the launch's log). Chromium
  starts another before the editor asks for a device, and the editor runs as it should: no renderer error,
  the frame no longer held to the display. Every uncapped launch reports one (`gpuProcessCrashes`); one in a
  display launch, or two in any, is a real crash.
- **Uncapped, a page faster than the GPU runs ahead of it**, at its own pace, until the GPU's queue is full and holds it back:
  one second later, or three when the two are close. Frames counted in the page meanwhile gave the faster of two trees the
  longer one, 3.44 ms against 3.14 where both settle at 3.45, and an A/B *confirmed* a loss where the page's work had gone from
  2.7 ms to 1.6. Held back, the page waits inside its script, whose duration read the same before and after. `frameCost`
  (`scenarios/readings.ts`) reads the GPU's clock beside the page's, and the time its thread works.
- **Uncapped, the compositor never captures.** `Page.captureScreenshot`, with or without
  `optimizeForSpeed`, and the screencast never answer in that mode. A capture of an uncapped launch reads the
  canvas instead (`toDataURL` inside a frame callback, before the frame is presented).
- **No CDP call is unbounded.** Every `send` refuses after its timeout (60 s unless the call says otherwise),
  so a call that never answers fails its launch, not the run: unbounded, the run waited for Vitest's
  half-hour timeout and left the editor running behind it.
- **A frame callback's argument is when the frame began.** A frame whose callbacks a long task held up began
  before whatever was called during that task — stamped with its argument, the player's first frame came
  before Play was pressed. Stamp with `performance.now()` inside the callback.
- **`pgrep -f` and `pkill -f` read a pattern opening with `--` as an option**, fail, and match nothing. A
  pattern such as `--user-data-dir=…` goes after `--`.
- **A locked screen ends a launch ten seconds in.** A locked Mac turns its display back off ten seconds after
  anything wakes it — the run's own `caffeinate -u` does — and nothing holds it on, `caffeinate -d` included. When
  the display goes off, the debugging connection of the launch under way closes: `Runtime.evaluate: the connection
  closed`, with no renderer error and nothing in the launch's log, at the same point of the same scenario every
  time. An editor launched alone lives through it and goes on drawing, so the launch is not what to look at. A run
  asks the IO registry before it starts (`IOConsoleLocked`), and refuses a locked screen in so many words.
- **Vitest's environment is not the shell's.** Vitest sets `NODE_ENV=test` and Vite's `import.meta.env` (`MODE`,
  `DEV`, `PROD`, …) on `process.env` before the run, and a process the harness starts inherits them. A `vite build`
  under `NODE_ENV=test` keeps the bundles' development branches: the first baseline's other tree, the same commit,
  shipped a player chunk 101 bytes larger, and every count of S7 read *changed*. What the harness starts gets the
  shell's environment (`shellEnvironment`).
