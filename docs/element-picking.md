# Point at element

The captain points at any element on the desktop - in Infinitary's own window, another application or an OS surface - and the pick becomes part of their next message, so the first mate or a crewmate reads structured context about the exact thing instead of a prose description of where it is.
This page owns the pick, what it resolves to and how it reaches the agent.

## Why

Feedback on anything visual is about a place, and most of what a person wants changed is not inside Infinitary's own window: it is a button in another application, a panel of the OS, a web page.
Pointing at a card or a page already covers their own surfaces (`docs/card-threads.md`, "Pointing at a card"; `docs/task-browser.md`, "Pointing at a page"); the pick here is the desktop-wide one.
The captain chose the general mechanism on SCR-334's moonshot plan: what a cloud agent can never reach - native applications, installers, the OS itself - becomes a point-at-able target for the crew.

## Starting a pick

The window command `elements.point` (Ctrl+Shift+E, or ⌘⇧E on a Mac) starts a session from anywhere in the window, or by name in command search.
The desktop freezes: each display is photographed once, and a fullscreen window on it paints that frozen frame dimmed, so what the captain points at is exactly what they saw, on every compositor.
This is why the windows are pictures rather than glass: a Wayland session has no transparency or always-on-top guarantee an overlay could lean on, and a frozen frame needs neither.

- **Pointer**: one click on the element captures it.
  The click never reaches the application beneath, because there is no beneath - the window that takes it is the picture.
- **Keyboard**: the arrows move a crosshair, Shift with an arrow moves it faster, Enter captures and Escape cancels.
- Escape, or the session's windows closing, ends the pick with nothing captured, and nothing is left behind.

## What a pick resolves to

The point resolves down one fixed order, never dead-ending:

1. **The app's own windows** - the main window, panels, a watched task browser - resolve through the page's own DOM and accessibility tree, read over the debugger the window already trusts (`src/main/elements/webSurface.ts`).
   The capture carries the element's role, accessible name, CSS selector path, dom id, its ancestors and the page's address, with keys hidden as every browser read hides them.
   Nothing is sent to the page; the reads are observational.
2. **Other applications** resolve through the operating system's accessibility tree (`src/main/elements/linuxOsTree.ts` on Linux, read through AT-SPI by the machine's own python and binding, which the desktop already keeps).
   The capture carries the application's name, the window's title, the element's role, name and bounds and its ancestry up to the window.
   AT-SPI exposes no point lookup across applications, so the read hit-tests by walking each application's tree for the deepest element whose screen extents hold the point.
3. **Everywhere** falls back to the region: the place on screen with its picture and coordinates, which always works.
   The capture says why - no tree on this system, a tree that names nothing here, or a point outside every window the tree knows - so the agent knows to go by the picture rather than invent an identity.

A capture never fails: worse resolution degrades the identity, never the pick itself.

## What the captain reviews

The capture lands in the main composer's chips (`src/renderer/src/app/elementCaptures.ts`):

- the structured block as a paste chip, so the exact words the agent will read sit in the draft where the captain reads or removes them;
- the crop of the frozen frame around the element as a picture attachment beside it, so the agent sees what the captain saw;
- the composer takes focus for the words that say what should happen to the thing.

Removing either chip keeps the rest of the draft; nothing reaches an agent before the send, and a capture never outlives the draft it rode.
The picture is cropped from the same frozen frame the captain pointed at, never a second capture of a desktop that moved on: pictures of the desktop are taken only in the moment the captain asks for them, and kept nowhere but the message they ride.

## What the agent reads

The paste chip's text is the structured block (`elementCaptureBlock` in `src/shared/elementPicking.ts`), after the captain's words in the same message:

```
Pointed at element 1 (attachment 1 is the element's region of the frozen frame around it):
- application: Text Editor
- window: "release-notes.md"
- element: button "Save"
- screen box: 812,421 96×34 in screen points
- states: focused
- ancestry: application "Text Editor" > frame "release-notes.md" > panel
- resolved through: the operating system's accessibility tree
```

A chromium capture carries the selector, dom id and page address instead; a region capture says plainly that the tree named nothing and to go by the screenshot and the box.
The picture rides the message as one of its pictures.

## Where it stands on each system

- **Linux**: the whole path.
  The OS tree read needs the desktop's AT-SPI python binding (python3 with `gi.repository.Atspi`), which GNOME and KDE desktops keep; a machine without it degrades to the region fallback, never to failure.
  Wayland compositors report coordinates in their own spaces, so a multi-display Wayland session may resolve a foreign application's elements loosely; the app's own windows are unaffected, since they resolve through their own tree.
- **macOS and Windows**: the chromium order and the region fallback.
  The OS-tree adapters are follow-ups; the resolution order is where they slot in.

## Tests

- Unit: `src/shared/elementPicking.test.ts` (the capture shape, the chip words, the block the agent reads), `src/main/elements/webSurface.test.ts` (which window a point belongs to), `src/main/elements/picker.test.ts` (one session, one pick, cancel captures nothing, no double pick).
- The journey in `tests/e2e/element-picking.spec.ts` drives the pick by keyboard and reads the chips it leaves.
