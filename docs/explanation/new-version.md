# When another version is online

The server cannot reach a tab that is already open. Left alone, that tab goes
on writing to pods with old code, and the parts it loads on demand (diagrams,
Word files) are gone from the server. So the tab looks for itself
(`src/version.ts`), says so at the top of the page, and offers to reload.

## What counts as another version

The names of the scripts and stylesheets that `/` starts with. Each name holds
a hash of its content, so:

- the same code built again is the same version, and nothing is said;
- other code is another version, newer or older. After a rollback the tab
  runs files the server no longer has, so it is asked to reload too;
- if the server is put back to what the tab runs, the message goes away.

`<meta name="app-version">` is not used: its commit changes when the code does
not. An answer that is not the app (an error, a sign-in page of a Wi-Fi
network) says nothing, and neither does no answer.

## When it looks

- Every ten minutes while the tab is in view, and never while it is hidden.
- On coming back to the tab or to the network, at most once a minute.
- Just before a change to rules, a move or a delete.
- When a part of the app does not load.

It is one request for `/`, a few kilobytes, to the app's own server, never to a
pod. It goes past the browser's cache, so it needs no cache header from the
server.

## How firm it is

| What you do in the old tab | What happens |
|---|---|
| Read, write and save a text, upload, follow, save your name | It works. A save is refused only if someone changed the file since. |
| Change who can access something, share, stop sharing, manage members or agents, set up a collective, rename, move, delete | Refused before the first write. Nothing is changed, and the message says why. |

The Undo of one of these is refused in the same way.

There is no "do it anyway". A mistake in old code that writes rules can open
closed files to anyone, and a delete cannot be undone; a reload takes seconds.
Saving a text stays possible because it is how someone gets their work out of
the old tab.

When the server gives no answer within four seconds, the change goes ahead,
unless the tab already knows of another version: the app's server being
down must not stop someone from closing a folder on their pod.

During that wait the page takes no click and no key, so what is written is
what was on screen at the press. The exception is a way out: closing,
cancelling, following a link, Escape or the browser's Back. Then nothing is
written.

## What a reload could lose

Nothing reloads by itself. Reload first looks for text that is not saved: a
file open in Pods, even when another screen is showing, a draft of who can
access something, or a field typed in. It then says so, and only a second
press ("Reload anyway") goes on. While a move, a delete, an upload, an Undo or
another change is being made, it does not reload at all, whatever screen is open.

While the panel for who can access something is open, the message at the top is
hidden: a click on it would close the panel and drop what was typed there. A
refused Save is explained in the panel, with the text still there to copy.

## Limits

- A copy of `dist/` that is replaced file by file, as on the dev copy, can be
  half done when someone reloads: `index.html` is new and its script is not
  there yet, so the page is blank. Reloading once more, when the copy is done,
  is enough. The published image is replaced as a whole.
- A tab opened on a version from before this message existed cannot be told.
