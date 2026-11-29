# Tasks

The Chat composer’s Task pill opens `/tasks`. A thread has its own address at
`/tasks/<id>`. Signed-in users land on the task composer. The guest introduction
uses Gemini’s signed-out Tasks artwork and layout, and Get started opens the local
composer. The shell owns navigation back to Chat.

The first switch from Chat keeps the outgoing composer visible while Tasks loads.
The shell keeps one glow layer mounted when the Task pill returns to Chat,
including while Chat's first import is pending. The mask's two color stops
change over 500ms in both directions between the empty composers. Each workspace
accent uses the color difference measured on Gemini's blue Chat and Task glows.
A direct visit uses the glow entrance animation. Session controls and their
styles load on a thread address.

`src/harness/` is a snapshot of Willow Spark’s Codex harness. Tasks owns its
turn loop, prompt overlays and runtime. The source and license of the vendored
Codex inputs are recorded in `src/harness/upstream/MANIFEST.json` and `LICENSE`.
Review future upstream updates independently for each app.

`tasks-store.ts` saves one history per local workspace scope and thread. Runs
outlive route changes, with a Web Lock per thread. Uploads are stored in Tasks'
IndexedDB and generated files in OPFS under `willow-tasks/<scope>/<thread id>`.
Model and connector settings come from Willow’s shared provider and app settings.

Each assistant message owns its public activity, plan, and terminal status.
The in-reply chevron expands that turn's activity. The status pill shows the
latest turn's plan in a 400px docked panel on desktop or a 456px bottom sheet
at phone and tablet widths (up to 960px). The conversation menu owns pin,
rename, and delete. Private reasoning and tool payloads stay out of the UI.

The sidebar lists tasks alongside chats under All. Each task row opens its thread
address and supports pin, rename, and delete. The session uses Chat's scrollbar,
composer fade, and streaming Markdown reveal. Reopening a saved thread shows
its answers immediately. Sending a prompt positions it at Chat's reading offset
(72px on desktop, 112px at compact widths). The latest turn fills the available
height above the composer, so streamed activity and text occupy the reserved space.
