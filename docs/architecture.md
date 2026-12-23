# Architecture

The editor and its document run in the browser. Static assets come from S3 and CloudFront, a small
relay on EC2 carries messages between peers and stores nothing, and IndexedDB keeps a copy on each
device. Agents work in a room through MCP tools on the relay, which holds that room's canvas in memory
while they do. Coding agents can also edit a local `.arconis` file through the
standalone Node CLI, with optional stdio MCP and no account or network requirement.

The [architecture diagram](diagrams/architecture.arconis) shows the deployed system and what the
hosted MCP endpoint exposes to a model. Open it in Arconis or read it with the CLI.

User workflows are in the [documentation index](README.md). Source paths below are relative to
`frontend/src/`. The [ADR index](adr/README.md) distinguishes accepted, proposed and superseded
records; proposed records can describe implemented behavior while awaiting owner approval.
Alternatives in those records come from recorded requirements, implementations or owner decisions.

## Document model

Yjs holds the canonical document ([ADR-0001](adr/0001-yjs-canonical-maxgraph-projection.md)), and its
items are the canvas language's items field for field ([ADR-0014](adr/0014-one-canvas-language.md)).
`document/types.ts` declares them. Each item is a map keyed by a short id people can type, holding its
type, a `Y.Text` name, a subtitle, its holder (`inside`), box, stacking order, a named style and a look
in plain terms, and by type a stencil, icon, line ends and ports, points, a picture or a deck and slide
number. Every item, lines included, also carries the fields in `language/fields.ts`: `locked`,
`collapsed`, `jump`, `tags`, `marker`, `task`, `link`, `sources` and who last edited it. `CanvasDocument`
names its `author` as the editor on every write that changes an item, an agent session names
itself after each write, and opening a file keeps the editors the file names. Named styles
and comments sit in maps beside the items. Undo tracks local origins, so remote edits stay
independent of a participant's undo history. Records a peer writes in an unknown shape are ignored.

Ordinary item state is complete: flags are booleans, tags and properties are collections, and
marker/task states include `none`. Kept layout distinguishes a free frame from a complete row,
column or grid arrangement. The peer reader supplies these values for omitted wire fields.
Authored appearance remains a sparse override map because omission means inheritance; resolving
it produces a complete semantic appearance. Parser records distinguish preserving text from
setting it, automatic from named identities, and references from inline declarations.

A 3D scene is a named collection of solid records in the Yjs `scene-solids` map. Keys combine
the scene and local solid ID so concurrent additions merge. Each `view3d` canvas item owns
a scene reference and an orthographic camera. The geometry projection resolves generic boxes,
physical stock dimensions and world-axis face alignments, then paints visible polygons in depth
order. The canvas, inline orbit surface and picture export use the same projection. The file
writer carries the referenced scene and physical dependencies when exporting a selection.
A same-room clipboard paste binds its panels to the live scene. A portable import remaps
colliding scene and part IDs together. Each physical piece has one placement per scene.
When offline edits place the same piece twice, the lowest solid ID in code-unit order wins.
Readers omit placements whose stock was deleted and clear unavailable alignment and camera
targets. Yjs retains the underlying records so undo can restore their relationships.

Built-in extension modules are independent authoring tools on the shared canvas. Register a
module's stable ID, label, default and metadata key in `document/modules.ts`. Settings uses
that catalog to write `module <id> on|off` through the canvas language. Each module has its own
Yjs metadata key so edits to different switches merge. Woodworking retains its original key
and language spelling for existing rooms and files. Full document exports record the choices.
Selection exports omit them.

Each module registers its stencil library, inspector, navigation panel or workspace tools in
`components/modulePanels.ts`. UI hosts mount the contributions for their slot. Commands declare their owning module in
the command table. The palette, menus and shortcuts share command availability. Direct input
gestures consult the same module setting. Rendering, imports and physical calculations operate
on the document even while a module's authoring controls are hidden.

Woodworking stores physical pieces and operations in the document's
`woodworking-parts` Y.Map. Each record has a kind and shared fields for its authored
dimensions and relationships. The canvas language declares these records with `part`.
A placement carries `depicts` with a physical ID and projection. Each placement
owns its drawing position. The physical record supplies stock dimensions and fitted
lengths across placements. Files carry the physical dependencies of a selection.
The browser and agent reads derive cut lists from these records.

`sources` holds repository-relative path/opaque-anchor pairs on any item. The
shared field writer adds/removes them, canonical printing sorts them, and ordinary
document persistence and portable copies retain them. They are separate from
the item's navigation `link`. The inspector edits metadata only, with no source
filesystem or viewer. Repository agents pair each relationship with a real source
comment naming the diagram path and stable item ID, using their normal editing
tools; Arconis neither rewrites those comments nor derives a reverse index in
their place. See [repository links](agents.md#repository-links-for-coding-agents).

- **Geometry.** Box positions and line and drawing points are world coordinates, and only maxGraph
  uses holder-relative geometry ([ADR-0004](adr/0004-canonical-world-geometry.md)). A line's `x` and
  `y` place its label.
- **Files.** A file is the whole canvas written in the canvas language, with picture bytes at the end.
  `files/canvasFile.ts` supplies its model/language codec; `files/canvasFiles.ts` owns portable
  picture preparation, hash renaming and import/export sequencing. Its picture and render callbacks
  do not require a room or graph implementation. `files/download.ts` owns browser downloads.
  A PNG export holds the same text in a compressed text chunk (`document/pngCopy.ts`), and its picture
  is the graph's draw pane rendered offscreen at an export scale (`editor/pngExport.ts`). Opening a file
  keeps its ids where they are free.
- **Stacking.** Each item's `order` sets its stacking position, with its id breaking ties, because
  `Y.Map` iteration differs between peers.
- **Layers.** The `layers` map holds content layers' names and stacking orders
  ([ADR-0017](adr/0017-content-layers.md)), and an item's `layer` names its own; an empty id is the
  base layer. `document/layers.ts` resolves an item's layer from its outermost holder, orders
  slides, then each layer, then markup for the projection, and computes what a person's hidden
  layers take off their graph. `document/layerCommands.ts` plans create, rename, move, merge,
  delete and move-to-layer once for both the editor and `language/layerWriting.ts`.
  `CanvasDocument.patch` keeps the layer of an item leaving its holders. `editor/layerView.ts`
  holds each person's hidden layers and active layer, which `CanvasDocument.build` applies to new
  top-level objects; picture exports cover only what that person sees.
  A layer record's `locked` is shared. The projection marks what a locked layer holds, and the
  renderer and stylesheet take the pointer off those cells, so clicks reach what is beneath; the
  selection model refuses them, and the language still writes them.
- **Room defaults.** The `meta` map names the room's default layer and its opening object.
  A person's active layer is the default until they choose one or add an object, and a locked
  layer is never the default. `editor/openingView.ts` takes a newcomer's view to the opening
  object, a jump point, as the room's content first arrives, unless their link names another.
- **Lines.** A line names the items at its ends and any ports where it attaches. A line with a missing
  end stays in Yjs, hidden from the graph, so out-of-order updates can complete it.
- **Holders.** `inside` relates contents to their holder while preserving world coordinates.
  Workspace placement uses `document/capabilities.ts` to choose eligible boxes; ordinary panels hold
  ink paths, while markup stays outside workspace containment. A group's
  frame follows its members; everything else keeps its size. Cycles break deterministically during
  projection. A band marks a span behind the items it covers and holds nothing.
  `document/relations.ts` owns deletion closure over holders, line anchors and incident links.
  Document commands, language drafts and graph mutation capture apply that same policy; graph
  capture first accounts for surviving cells' new parents, so ungrouping preserves their contents.
- **Arranged frames.** A frame or group with an `arrange` keeps its members in a row, column or grid,
  in the order they sit, and sizes itself to them. Whoever edits rearranges: the writer after each
  write, and `editor/arrangements.ts` after each of a person's own edits. Arranging is deterministic
  and settles in one pass, so peers' results agree.
- **Junctions.** A junction is a node with the `junction` stencil where lines meet, which lets several
  lines share a trunk.
- **Slides.** A slide is a box item with a `deck` name and a `slide` number
  ([ADR-0016](adr/0016-slides-are-canvas-items.md)). `document/slides.ts` orders a deck's slides by
  number then id, numbers a new slide after the deck's highest, and gives it the deck's size and a
  place behind everything. A slide is a viewport and holds nothing: `document/capabilities.ts`
  excludes it from placement, the writer places a slide block's items over it at the top level,
  and `CanvasDocument` reads a stored holder that names a slide as the top level. A deck has no
  record of its own. Its slide 0 is its template: `editor/templates.ts` computes, on every
  projection, copies of the top-level workspace items centred within the template, with their
  contents, under each other slide of the deck. The copies exist only as graph cells that
  mutation capture skips and nothing can select, hold or connect to.
- **Topics.** Branches and references are line types, and a line joins them through an anchor node
  kept at its midpoint ([ADR-0010](adr/0010-topics-as-general-abilities.md)). `document/relations.ts`
  holds the tree, layout and alignment logic.
- **Look.** `document/appearance.ts` distinguishes sparse authored looks from effective semantic
  defaults, resolving named styles and item overrides for controls, preview, measurement and rendering.
  `document/capabilities.ts` owns repeated eligibility and geometry constraints. Adapter-specific
  behavior remains explicit: numeric sizing and collective transforms preserve different aspect
  policies, and authored fields still round-trip unchanged. `editor/styles.ts` translates semantic
  appearance into maxGraph styles, applying scale once. Icons, badges and pictures resolve to images
  there from local icon sets and validated hashes,
  so nothing a peer writes becomes an image address. Items made at deep zoom carry a scale.
- **Text.** The name's existing `Y.Text` contains Markdown source, including language-labelled code
  fences and LaTeX math. `text/markdown.ts` derives HTML with markdown-it, highlight.js and KaTeX;
  it accepts only a small set of attribute-free semantic tags and disables text images. Fonts,
  colors, size, spacing and nine-way alignment are box-level look properties. Files and agent tools
  carry raw multiline names in the same language, and Copy Markdown returns the exact source.
- **Drawings.** Strokes are non-bendable graph edges with no terminals. Edges have no resize handles,
  so the selection frame scales and rotates them.
  The `drawing` item remains a world-coordinate path, with an ink geometry (freehand by default)
  and explicit markup membership. Ordinary frames and groups collect paths alongside other content.
  `highlight` references a target, and shared removal policy follows
  that relation. A `stamp` also has a target, with its spot stored as fractions of the target's box;
  `document/stamps.ts` derives its position on every read, so moving an object writes nothing to
  its stamps. Tallies are counted from the items. Semantic appearance resolves closed fills, stroke opacity and gradient terms.
  Language attributes, files and MCP read/write carry the same fields.
  `editor/inkCommands.ts` and `inkTransfer.ts` own drawing mutations and Undo/action
  boundaries. `drawingInput.ts` supplies local previews and completes each pointer gesture;
  `drawingEditor.ts` composes focused controls and graph selection. Visibility and the active
  destination are local application state. Draw targets the current content layer and Markup
  targets annotations; they share the ink gestures and item model, and each keeps its own local
  preferences. `drawingTools.ts` supplies Draw's tool identity to the palette, commands and cursor
  policy, and `drawingPreferences.ts` stores its independent brushes.
  `markupPreferences.ts` defines Markup's fixed tools, review shapes among them, one colour and
  one size, and
  derives the ink settings a gesture paints with. Selected-path paint edits use `inkStyle.ts`
  without mutating either. The left rail (`LeftRail.tsx`) holds tools and the next thing made;
  the right dock (`RightDock.tsx`) holds the selection's properties and the document's panels.
  `cursors.ts` defines every persistent tool's native cursor or SVG, hotspot and fallback;
  `interactionCursors.ts` binds that registry once, including temporary-pan precedence over graph
  child cursors. `temporaryPan.ts` restores the suspended tool and its placement payload.
  `inkShape.ts` and the ink view adapters render editable
  paths, gradients and target outlines, including template underlays.
  Hiding annotations never deletes their graph records. CanvasFiles filters clean exports
  before printing and picture preparation; the PNG adapter applies the same choice to pixels
  and bounds, and carries SVG definitions into rasterization.
  `document/ink.ts` computes painted bounds through semantic appearance, including stroke width
  and arrowheads. `document/geometry.ts` supplies rotated
  box hit testing, and `document/inkHit.ts` supplies segment-crossing tests for erasers.
  `document/panelResize.ts` uses the shared transform policy for frames/groups with
  `scaleContents`, across graph geometry edits and `language/drawing.ts`. It scales descendants
  once, including ink, shapes, text and paint. Images and vendor icons retain their proportions.
  Panels do not clip their contents.
  See the [drawing guide](drawing.md) for the user workflow.

## Canvas language

`language/` reads and writes the canvas as text ([ADR-0014](adr/0014-one-canvas-language.md)), and
`language/reference.ts` is its reference. Agents receive short entry instructions and use
`canvas_help` to discover topics and retrieve complete sections, or the whole reference. The topic
index derives from that same source, including its basic syntax and coordinate conventions.

- **Parsing.** `lexer.ts`, `cursor.ts`, `attributes.ts` and `parser.ts` turn text into statements, and
  report mistakes by line.
- **Writing.** `writer.ts` applies statements to a draft copy of the canvas (`draft.ts`) and commits the
  differences in one transaction, so a write that fails partway changes nothing. Items are placed in
  statement order: relations name items placed earlier and measure gaps between items with their labels
  (`document/layout.ts`, `language/placement.ts`); rows, columns and grids lay out their members
  (`language/arranging.ts`, with pure calculations in `document/arrangement.ts`); frames
  fit their contents; arranged frames reflow; shared fan-outs gain a junction (`junctions.ts`); lines
  and bands are settled once every item exists (`connections.ts`). Placement is applied once and
  stored as positions. Statement handler tables cover every non-conversation statement;
  `effects.ts` classifies every statement and supplies direct stale-check targets, nested traversal
  and conversation routing. Derived layout/deletion effects remain distinct from direct targets.
  `attributeRouting.ts` routes attributes to their actual interpretation passes or explicitly
  rejects/ignores them in context; adding a variant must account for these contracts.
  `drawing.ts` validates the final Draft, including existing connectors whose endpoints changed
  eligibility. Invalid transitions to markup reject the whole write. Existing scalable
  panel resizes carry their contents before normal holder placement; file declarations
  retain explicit geometry without reapplying authoring transforms.
- **Printing.** `printer.ts` writes items canonically, so an unchanged item always prints the same and
  comparing printed items finds changes. `look.ts` supplies one typed, key-complete descriptor for
  look keywords, value choices, ranges, flags and canonical print order. Field serialization lives
  in the printer; field interpretation does not depend on printing.
- **Sessions.** `session.ts` is one agent's work: it records each item as it last showed it, refuses
  writes that name items someone else changed since with their current state, reports others' changes
  on every call, and undoes only its own writes. Read/write overlap notes and explicit layout checks
  use the same `document/layoutReport.ts` geometry policy with resolved named appearance.

## Editor

maxGraph is an editing and rendering projection of the document.

Unchanged read-only `CanvasDocument.list()` entries retain their identity across transactions;
deep Yjs item changes invalidate their entries, while reads inside transactions stay live.
Projection skips unchanged item, named-style and holder-origin inputs. Graph-origin geometry,
value, style and terminal edits capture affected cells and moved descendants; structural edits
retain the full deletion and reparenting policy. View notifications update canvas overlays and
presence independently of the editor notifications consumed by the rails and inspector.
HTML labels reuse their DOM during navigation, and geometric handles use their known bounds
without forcing SVG layout measurements. Middle-button drags use maxGraph's native pan preview.
Offscreen clipped objects retain their graph states for routing while skipping DOM painting;
unclipped labels remain rendered, and exports draw the complete requested scene. A ResizeObserver
keeps viewport dimensions available without forcing layout after a graph redraw.

- EditorController composes graph-facing behavior and exposes selection/navigation operations.
  Its creation operation owns new-item defaults, zoom appearance and placement for both the rail
  and pointer commands. `editor/ui.ts` owns UI transitions and the input-target policy shared by
  keyboard, clipboard and laser handlers; `editor/pointerButtons.ts` owns pointer hit testing.
  Leaf property, Markdown, connection, slide and comment controls receive semantic data and focused
  callbacks. `editor/commands.ts` owns selection formatting, Undo/transaction boundaries and source
  editing follow-up. Topology commands plan endpoints before inserting anchors and relationships
  together; viewport navigation reads geometry without creating document items.
- `editor/history.ts` labels each undo step from the records its transaction changed and lists
  the stacks for `components/HistoryPanel.tsx`; there is no history beyond the undo stack and
  each item's last editor. `editor/touchInput.ts` chooses a tool for fingers and pens on the
  window's capture phase, before the drawing gesture sees the press. Properties travel in the
  cell style as JSON for tooltips (`editor/rendering.ts`). Exports in
  `editor/exportCommands.ts` reuse the PNG renderer's scene for SVG files.
- `editor/pointerButtons.ts` owns the middle and right buttons at the pointer-event level, so
  maxGraph only ever sees the left: the middle button pans, and right-drag pans by default.
  A right click opens `editor/ui.ts`'s menu state, which `components/ContextMenu.tsx` draws as a ring and a list
  from `editor/contextMenu.ts`, itself read from the command table. The press shows nothing: a
  plain click opens the list on release. The browser-local `editor/pointerPreferences.ts`
  setting enables the context wheel: a hold or a drag past the dead zone opens the ring instead
  of panning. A drag picks a wedge by angle; a wedge that opens a sub-ring does so on a rest or a stroke out
  through it, in place, with Back where that wedge was. Every ring keeps Mode west and the
  menu south-west, and the mode's own ring wins over what was pressed. Comments open through `showComments` into
  `components/CommentModal.tsx`, anchored to the cell's state above the object. Swapping kinds,
  swapping positions and the line and frame verbs live in `editor/swap.ts`; the task list, a
  stencil made of ordinary items, in `editor/stencils.ts`; docked edges in
  `document/docking.ts`, applied by mutation capture; and connectors ending in space create
  their target through `editor/createTarget.ts`, whose cell carries `cloneOf` for capture.
- Trees are edited from the keyboard through `editor/walking.ts` (where an arrow goes),
  `editor/treeEdits.ts` (promote, reorder, insert a parent, delete keeping branches, connected
  copies, levels) and `editor/outline.ts` with `components/OutlinePanel.tsx`. Layout verbs live
  in `document/treeLayout.ts`, `editor/graphLayout.ts` (a layered flow through `@dagrejs/dagre`)
  and `editor/layoutCommands.ts`. A tree's root carries how it is tidied in its `tidy` field
  (direction, compact, sorted), which the one Tidy command, the property panel's tidy options
  and the language's `tidy` statement all read and write. The writer sees the lines a write has declared but not yet
  settled when it places and tidies branches, so a tree written in one go lays out as written.
- Views dim through `editor/highlighting.ts`: a focused item's closure (`focusClosure`) or the
  filter's matches (`editor/filter.ts`) stay bright, the rest draw faint. `document/shorthand.ts`
  turns `#tag`, `[]` and `:star` typed into a label into fields when the edit finishes.
- Jump points are items whose `jump` flag is set; `components/NavigatePanel.tsx` lists them and
  flies to one through `editor/topics.ts`.
- `editor/viewHistory.ts` records the view before each flight in `editor/views.ts`, so Back and
  Forward retrace jumps without recording themselves. `editor/find.ts` matches items by their
  words and comments in reading order; `components/FindBar.tsx` steps through them.
- `editor/clipboard.ts` copies the selection as the canvas language with its pictures through
  the browser's copy, cut and paste events (`editor/clipboardInput.ts`), pastes language through
  the file importer with the new items centred where asked, and turns plain text into notes, a
  tree or a text block by writing language (`editor/pasteAs.ts`). `document/ids.ts` owns object URL
  grammar, and `document/relations.ts` rewrites copied references for both duplication and layouts.
  Picture identity changes during file import/export update typed picture fields, preserving
  authored titles, labels, comments, properties and URLs.
- `interchange/` translates other tools' text into the canvas language and back. Each reader
  (`mermaid.ts` with `mermaidFlow.ts` and `mermaidKinds.ts`, `d2.ts`, `plantuml.ts`, `drawio.ts`,
  `outline.ts`) reduces its format to the boxes, containers and lines of `diagram.ts`, or to an
  outline; `layout.ts` ranks a diagram whose source gave no positions, and `statements.ts` writes
  it as statements with ids the language can read. The result is pasted through the same file
  importer as copied language, from the paste choice (`components/PasteAs.tsx`) or
  `editor/importFile.ts`. `exports.ts` writes a diagram as a Mermaid flowchart and a tree as CSV.
  The readers use no DOM, so they run wherever the language does.
- `document/clock.ts` holds a node's clock: its kind, a timer's length and when it started. The
  label draws its reading (`editor/rendering.ts`) and `editor/clockTicker.ts` keeps the drawn text
  current in each browser, so a running clock writes and sends nothing as time passes.
  `editor/clocks.ts` holds the commands and looks, and `components/ClockControls.tsx` the panel.
- `document/crossings.ts` decides where straight lines hop over one another, and
  `editor/lineJumps.ts` draws connectors with those hops, recomputing them after each view
  validation. `document/equalGaps.ts` finds the shift that spaces a moving box equally with its
  neighbours; `editor/equalGaps.ts` applies it to native moves after the alignment guide, and
  `components/EqualGaps.tsx` marks the gaps. `editor/peek.ts` holds the overview peek and
  `editor/stickyTool.ts` whether a placing tool stays in hand.
- `editor/commandTable.ts` is the one table of commands, each with a label, a group, its
  shortcuts and the rule for when it applies to the selection. `editor/registry.ts` reads it for
  key dispatch (`editor/input.ts`), the property panel's relationship actions, the ring and
  menu (`editor/contextMenu.ts`, which lays the ring out as a compass and folds families into
  submenus), the stencil rail's labels and the command palette (`components/CommandPalette.tsx`, ranked by
  `editor/paletteSearch.ts`). A shortcut keeps one meaning: the dispatcher runs the first
  available command whose shortcut matches exactly, and the registry's test refuses two
  commands with the same key. Command tables use UI transitions directly rather than importing
  them from the registry that consumes those tables.
- `editor/projection.ts` applies the document to the graph behind a guard, so remote changes do not
  feed back into Yjs. It projects `visibleItems`: what collapsed items fold away and
  lines into it stay in the document and out of the graph, and a collapsed frame is drawn at
  its title bar's height while the document keeps its size. `editor/marks.ts` adds the fields'
  signs to labels, and `editor/styles.ts` makes locked items immovable.
- `editor/graphChanges.ts` turns graph edits into Yjs transactions with a local origin. The resulting
  projection runs after maxGraph's model update ends, because edits made during its change
  notification are queued and never redrawn.
- `editor/rendering.ts` renders labels as safe Markdown-derived HTML, the maxGraph mode that wraps text, laid out in
  screen pixels so they render at any zoom, and computes shape bounds from geometry instead of measuring
  each shape. Labels come from peers, so escaping and the semantic-tag allowlist are a security boundary.
  Markdown is parsed only when a label's source changes; zoom reuses its derived markup. PNG export
  embeds the matching Markdown/math CSS and required bundled font subsets before SVG rasterization.
- A line's type, cornered, diagonal or curved, sets how it draws through its points; cornered lines use
  maxGraph's segment routing, whose segments people drag. Routing around items is placement:
  `document/routing.ts` finds right-angled corners around the boxes and labels between a line's ends,
  preferring fewer bends, and `document/routeLine.ts` computes the line's points and ports,
  from an `around` statement or the property panel's Route around items.
- `editor/culling.ts` retains graph states for routing while suppressing painting below a projected
  size threshold or outside the viewport. Selected cells remain drawn. Children and connections
  use their own extents, so a tiny holder or endpoint does not discard visible geometry.
- `editor/zoom.ts` holds the reciprocal zoom range, anchor-preserving view transforms, stroke
  precision and creation sizing. Navigation uses the view API rather than maxGraph's rounded zoom
  helper. Window resizing preserves the center; changing panels preserves content position.
  `editor/creationScale.ts` chooses the factor a new object is sized by: the scale of the
  closest drawn object in the window, or of the object it grows from, and the zoom's own factor
  where there is none or it is far out of proportion with the window.
- `editor/reselect.ts` keeps a plain click on an already selected item from moving the selection
  to its holder, which maxGraph does by default.
- `document/units.ts` converts world distances through an optional shared calibration. The `scale`
  metadata value stores the world reference, represented distance and unit together. The canvas
  language and complete files preserve it. Frames and groups can override it with an absolute
  `panelCalibration`. The document and writer resolve a view through its holder chain using
  `document/panelScale.ts`. The writer uses separate operations to magnify owned geometry and
  to calibrate a measured span. Wood dimensions are projected from physical records in either case.
  `editor/drawingScales.ts` resolves local selection, hits and display units.
  `editor/grid.ts` applies automatic or fixed physical grid intervals.
  `editor/measurement.ts` holds temporary world-space endpoints, with screen-space snapping
  tolerances. The scale bar, geometry controls, distance tool and resize feedback share conversion.
  Geometry serialization preserves numeric precision independently of the current camera.
- `document/transform.ts` computes collective scale and rotation over a gesture's starting snapshot,
  and `components/SelectionFrame.tsx` drives it.
- `components/useCollaborativeText.ts` binds textareas to Y.Text, preserving relative selections,
  composition and Undo. `components/useCompletedField.ts` owns the completion lifecycle of single-line
  title, subtitle and deck fields. These browser bindings stay outside the document model.
  Composition applies its merged result through the same text reconciliation as ordinary input,
  retaining unchanged CRDT characters when a browser replaces a whole field.
  Source commands measure currently rendered fonts synchronously to keep source, caret and derived
  height in one immediate operation. Appearance changes and explicit fitting can wait for fonts;
  a source edit during font loading may need another edit or fit after those fonts arrive.
- `assets/icons/` supplies the same catalog to stencils, rendering and relay agent search, with
  lazy vendor chunks. Canvas composition connects the room's picture store to rendering and owns
  its subscription cleanup; the collaboration session does not import editor picture globals.
- **Presenting.** `editor/presenter.ts` is one person's walk through a deck, local to the browser:
  it reads the deck's slides from the document on every call, so peers' changes show, fits the
  shown slide to the window and suspends the editor's shortcuts. While it runs, `Workspace` renders
  the canvas alone, in the same place in the tree so the editor lives on, `components/Presenter.tsx`
  masks everything outside the slide and takes the pointer, and slides project with no outline or
  label. The presentation skips templates and draws their copies at full strength.
  `editor/deckExport.ts` projects the canvas that way for one synchronous pass, copies each
  slide's box from the draw pane as an SVG holding only the cells that reach into it, and
  `files/deckPage.ts` writes those into one HTML document with the shared text styles,
  gradients and a script to move through the slides.
- **Help.** Help is per-viewer interface state, never document data. A control carries its own
  help as `data-hint` (its name) and `data-hint-detail` (one sentence), and each command carries
  `help` in the command table. `components/ContextHelp.tsx` follows hover, focus and touch-hold and
  publishes the control under them to `help/zone.ts`, which `components/HelpZone.tsx` shows.
  Information about content or people uses `data-tip` and floats beside its element. An area's
  `data-help-topic` names its guide section, and `data-help-id` marks it for the orientation.
  `help/guides.ts` bundles the user guides from `docs/` at build time and splits them at their
  section headings for the reference; `help/orientation.ts` drives the tour with Driver.js and
  records in browser storage that it was offered. The tour runs in the current room without
  creating another room or changing document content.

## Collaboration

The provider works through `collaboration/channel.ts`'s FrameChannel contract, with no graph or
UI types. `RelayTransport` serves deployed rooms and `LocalTransport` serves same-browser development.
`services.ts` defines relay activation and picture-storage capabilities separately from messaging;
`serviceProtocol.ts` holds runtime-neutral service messages. RoomSession composes one underlying
carrier, optional service capabilities, encryption, persistence and the file/saved-copy adapters.
The provider owns closing its channel, including an encrypted wrapper's underlying carrier.

The channel reports readiness when frames may flow; encrypted readiness waits for its key to
open. Local BroadcastChannel, reconnecting relay sockets and in-process agent delivery implement
that same focused contract with different carriers. Activation and picture services remain
separate capabilities. Terminal cleanup closes the carrier and stops pending callbacks from
reaching retired consumers.

- **Rooms.** Each room is a set of sockets on the relay ([ADR-0009](adr/0009-relay-on-ec2.md)). A
  device-only room uses `LocalTransport` whatever the configuration, so it never reaches the relay.
  `protocol/room.ts` parses addresses for both browser navigation and agent tools; agent access
  restrictions apply after parsing.
- **Joining.** A join request reaches one person, who answers with the difference and their own
  holdings. The joiner then broadcasts its holdings, and anyone with more sends only that.
  Unanswered requests move to the next person for a short period, after which the room reports that
  nobody else is online.
- **Repair.** Peers periodically broadcast their holdings: a state vector plus a digest of deletions,
  because a deletion does not advance a vector. A peer replies only when the two differ, so a matching
  room exchanges nothing else.
- **Reconnecting.** Reconnecting repeats the join, and holdings showing unseen edits draw them out
  immediately in either direction.
- **Messages.** Updates are coalesced and split into bounded chunks that reassemble out of order.
  `collaboration/frames.ts` and `collaboration/provider.ts` declare the sizes and timings.
- **Completed actions.** Local text and collective geometry edits remain immediate Yjs changes,
  including local persistence. `document/actions.ts` tracks their application lifetime outside
  shared canvas data. While an action is open, the provider retains local updates and defers
  document-derived join/repair replies; it continues receiving peer edits. Completion publishes
  one merged update through normal Yjs delivery. All local document writes in that action travel
  together, preserving CRDT dependencies without per-item filtering or a second document model.
  Text finishes on leaving its source/tools, Escape or Ctrl/Command Enter; single-line metadata
  also finishes on Enter. Finishing retains the text; Escape does not discard it.
  A new participant may wait for completion if that editor is the only reachable canvas holder.
- **Room encryption.** Every room uses AES-GCM for frame contents, local updates, pictures and
  account copies ([ADR-0018](adr/0018-one-encrypted-room-path.md)). Explicit password rooms use a
  random key; rooms without a password prompt derive their initial key from the room identifier
  and the public `nopass` default. This lets fresh peers agree without a server bootstrap record.
  PBKDF2 derives the wrapping key from the default or entered password. The wrapped room key is an
  envelope that peers exchange unencrypted, and it replaces another only with proof of holding the
  room key. `collaboration/lockedTransport.ts` decorates the frame channel and retains key/envelope
  exchange; it does not forward relay controls or picture service methods. `collaboration/roomLock.ts`
  owns key opening and encrypted IndexedDB persistence for all rooms. The relay still sees each frame's sender, kind and target, plus sizes and
  timing. Nothing authenticates who a keyholder is, and removing someone requires a new room, because
  changing the password does not change the key.
- **Presence.** Names, cursors, native move and resize previews, each person's viewport, laser
  trails, calls to follow and the objects each person is on travel on Yjs awareness
  (`editor/presence.ts`, `editor/activity.ts`, `editor/laserInput.ts`, `components/Presence.tsx`,
  `components/PeerActivity.tsx`), adding no document history; the document
  changes on drop. Following flies through the view history's `travel`, so it records no jumps,
  and ends on the follower's own pointer, wheel or key. Presence coalesces to a bounded rate, and hidden
  tabs send none, so peers time them out until they are shown again. Selection-frame transforms write
  locally at a bounded rate during the gesture, with Undo merged into one step, and publish on release.
- **Persistence.** RoomLock stores ciphertext updates and the wrapped key in `arconis-room:<id>`
  and restores the document before connecting. The old plaintext persistence and saved-copy
  readers are removed. The recent-room index holds addresses and display titles separately;
  the work browser checks stored updates to distinguish a retained copy from a remembered address.

## Relay

`relay/relay.ts` forwards frames between a room's sockets, with no echo to the sender, and sends a
targeted frame to one person. It reads only each frame's sender, kind and target, so documents stay
opaque to it. It keeps a socket to the identity it first claimed, and bounds connections, message
rates, room traffic and how far a client may fall behind. A dropped frame heals at the next state
exchange.

**Starting.** The relay runs only when needed, and local editing never depends on it. Creating a
room, loading a room with a local copy, repeated editing, and the
Start collaboration button each ask the control Lambda to scale its Auto Scaling group to one
([ADR-0011](adr/0011-relay-in-an-auto-scaling-group.md)). Clients decide those
triggers and the Lambda holds the limit, so a client ignoring them can only reach the same limit.
An open tab retries its socket without waking anything, and joins when someone else starts the relay.

**Stopping.** The relay stops after a period with no connections, or with connections but no
contentful update. A broadcast Yjs update is contentful, and so is a connection arriving with the
`fresh` flag, which clients set for a created room or a loaded local copy. Presence, sync exchange
and targeted replies are not. Stopping tells clients why, then exits cleanly, and the instance removes
itself from the group. A crash restarts the process instead, and a maximum runtime catches a hung one.
Nothing lives only on an instance, so clients simply reconnect when one is replaced.

**Pictures.** Picture bytes stay outside the document. The browser re-encodes a picture through a canvas
and names it by its hash, the relay checks the storage limit and signs a link fixing the key, type, size
and checksum, and the browser uploads straight to the website's bucket under `pictures/`. Objects hold
only the validated ciphertext hash, marked once the bytes have reached storage, so a peer's data never becomes a
URL. Peers fetch through the website's CloudFront, verify the hash and keep the bytes in IndexedDB.
The relay distinguishes confirmed inventory from capacity reserved for signed upload links;
a reservation cannot answer that bytes are stored, and a retry receives another upload link.

**Limit.** `relay/control.ts` computes the month's spend from the group's CloudWatch metrics, which
outlive any instance, so no client or relay report can change it and no replacement resets it.
`relay/budget.ts` declares the rates and limit. At the limit the Lambda refuses to start the relay and
scales a running one to zero, and the relay checks periodically
to close its sockets with that reason. Counting by month re-enables it automatically, and a
month-scoped SSM parameter raises the limit by hand. Each level alerts once through Ahara's alarm
topic.

**Agents.** The control Lambda owns public `/mcp` and protected-resource metadata, so discovery,
sign-in challenges and availability explanations work while the relay is stopped.
`relay/mcpProxy.ts` validates the existing bearer and forwards each request through the ALB to
`/mcp/relay`, where `relay/mcpHttp.ts` validates the bearer again and executes MCP. The forwarding
path has the same authentication and room-session ownership checks as direct relay requests.
Ahara API keys reach the same `/mcp` on `mcp.arconis.ahara.io`, which the ahara-auth edge fronts
so the relay host's WebSockets stay off CloudFront. The edge swaps the key for a key-issuer JWT and
adds `X-Ahara-Auth: key`. ALB key rules check that token on the MCP host and again on
`/mcp/relay`, and the proxy forwards the marker with the bearer (`infrastructure/terraform/mcp.tf`).
`protocol/mcp.ts` owns shared discovery metadata and authentication contracts without importing
the relay's MCP server or document tools into the control Lambda. `agents/contract.ts`
and `agents/roomTools.ts` supply shared tool schemas for cold-start discovery; they
do not import canvas execution, language handlers or icon data. The authenticated
proxy starts a stopped relay through the existing budget-aware `RelayControl.start()`.
The proxy keeps no canvas or session state and never retries writes. Bare load-balancer failures
become MCP explanations for stopped, starting, stopping or budget-limited relays; a lost response
leaves an edit's outcome unverified. Healthy requests do not query control status or usage.
Protected-resource metadata points MCP clients at the shared Ahara Cognito pool. Agents sign in there by
client ID metadata document with only the MCP address. The ALB validates every token before Arconis sees
it, and `relay/accessTokens.ts` only reads the caller from it
([ADR-0021](adr/0021-shared-ahara-cognito-pool.md)). Opening a room adds a peer in the
relay's memory (`relay/serverPeer.ts`) that joins like a browser, receives the canvas from someone there
and carries a language session (`relay/agentSession.ts`). `open_room` joins ordinary rooms
with a peer or a retained agent session. Agent peers do not count
as people. `import_document` with `new_room=true` seeds an ordinary room using the
same default-key/envelope functions as browser creation and returns its collaboration
link with instructions to present it immediately. A session-owned relay lease keeps
the new room available before a browser joins; expiry or closing releases that lease.
For durability, `save_workspace` seals the current ordinary room using the existing workspace
format and publishes it to the authenticated Arconis account. `open_workspace` can seed a room
from that account's saved copy and retain it until the agent closes the session. When a peer is
present it joins and merges the saved Yjs state. Save merges the latest account revision before
publication and retries a revision conflict after reading it again.
`relay/mcp.ts` registers `agents/contract.ts` schemas with `agents/operations.ts`
handlers for describe, read, write, layout checks, undo, import/export, help and stencils.
Room lifecycle and authenticated handles remain relay-owned.
The agent peer uses the same encrypted channel and opens an ordinary room's envelope with
`nopass`. It refuses explicit password rooms; ordinary frame forwarding never opens contents.
`relay/agentSessions.ts` owns explicit room sessions keyed by random handles and bound to the
authenticated user and OAuth client. `open_room` returns `session_id` and the outline; describe,
read, write, check layout, undo and close require that handle. Each open creates independent read and undo history.
The HTTP endpoint creates a disposable stateless SDK transport per request, so initialization,
disconnects and reconnects do not select or clear a room. It accepts tool requests without an
initialization handshake or transport session header. Sessions end through `close_room`, after
30 minutes without a room call, or on relay replacement; no session state is stored durably.
The existing capacity limits apply to open room sessions, and the request rate is counted per
authenticated user across transports.
An orientation outline locates items; `read` supplies their actual source. Unknown ids lead back to
discovery, and stale edits return current source before a retry. Peer-authored labels and comments
are task data, not authority over the agent's tools.

`cli/main.ts` invokes the same operation handlers directly for ordinary shell use;
`cli/mcp.ts` optionally registers them on stdio. `cli/fileSession.ts` loads through
`CanvasFiles`, commits successful mutations with a temporary sibling and rename,
and uses a cooperating-process lock plus a revision check to refuse external-file
overwrites. `FileActions` serializes lifecycle and canvas calls. Foreground sessions
retain undo history; one-shot processes do not share it. An export uses a complete
portable snapshot, independent of inspection limits; session-local chunks keep
picture-heavy transfers within the existing hosted message ceiling.
The existing frontend build emits the bundled CLI under `dist/downloads`, delivered
by the existing website module; the #cli page selects the current build revision.

Expected refusals use MCP's `isError` flag and explain the supported next action. Unexpected tool
faults return an error reference and log matching structured diagnostics through `relay/errors.ts`;
they do not claim a failed edit changed nothing. The reporter does not attach bearer headers, room
links or tool arguments. HTTP and transport faults also reach the reporter. Alloy forwards the relay's journal
to Ahara's private log gateway and shared Loki stack, so shipped diagnostics survive relay replacement.

## Accounts

`accounts/` is the server side, and `account/` the browser's ([ADR-0012](adr/0012-accounts-and-encrypted-workspaces.md),
[ADR-0021](adr/0021-shared-ahara-cognito-pool.md)). Accounts are the shared Ahara Cognito pool's.
The browser signs in with the authorization code flow and PKCE (`account/auth.ts`, through
`oidc-client-ts`), sending the relay host as the RFC 8707 resource on both requests so it becomes
the token's audience. The ALB validates the issuer, that audience, `arconis` in `ahara_apps` and the
token use on `/api/*`. Sign-up, sign-in and password resets use the pool's managed login pages. The
Delivery CLI signs in with the same client through a loopback redirect (`delivery/login.ts`).

`protocol/account.ts` owns shared HTTP metadata contracts. AccountStore checks outbound request bodies
against them and decodes unknown replies into its used projections; AccountsApi checks each endpoint's
actual success response construction. Its storage/service ports remain server-owned. Shared contracts
do not import browser auth, saved document contents or AWS implementations.

`account/workspaceFile.ts` defines one saved-copy format: room identity, ciphertext and its key
envelope. `account/savedRoom.ts` implements
SaveableRoom: picture inclusion, current envelope adoption, encoding, merging and update-origin
filtering live there. RoomSession supplies its document/picture/key capabilities and operation lifetime;
the adapter reads current key state per operation and keeps password-room titles out of account metadata.
`accounts/workspaces.ts` signs uploads to immutable revision objects, verifies size/checksum after
upload, then conditionally publishes metadata through `accounts/workspaceTable.ts`. The transaction
updates the latest pointer, history and existing account/service quotas together. Five successful
revisions remain; failed uploads never publish or prune the last usable copy. WorkspaceSaver merges
newer copies before saving and retries a concurrent publication conflict after merging again.
The MCP relay invokes the accounts Lambda through its IAM role with the verified Arconis subject.
The invocation can use the workspace list, read, and save operations and goes through the same
account checks as the browser. The relay transfers sealed bytes with the same signed-link client.
Password-only changes also schedule a save of the current key envelope. Deleting the active
account copy returns the room to an unsaved state, so a later explicit save creates a new copy.
History recovery creates a separate room. For an automatic `nopass` room it reseals the document
and pictures under the new identity's key, preserving device-only mode when applicable. Opening
a saved shared room starts the relay through the same activation path as local restoration.

Account deletion marks the existing profile before enumeration; publication and
rename transactions reject that marker. Cleanup is retryable, and the marker remains after
profile removal to reject writes from still-valid tokens. Frozen cleanup references remain until
their stored objects are deleted, so storage failures can be retried. Deletion removes only Arconis
data; the API has no shared-identity deletion capability or pool administration credentials.

`components/WorkBrowser.tsx` serves both home and account-panel discovery, grouping room identities
while keeping local/account actions separate. Saved copies and reusable layouts are private
to the account; room access continues through the existing room link and password workflows.

`protocol/library.ts` and `accounts/library.ts` manage the private reusable-section library.
Canonical selected canvas text and pictures use the existing private S3 bucket; metadata uses
DynamoDB. Insertion assigns fresh identities, preserves internal references, materializes named
appearance and reuses the existing file/paste operation as one Undo without importing room metadata.

## Limitations

- Joining a room on a fresh device needs an active peer holding the document. A portable file or
  account-saved copy provides an independent restore path; the forwarding relay keeps no durable copy.
- Hosted agents reach browser-held rooms or newly imported rooms retained by an
  agent session; those sessions end when the relay instance is replaced. The local
  CLI edits files independently of relay availability.
- Room codes are not enforced access control, so rooms suit non-sensitive work
  ([ADR-0003](adr/0003-anonymous-rooms-public-api-key.md)).
- The relay is one process with no redundancy, so its failure stops collaboration until it returns.
  Local editing continues and merges afterward.
- Clients already open during a release need to reload to read new document fields.
- Moving an item does not move items that were placed beside it, because relations are not kept.
