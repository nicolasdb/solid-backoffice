# Following

A reader for what others share with you: a folder a teammate opened to you,
a feed, a bundle, any address. It is the part of the backoffice that looks
outward, and it only reads.

The name follows platforms people already use: you *follow* an address and
can *unfollow* it. "Feeds" was the alternative; it fits RSS readers but not
a shared folder.

## What it does

- Add an address to follow. The app checks it can read it with your WebID
  before keeping it.
- A list with a title and a short excerpt for each, sorted by latest change
  or by favourites.
- Open one to see its content and details.
- Download, mark as favourite, unfollow.

What you follow, and your favourites, are stored on your own pod
(`settings/following.ttl`, [reference](../reference/following-file.md)), so
any app of yours can read the same list.

## What it reads, and when

Every read on someone else's pod may land in their access log, so the list
reads only your own pod: each entry keeps the title and excerpt you saw on
your last visit. An address is read twice in its life as an entry: once when
you follow it (to check your WebID can read it; nothing is kept otherwise),
and each time you open it. Inside a followed folder, rows show each item's
type and size from the folder's listing, not its first line: that would be
one more read per file on their pod.

## Links, and who can open them

A pod address opened in a browser tab is read by nobody in particular: the
sign-in lives inside the app, not in a cookie the pod could see, so anything
that is not public answers "Not logged in". So:

- **Inside the app**, a link to something on your own pod opens it in Pods
  (your shared folder, on a collective's screen).
- **To send someone**, each item's `···` menu has "Copy link": the item's own
  address. Anyone can open it in a browser if the item is public. Otherwise,
  the person you shared it with pastes it into "+ Add an address", in Pods.
  The copy itself shares nothing, so the menu then says who can open the item,
  from its rules as they are at that moment, inherited ones included. It names
  only those who may read: someone who may only add or write is not counted.
  When a rule is one the app does not understand (a group, an app), or the
  rules may not be read, it says it cannot tell rather than guess. "Add a
  person" and "Make it public" open the access panel, where nothing changes
  before Save; "Copy a message to send" gives a text to paste, and the app
  sends nothing.
- **Older links to this backoffice**, `…/?open=<address>`, are no longer given
  but keep opening. Whoever opens one signs in if needed, on a form that offers
  this backoffice's own server in one click or another one to type, and no
  account to create: without one, the person to ask is the sender. (An
  invitation to a collective, `?collective=`, wins over it.) They land on the
  item read with their WebID, a "Follow it" button beside it; on their own pod,
  it opens in Pods. When their account may not read it, the page says so in the
  same words for a forbidden and a missing item, so it reveals neither, and
  offers to sign in with another account. Pasted into "+ Add an address", it follows the address
  inside.

On our provider, a raw pod address could also send a browser to the
backoffice: that is the server's "default application", a provider
setting ([slices, D](../slices.md#d--provider-layer-shown-only-on-our-provider)).

## When the source moves

You follow an address, not a document. If its owner renames or moves it,
the address answers 404 and the entry says "cannot be read now", its page "This
account may not open it"; it stays
in your list with what you last saw, until you unfollow it. Solid has no
redirect for a moved resource, and the owner's pod does not know who
follows it. Today someone has to send you the new address; the owner
telling followers through their inbox is a later idea
([slices, "Your inbox, later"](../slices.md#d--provider-layer-shown-only-on-our-provider)).

## What it does not do

It never writes to someone else's pod, and it cannot list what is shared
with you: Solid has no way to ask "what may this WebID read". Someone has to
send you the address.

Every read on someone else's pod may appear in their access log. That is
intended.
