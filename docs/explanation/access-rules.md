# Access rules: which ones apply

How a Solid server (WAC, `.acl` files) decides who can reach an item, and
what that means for the choices in Pods and for sharing.

## Nearest wins

The idea to unlearn: rights are not handed down from folder to folder and
added up. The nearest rules win, alone. For example, `trip/` is public, and
`trip/map.md` has rules of its own that say public too. You close `trip/`:
the files without rules of their own close with it, and `map.md` stays public.

The server starts from the item and looks **up**:

1. The item's own `.acl`, if it has one.
2. Otherwise the folder it sits in, then that folder's folder, up to the
   pod's root. The first `.acl` found applies, through its `acl:default`
   rules.

The first `.acl` found is the only one used. Nothing merges, and nothing
higher up overrides it.

## A folder's rules have two reaches

Each rule in a folder's `.acl` says what it covers:

- **The folder itself** (`acl:accessTo`): with Read, seeing the list of what
  is in it.
- **What is inside** (`acl:default`): every item, at any depth, that has no
  nearer rules.

A rule can have one reach or both, and one says nothing about the other. A
folder can show its list to anyone while its files stay closed, or the
reverse. Mixing them up opens files by accident: public Read meant for the
list only, copied with `acl:default` added, makes everything that follows
that folder public.

## What follows

- **Closer beats higher.** A file in `output2/hyperscope/` with its own
  public Read is public, whatever `output2/` and `hyperscope/` say. A
  folder cannot make the items inside it more private than they made
  themselves.
- **More private than the folder above takes rules of its own.** There is
  no "deny": an item is private by having an `.acl` that leaves others out.
- **"Inherit from parent" is not a rule.** It is the absence of an `.acl`:
  choosing it in Pods deletes the item's own. What the item then follows
  depends on the folders above, and changes when they change.
- **Every `.acl` stands alone.** It should name you with Control: one
  that leaves you out locks you out under WAC alone (some servers still let a
  pod's owner read and change the rules, though not open the item: CSS does
  when each pod is a storage of its own). The app always writes you in.
- **A new pod's root is public, what follows it is not.** On CSS the root
  gives public Read on itself only: anyone can see its list, and a file or
  folder with no rules between it and the root is yours alone. The files a
  new pod starts with that are public (`README`, `profile/card`) have rules of
  their own.

Pods shows, for each item, whether its rules are its own or inherited, and
from which folder ("Who can access it").

## Still open inside

So closing a folder does not close everything in it. After a save that takes
access away from someone on a folder, or on the pod itself, the app looks
inside and names what still lets them in. It does so after a save in "Who can
access it", after a hand edit of the technical rules, and after "Stop sharing".
The save finishes first.

- **Named**: items at any depth with rules of their own where someone who just
  lost any access can still read or change, by their WebID, as "anyone with the
  link" or as "anyone signed in", with all they can do there. So "Can edit"
  turned into "Can read" names items they can still only read, too. When
  "anyone with the link" is taken off, that includes a person named only on the
  item: they could open the folder too, and no longer can.
- **Not named**: a folder that only shows its list, not what is inside; a
  message box (add only), unless adding was taken away; you.
- **Check these**: rules this app does not understand (a group, an app). They
  may let someone in.
- **Not everything could be checked**: some rules or a folder could not be
  read or understood, or the look reached its limit: 500 items or 30 seconds,
  the nearest levels first.

When everything was checked and nothing is open to them, there is no message.
The app never changes these rules by itself: they may be on purpose. The
message stays until you dismiss it, undo "Stop sharing" or sign out, or until a
new look finds nothing left to say. The look goes on when you open another
screen. Another save inside the same folder,
or moving, renaming or deleting something in it, looks again; an item moved out
of the folder stays named until it is closed itself, even when the folder is
deleted. Taking access away on another folder replaces the message; any other
save there leaves it alone. Other ways of taking access away do not look inside
yet: an agent's folders under You, deleting an agent, removing a member of a
collective you run.

## In sharing

Sharing uses exactly this. The folder you picked gets rules of its own
when shared, if it had none: a copy of what it followed, or, for a folder made
at that moment, only you. The collective's agent and your own agents are added
to them; when the rules that apply already let them in, nothing is written.
Stopping takes the collective's agent out and leaves the rest, unless you
choose otherwise: to follow the folder above again, which deletes the folder's
own rules, or to keep only you and your agents. If the agent reads through a
folder above, stopping here does not close that.
→ [Sharing](sharing.md#folder)

A file you set apart inside the shared folder keeps its own rules: if they
leave out the collective's agent, the agent cannot read it, and if they
say public, it is public.
