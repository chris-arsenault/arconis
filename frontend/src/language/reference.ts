import { WOOD_FIELDS } from "../document/woodworking";
import { CANVAS_MODULES, MODULE_IDS } from "../document/modules";
import { BOOKSHELF, BOOKSHELF_SCENE } from "./woodworkingExample";

/** A complete write with caller-chosen ids and four views over the original content. */
export const BATCH_EXAMPLE = `style component fill #eef0ff line #6554c0
frame network "Chat network" at 80,100 row gap 60 {
  node desktop "Desktop client" component
  node gateway "Chat gateway" service component
  node messages "Messages" database component
}
desktop -> gateway "WSS" as socket
gateway -> messages "stores" as storage
frame flow "Message flow" at 1600,100 row gap 60 {
  node compose "Compose" component
  node deliver "Deliver" component
  node receive "Receive" component
}
compose -> deliver -> receive
frame window "Chat window" at 80,1050 size 700,400 {
  text heading "Instant Messenger" at 110,1100 size 620,50
  note conversation "Alex: Hello!" at 110,1170 size 620,170
  node input "Type a message" at 110,1370 size 450,50
  node send "Send" at 590,1370 size 140,50
}
frame roadmap "Adoption and features" at 1600,1050 size 1000,500 {
  node root "Chat adoption" at 1640,1140
  node invite "Invite friends" at 1920,1100
  node privacy "Privacy controls" at 1920,1260
  root => invite, privacy
}
// These slides frame the original content without copying or reparenting it.
slide network_view "Network" deck chat 1 at 40,40
slide flow_view "Data flow" deck chat 2 at 1560,40
slide window_view "Wireframe" deck chat 3 at 40,990
slide roadmap_view "Mind map" deck chat 4 at 1560,990
slide master "Shared footer" deck chat 0 at 3200,40 {
  text footer "made by chatgpt" at 3224,704 size 300,32 text-size 16 padding 0
}`;

/**
 * The canvas language as agents learn it through canvas_help. Keep it exact with the parser and
 * writer; the topic index below derives from this same reference.
 */
export const LANGUAGE_REFERENCE = `# The Arconis canvas language

A canvas is a list of statements, one per line (or separated by ;). Braces hold what an item contains. // starts a comment. Text goes in "double quotes". Colors are #rrggbb. Coordinates are canvas units, x to the right and y downward; a box's x,y is its top-left corner.

## Markdown text

An item's name is Markdown source: headings, nested bullets and numbering, quotes, emphasis, strike, links, inline code and language-labelled code fences. Math uses $...$, $$...$$ or a fenced math block. The exact inline tags <u>, <sub>, <sup> and <mark> are supported, without attributes; other HTML is displayed as text. Images belong to canvas picture items, not embedded text images.

For multiline names, use three or more double quotes followed by a newline, literal content, then a newline and the same quotes. The two framing newlines are not content. Backslashes, code fences, braces and comment markers inside are literal. Use more quotes if the content contains a closing delimiter. Ordinary quoted strings still accept escaped newlines, tabs, quotes and backslashes. Read/file output uses raw strings for multiline content, so agents can work with Markdown directly.

Text styling applies to the whole box and stays separate from Markdown. Copy Markdown returns the source; native files retain source and box styles.

## Items

  <type> [id] ["name"] [/ "subtitle"] [attributes...] [{ items inside }]

Types:
- node: a shape in a diagram or a topic in a mind map. Bare word for its stencil: rectangle (default), ellipse, decision, service, database, cloud, person. With icon <key> it is an icon, its name and subtitle drawn under it. The separator stencil is a straight rule with no text: it runs through the middle of its box along the longer side, so node rule separator at 0,100 size 400,16 divides horizontally and size 16,300 vertically; line, line-width and dashed style it.
- card: a wide box with an icon on the left and its name and subtitle beside it.
- frame: a container with a title. group: a light dashed container.
- band: a highlight behind items, spanning across frames: band <id> "name" / "subtitle" over a, b, c. It is sized to cover them once everything is placed.
- text: free text. note: a sticky note. picture: an image people added (agents do not add pictures).
Ids are short words (letters, digits, _ and -) you choose, unique on the canvas; they are how you and lines refer to items. Leave one out and the canvas makes one up. For an id that is also an attribute word (ink, target, markup, workspace, locked, collapsed, jump, tidy, clock, numbered, tags, marker, task, link, property or edited), follow the id with a quoted name, which may be empty; canonical files do this automatically.
The name and subtitle are both optional: node r2 / "Amazon Aurora" has only a subtitle. Write \\n in text for a line break.

Example:
  node api "Orders API" / "Amazon API Gateway" icon aws:Amazon-API-Gateway
  node db "Orders" database below api gap 60

## Canvas modules

Use module <id> on|off to choose specialist authoring tools for everyone in this canvas. Each switch is independent. Turning a module off preserves its objects and physical records. Whole documents carry module choices. Selections carry their contents only. The original woodworking on|off spelling also works.

${MODULE_IDS.map((id) => `- ${id} (default ${CANVAS_MODULES[id].defaultEnabled ? "on" : "off"}): ${CANVAS_MODULES[id].detail}`).join("\n")}

## 3D scenes
Enable the authoring controls with module scene-3d on. A scene is a named collection of solids. A view3d panel shows that collection on the sheet. Several panels can reference it.
    solid workshop block box 12,3,6 at 0,0,0 rotate 0,0,0
    view3d overview "Workshop" scene workshop camera 35,24 zoom 1 at 100,100 size 360,240
    view3d front "Front" scene workshop camera 0,0 zoom 1 at 500,100 size 360,240
Coordinates are in inches. X points right, Y up, Z toward the front. Position is the center. Rotations apply about X then Y then Z in degrees. Position and rotation default to zero. Restate a solid to replace it, or write solid workshop block remove. Camera angles are yaw,pitch in degrees. Zoom 1 fits the scene. Append focus <solid-id> after zoom to fit and center a detail. Read a panel or scene:<id> to see its geometry, or solid:<scene>/<id> for an individual solid.
Append align <face> to <solid-id> <face> to a solid to keep its rotated bounding face aligned to another solid in the same scene. Use left/right (X), bottom/top (Y), back/front (Z), once per axis. An aligned axis uses its position coordinate as a signed offset in inches. For a post under a top: solid workshop post part upright rotate 90,0,90 align left to lid left align top to lid bottom align front to lid front.
Use solid workshop rail part beam at 0,12,0 rotate 0,0,0 to place an existing board or panel. Its X,Y,Z sizes follow physical length, thickness and width, including fitted lengths. Incomplete dimensions are reported in the panel. Place each physical piece once per scene. For a second identical board, declare a second physical part. Use additional view3d panels for camera views of the same assembly.

To add an assembly view and a joint detail to the bookshelf in the woodworking help topic, write:

${BOOKSHELF_SCENE}

## Woodworking

Enable the shop palette with woodworking on. Declare physical parts once and place as many 2D views as needed. Every frame or layout belongs to the same assembly.

  part <physical-id> <kind> [field "value" ...]
  node <view-id> "label" depicts <physical-id> face|edge|end at x,y
  from_view -> to_view "callout" as callout_id depicts <operation-id> face
  same-as <view-to-link> <view-to-keep>
  edit <view-id> depicts <physical-id> edge
  remove-part <physical-id>

Repeat a part declaration to edit individual fields. A field followed by none clears it. same-as retains the second physical ID, repoints existing views and relationships, and reports conflicting specifications for you to resolve. Deleting a view leaves the physical part available. To remove a physical part, clear references and delete or reassign its depictions in the same write.

Use list_stencils with query "woodworking", a gauge or a stock size to discover dimensions. Board sections are dry dressed lumber. A board's section follows its nominal stock profile. A screw's gauge fixes its basic major diameter. Set the length separately. Panels have width, length and sheet thickness. Enter measurements with units, for example "3/16 in", "2 1/2 ft" or "18 mm". Omit unknown measurements. The drawing uses its calibration or a default of 12 canvas units to an inch.

Each kind accepts name and these fields:
${Object.entries(WOOD_FIELDS)
  .map(([kind, fields]) => "  " + kind + ": " + fields.join(", "))
  .join("\n")}

Set through and into on a joint to name its physical participants. Attach each screw, bolt or glue operation to the joint by ID. Clearance belongs to the through piece. The pilot belongs to the receiving piece. Hole sizes and depths are explicit specifications. Set face, end ("A" or "B"), offset, edge and edge-offset to locate an operation on the wood independently of the view's rotation. A second depiction of a screw still counts as one fastener.

For a butt fit, replace literal length with span, span-axis, left and right. The outside span is reduced by the dimension each support occupies and its inset from the corresponding outer end. Use occupies and inset on a support board, or left-axis/right-axis and left-inset/right-inset on the fitted piece to specify the relationship locally. Use "0 in" for flush. A missing input leaves that cut unresolved. In read, each Cut row gives the quantity for matching stock and finished L × W × T, followed by its physical pieces and their length calculations.

Search list_stencils for "joinery", "bracket", "washer" or "nut". Each preset supplies a kind and editable type. Record joint width, depth and length from the design. Joint machining dimensions do not change the butt-fit calculation. Attach a bracket to a joint, its mounting screws or bolts to that bracket, and each washer or nut to its fastener. A nut takes a bolt. A washer takes a screw or bolt. Use side to record washer position. For example, given a joint named corner:

  part brace bracket type "Shelf bracket" joint "corner"
  part mounting bolt bracket "brace" diameter "1/4 in"
  part bearing_washer washer type "Flat washer" fastener "mounting" side "under nut" size "1/4 in"
  part retainer nut type "Hex nut" fastener "mounting" size "1/4 in" thread "1/4-20"

The hardware list counts each physical fitting once. Give a second washer its own ID, even when the two washers share a bolt.

For qualitative review, follow a load's member, direction and location to its joints and supports. Check authored bearing, joint faces, fastening and adhesive details across views. Distinguish stated contact from unspecified contact. An arrow, nearby shapes and another view of the same screw supply no additional bearing or fasteners. State missing evidence, including an unknown load direction or support condition. Load capacity calculations are outside this mode.

This complete bookshelf can be created in one write to an empty canvas:

${BOOKSHELF}

Read rail_end or part:rail to see the 41 in rail and the unknown upright lengths. To widen the top use part top panel length "50 in". The rail becomes 43 in. To change only the receiving hole use part fixing screw pilot "5/32 in".

## Placement

Every relation names an item already placed (earlier in your text, or on the canvas):
- below X, above X, left of X, right of X, each with optional gap N (default 40). The gap is measured between items including the labels drawn under icons; the other axis is centered on X. A frame or group with a block lines up with X's left or top edge instead of centering.
- top with X, middle with X, bottom with X, left with X, center with X, right with X: align one edge or center with X. Alignment uses the boxes themselves, so icons line up whatever their labels.
- width of X, height of X: take X's size.
- at x,y: exact position. size w,h, width N, height N: exact size.
- nudge dx,dy: shift after placing. by dx,dy: move an existing item relative to where it is.
- in X: put the item inside X.
Later rules win on the same axis: "below a, left with b" takes y from a and x from b. An axis no rule sets takes the default spot.
The default spot: after the previous item in the same block (to its right, tops aligned); for the first item in a holder, inside it below what it already holds; at top level, to the right of everything on the canvas.

A frame or group is placed by its own line first, then its block's contents are placed inside it, and it fits itself around them. A new frame wraps its contents snugly on any side you did not size; size, width or width of keep that side at least as large. Give a frame both axes (for example below r1, left with r1) when it should not sit at the default spot.
Placement is worked out once, in order. Changing an item later does not move items placed beside it, so write items in the order they depend on each other.

## Arrangements

  row [id] [top|middle|bottom] [gap N] { items }      column [id] [left|center|right] [gap N] { ... }      grid N [gap N] { ... }

An arrangement lays out the items in its block side by side, one above another, or in N columns. Without a frame it draws nothing and is applied once; its id names the block's span for later placement (right of myrow).
A frame or group can keep its contents arranged: frame f "Layer" row gap 30 { ... }. It stays arranged as anyone edits: a new member joins at the end, a removed one leaves no gap, a member moved elsewhere takes the slot there, and the frame sizes itself to its members. To reorder, move a member (edit a at x,y); to stop arranging, edit f free.

## Lines

  a -> b              line with an arrow
  a -- b              line without one
  a => b              branch: b is a topic under a in a mind map
  a ..> b             reference: a dashed pointer that implies no structure
  a <-> b             line with an arrow at each end
  a.right -> b.left   attach at a side: top, bottom, left, right, top-left, top-right, bottom-left, bottom-right, or .(fx,fy) as fractions of the box
  a -> b "label"      a label on the line
  a -> b -> c         a chain
  a -> b "x", c "y"   a fan-out from a
  a -> b as w1        the line's id, to change it later
Attributes after the ends apply to every line in the statement: a style, look properties, path cornered|diagonal|curved (the line's type; cornered by default), arrow <head> and start-arrow <head> for the head at each end, via x,y x,y (points the line passes through), label-at x,y, and vertical to run the label from bottom to top.
A <head> is none, arrow, open, classic, thin, triangle (hollow), dot, circle (hollow), diamond, hollow-diamond, bar, cross, or an entity-relationship cardinality: one, only-one, many, one-or-many, zero-or-one, zero-or-many. Each end is set on its own: users.(1,0.5) -> orders.left arrow zero-or-many start-arrow only-one.
around places a line's points so it goes around the items and labels between its ends: a -> b around. It is placement, worked out once like below or right of; afterwards the line is an ordinary line whose points anyone can move. Use it for lines through busy areas, and write it again after moving things to route afresh.
shared after a fan-out runs one trunk from the start to a junction, a small dot, and splits there: api -> bus "Async", logic "Sync" shared. A junction is a node with stencil junction, and you can declare and join one yourself.
Any item can be a line's end, including a frame or a band.
A new line joins the innermost frame or group both of its ends are in, as a line drawn in the editor does, so a diagram inside one moves and presents as a unit; in <id> puts it in another holder and in none at the top level.

An end can be declared in place, which builds chains in one statement:
  users -> node cdn "CDN" icon aws:Amazon-CloudFront -> node edge "Edge" service
A new item at a line's far end with no placement goes to the right of the start, or for =>, under its parent as a branch.

## Look

fill <color|none>, line <color|none>, line-width N, dashed, opacity N (0-100), text-color <color>, text-size N, font sans|serif|mono, bold, italic, underline, strike, align left|center|right, valign top|middle|bottom, text-highlight <color|none>, line-height N (positive multiplier), paragraph-gap N (non-negative em), padding N (non-negative canvas units), text-fit fixed|height (free text may grow vertically), vertical, rotate N, icon-color <color>, badge <icon key> (frames: an icon in the corner), title header|top|side (frames: a header bar, plain text at the top left, or vertical down the side). Text size must be positive. Flags take off to turn off (bold off); value properties take default to return to the type's default (fill default).

Rectangles and service nodes accept corners square or corners rounded. For example, node block rectangle size 80,80 corners square draws a square. Rectangular woodworking views default to square corners. Use corners default to inherit the named style or drawing default.

Named styles are declared once and used by name. A style's name must not be a stencil's name (rectangle, ellipse, decision, service, database, cloud, person, junction, separator):
  style region line #00a1c9 dashed title top badge lucide:Flag text-color #00a1c9
  frame r1 "us-east-1" region { ... }
An item's own look applies over its style. Restating a style replaces it everywhere it is used.

## Flags, tags, tasks and links

Any item or line takes these among its attributes, whatever its type; canonical output prints them after what the item is and before its look:
- locked: pointer edits in the browser leave it alone until someone unlocks it; agents may still change it. locked off unlocks.
- collapsed: an item that holds or heads others shows without them; a frame shrinks to its title bar, a topic keeps its node, and a count badge says how many are folded away. Shared with everyone. collapsed off expands.
- jump: a jump point, listed by name in the Navigate panel so anyone can fly to it; mark the few objects people will want to return to. jump off removes it.
- numbered: a topic's branches show tiered numbers, 1, 1.1, 1.2, in the order they sit, so a person or an agent can say "change 2.3". numbered off removes them.
- clock time, clock stopwatch or clock timer <seconds>: a node shows the time of day, counts up, or counts down to zero, above its name; only nodes take it. Add running to start it as you write it: node t "Break" clock timer 300 running. Restating the clock without running stops and resets it. Each person's browser does the counting, so readings agree to within the difference between their clocks, and the time of day shows in each reader's own time zone. A file also carries elapsed <seconds> for what a stopped clock has counted and started <milliseconds> for when a running one began. clock none removes it.
- tags a, b, c: free categorical words of letters, digits, _ and -. Restating tags replaces the list; tags none clears it.
- marker star|circle|square|triangle|diamond|hexagon: a small shape badge whose meaning the room decides; marker none removes it.
- task open|done: a checkbox in the label; a holder or topic over tasks shows how many are done. task none removes it.
- link "https://…" or link <id>: a web address, or an item or slide to fly to; link none removes it.
- property <name> "value": a named value the item carries, such as property owner "Ada" or property ticket "ARC-12"; write several. People see them on hover. property <name> none removes one.
- edited "name" at <milliseconds>: who last changed the item and when. The canvas sets it on every edit by a person or an agent; files carry it.

## Repository source references

Any item or line accepts source "repo/path" with optional anchor "opaque target". Repeat source to name several targets; adding the same path/anchor twice keeps one reference. Paths are relative to the repository root, use / separators and may end in / for folders; absolute paths, URLs, backslashes, empty segments and . or .. segments are refused. Paths and anchors are single-line text. No source existence or symbol check is performed. An omitted anchor names the whole file/folder. Reads and exports sort references by path, then anchor.

  node storage "Storage" source "src/storage/" source "src/schema.ts" anchor "Order"
  edit storage source "src/schema.ts" anchor "Order" off
  edit storage source none

source adds one exact path/anchor pair, off removes that exact pair, and source none clears all references. Omission preserves them. An item's ordinary link is separate. Copying/remapping canvas ids leaves source targets unchanged; source comments must be maintained deliberately for the new diagram/item identity.

Bidirectional repository linking also requires a real comment in the relevant source file, containing the repository-relative diagram path, stable item id and relationship context. For example: // Arconis: docs/architecture.arconis#item=storage — persistence boundary. Use the source language's comment syntax and place it beside the relevant declaration, or at module scope for a module-level relationship. For folders, use an appropriate existing entry point or documentation file. Agents edit the diagram through write and the source comments through their normal repository tools; Arconis does not create those comments or open a checkout. Follow a backlink by opening the diagram file with the CLI and reading the named item. No derived reverse index substitutes for the source comment. The browser only sets this metadata; it does not resolve, browse, open, display or edit the referenced source.

## Changing what exists

- Restate an item by its id to change it: node api "Orders API v2" fill #fff7d6. Only what you write changes.
- edit <id> <attributes> does the same without naming the type.
- An existing id named alone inside a block moves that item into the block: frame r2 { api }
- Restate a line by its id: a -> c as w1 "new label"
- delete a, b removes items with everything they hold and their lines.
- tidy <id> lays out a mind map's topics under the given topic the way that topic remembers, which to begin with is each branch on the side it already lies. tidy <id> right, left or down puts every branch on that side or beneath; balanced alternates the branches between the two sides; sides returns to keeping each where it lies; compact tightens the gaps; sorted orders branches by name: tidy root down sorted. The topic remembers the words given, so a later tidy <id>, or Tidy in the editor, lays the tree out the same way; a file carries them on the topic as tidy down sorted among its attributes.
- title "Canvas name" renames the canvas.
- scale 100 represents 1 "m" calibrates distances without changing object coordinates. scale none clears calibration. Distances must be positive and finite; the unit is a quoted label of at most 32 characters. Files preserve the shared scale; coordinates remain canvas units.
- A frame or group can set panel-scale 48 represents 1 "in". Its contents inherit this drawing scale through their holders. The border uses its parent's scale. Edit a populated panel with panel-scale to magnify its contents around its top-left corner or panel-scale inherit to return to the enclosing scale. Use edit <id> calibrate-panel 100 represents 1 "in" to assign a known distance to existing geometry. The positive panel-padding-scale multiplier records the layout margins of a magnified panel. Wood depictions always follow the dimensions of their physical part in their view's scale.

## Drawings and markup

Use drawing for an editable world-coordinate path, ordinary frames/groups to collect artwork, and highlight for an outline attached to a workspace object:

  drawing mark markup ink arrow points 10,20 180,90 line #e64980 line-width 4 arrow arrow
  highlight attention target api line #ffcc00 line-width 4
  stamp vote "👍" target api spot 0.25,0.8 size 36,36
  frame diagram "Artwork" at 200,100 size 400,300 scale-contents title top fill none {
    drawing box ink rectangle points 220,120 360,120 360,220 220,220 220,120 closed fill #ffeeaa
  }

markup places ink above the workspace; workspace makes it ordinary content. Existing drawings without markup remain ordinary content. Browser Draw targets the chosen content layer; Markup targets annotations, using the same brushes. For agents, use workspace in-layer <layer id> or markup explicitly. Use edit <id> workspace in none in-layer <layer id> to move marks to a content layer; edit <id> markup in none returns them to Markup. Highlights default to markup but accept workspace and in-layer too; they follow target movement/size/rotation and disappear with their target. They change no target style.

stamp <id> "<emoji>" sticks an emoji over the canvas, as people do to vote or react; it is always markup. With target <object id> it follows that object and is counted beneath it, and disappears with it. spot x,y places its centre as fractions of the object's box (default 0.5,0.5), so an attached stamp takes no at. edit <id> target none at x,y lets it go. Without a target, place it as any box. A stamp cannot sit on a slide, a band, a line or other markup. Each stamp is one person's mark: when asked for a tally, count the stamps by name per target, and do not add or remove stamps on people's behalf.

ink freehand|line|arrow|double-arrow|rectangle|ellipse|polygon|bracket|brace|cloud names a drawing's geometry convention. points explicitly supplies its path, including shape paths; ink alone does not generate points. closed closes a path for filling; closed off opens it. arrow and start-arrow control arrowheads. stroke-opacity N (0-100) controls ink transparency independently of fill opacity; highlighter strokes use a broad line-width and stroke-opacity around 30. gradient <color|none> sets the second fill color, gradient-angle N sets its clockwise direction in degrees. Gradient and solid fills require a closed drawing path. All new look terms also work in named styles and support default clearing.

Markup is shared, saved and undoable, with no expiration. Tool selection and layer visibility are personal editor state. Ink edits use the existing atomic write and agent-local undo. A saved file and MCP read return these exact records.

Frames and groups accept scale-contents (or scale-contents off). Editing an existing panel's size with this enabled scales descendant positions, dimensions, path points, text and paint once, including nested content. Pictures and vendor icons keep their proportions. Ordinary panels leave child geometry unchanged; file declarations keep geometry exactly as written. Panels do not clip their contents. Markup cannot be a connector endpoint; remove connectors in the same write before converting connected ink to markup. An invalid conversion rejects the whole write without changing the canvas.

## Layers

  layer <id> ["name"] [above <id> | below <id>] [locked | locked off] [default]
  <item or line> in-layer <id>
  merge <id> into <id>
  delete layer <id>

Content layers stack the workspace in named collections, bottom to top, beneath markup; slides sit beneath every layer. A new layer goes on top unless placed above or below another, and restating an existing layer renames or moves it. The base layer, id base and named Workspace until renamed, always exists and holds items that name no layer. in-layer <id> puts a top-level item or line in a layer, on top of what is already there in stacking order; in-layer base returns it. What a frame, group or other holder holds is in the holder's layer, so in-layer on a held item is refused: move the holder, or the item out of it, which keeps the layer it was in. merge a into b moves a's items onto the top of b and removes a. delete layer a removes a with everything in it. The base layer cannot be merged away or deleted. Each person hides layers and picks the layer for new objects in their own browser; reads always include every layer. locked makes the pointer pass over everything in the layer, for everyone in the browser, until locked off; it guards against accidents only, and your writes still change a locked layer's items. default makes the layer the one each person's new objects go into when they enter the room, until they pick another; layer base default returns that to the base layer. A locked layer cannot be the default, so unlock it or name another default first.

Every item and line accepts z <number>, its finite stacking position: larger values draw in front within its layer and holder. Layer order, containment, slides and markup keep their precedence over z. edit a z -2.5 changes only its stacking; an edit without z keeps the previous value, and a new declaration without z goes above existing content. Equal z values draw in id order on every peer. Reads and files include z explicitly, so statement order does not determine visual stacking. Import into an empty document retains z; import into an occupied document adds the source stack above existing content, retaining its relative order even when conflicting ids are remapped. No-change exports retain the stored numbers rather than renumbering items.

Canonical reads and files group objects by layer and holder, sorting siblings by world Y then X, followed by type, name, z and remaining printed content. Completely identical ties retain drawing order. Connections follow their referenced objects, sorted by the upper-left bounds of their endpoints and bend points, not their relative label coordinates. Drawings use path bounds; highlights use their target geometry. A move can relocate a statement in the file without changing its stacking. Point sequences, discussion chronology and deck numbering retain their own meaning.

  opening <id>        the item the room opens on for everyone who enters without a link to another; it is marked as a jump point
  opening none        the room opens at the origin again

  layer notes "Review notes"
  note n1 "Check the retry policy" in-layer notes right of api

## Slides

  slide [id] ["name"] deck <deck> [N] [placement] [{ items }]

A slide is a fixed-size viewport over the canvas, 1280 by 720 unless sized, that presents what lies within it. To present existing content, place a slide over its region; this does not copy the content or change its holder. A slide holds nothing: its block places new items over it, within its area, but they stay where they are when the slide later moves or is deleted, and in <slide> is refused. It keeps its size. A deck is the name its slides share, written bare or in quotes, and N is the slide's number in that deck; without a number a slide takes the next, and without a deck it joins the deck named deck. People present a deck in number order, so renumber with edit s3 deck pitch 2. Comments on a slide are its speaker notes. A slide numbered 0 is the deck's template: the top-level items centred within it, with what they hold, are drawn under every other slide of the deck, at the same place within each, and a presentation skips it. slide t deck pitch 0 at 0,0 { text "Acme" at 1100,680 size 160,30 } puts the company name at the bottom right of every slide in pitch.

## Discussions

  comment on <id> "text"          start a discussion on an item
  reply <discussion id> "text"    reply to one
  resolve <discussion id>         resolve one; reopen <discussion id> reopens it
## Reading

What you read is written in this same language: a file is the whole canvas in it. Read output may add // notes such as which items overlap.

## Example: batched workspace

Send this entire example in one write, using ids free on the current canvas. All ids and references are chosen before the call; no generated-id round trips are needed. It creates two diagrams, a wireframe and a mind map, then places four slide viewports over those originals and authors one shared footer in a template. Call check_layout after the batch and review its advisory findings.

${BATCH_EXAMPLE}

## Example: a section of an architecture

  style region line #00a1c9 dashed title top text-color #00a1c9
  style layer line #d5dbdb fill none title side
  frame r1 "Region" region {
    node s3 "Ingestion" / "Amazon S3" icon aws:Amazon-Simple-Storage-Service
    node kinesis "CDC Event Stream" / "Amazon Kinesis" icon aws:Amazon-Kinesis below s3 gap 60
    frame logic "Logic Layer" layer row gap 50 right of s3 gap 200 {
      node fn "Serverless" / "AWS Lambda" icon aws:AWS-Lambda
      node ecs "Containers" / "AWS Fargate" icon aws:AWS-Fargate
    }
  }
  kinesis.right -> s3.bottom
  s3 -> logic "Async Write"
`;

const [basics, ...sections] = LANGUAGE_REFERENCE.split(/^## /m);
const topics = [
  { topic: "basics", title: "Basics", content: basics.trimEnd() },
  ...sections.map((section) => {
    const title = section.slice(0, section.indexOf("\n"));
    const topic = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    return { topic, title, content: `## ${section.trimEnd()}` };
  }),
];

/** Focused source content, or its discovery index; nothing is silently truncated. */
export function languageHelp(topic?: string) {
  if (!topic)
    return [
      "The Arconis canvas language. Call canvas_help with a topic below, or all for the complete reference.",
      ...topics.map((entry) => `${entry.topic}: ${entry.title}`),
      "For complete batch construction, start with example-batched-workspace. For ordinary edits, use basics, items, placement and changing-what-exists.",
    ].join("\n");
  if (topic === "all") return LANGUAGE_REFERENCE;
  return topics.find((entry) => entry.topic === topic)?.content ?? null;
}
