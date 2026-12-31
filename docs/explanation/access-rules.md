# Access rules: which ones apply

How a Solid server (WAC, `.acl` files) decides who can reach an item, and
what that means for the choices in Pods and for sharing.

## Nearest wins

Rules do not flow down from the pod's root and add up. The server starts
from the item and looks **up**:

1. The item's own `.acl`, if it has one.
2. Otherwise the folder it sits in, then that folder's folder, up to the
   pod's root. The first `.acl` found applies, through its `acl:default`
   rules.

The first `.acl` found is the only one used. Nothing merges, and nothing
higher up overrides it.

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
  that leaves you out locks you out under WAC alone (some servers, CSS
  among them, still let a pod's owner in). The app always writes you in.
- **A new pod's root gives public Read** to what inherits from it. A folder
  with no rules anywhere between it and the root is public.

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
  turned into "Can read" names items they can still only read, too. When anyone
  is taken off, that includes a person named only on the item: they
  could open the folder too, and no longer can.
- **Not named**: a folder that only shows its list, not what is inside; a
  message box (add only), unless adding was taken away; you.
- **Check these**: rules this app does not understand (a group, an app). They
  may let someone in.
- **Not everything could be checked**: some rules or a folder could not be
  read or understood, or the look reached its limit: 500 items or 30 seconds,
  the nearest levels first.

When everything was checked and nothing is open to them, there is no message.
The app never changes these rules by itself: they may be on purpose. The
message stays until you dismiss it or sign out, and the look goes on when you
open another screen. Another save inside the same folder, or moving, renaming or
deleting something in it, looks again; an item moved out of the folder stays
named until it is closed itself, even when the folder is deleted. Taking access away on another folder replaces the message; any other save
there leaves it alone. Other ways of
taking access away do not look inside yet: an agent's folders under You,
deleting an agent, removing a member of a collective you run.

## In sharing

Sharing uses exactly this. The folder you picked gets rules of its own
when shared: a copy of what it followed, plus the collective's agent.
Stopping takes that agent out and leaves the rest; deleting the folder's own
rules, so it inherits again, is a separate choice ("Reset to inherit").
→ [Sharing](sharing.md#folder)

A file you set apart inside the shared folder keeps its own rules: if they
leave out the collective's agent, the agent cannot read it, and if they
say public, it is public.
