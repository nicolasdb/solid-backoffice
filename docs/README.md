# Documentation

Organised the Diátaxis way: each page is one of four kinds, and says each
thing once. The FAQ holds no answers of its own; it points to where each
answer lives.

| Kind | For | Pages |
|---|---|---|
| Tutorials | learning by doing | none yet: the first will be a newcomer's first join (J1, built) |
| How-to guides | a task, for someone who knows what they want | [Set up a collective's pod](how-to/set-up-a-collective.md) · [Invite people](how-to/invite-people.md) · [Deploy the dev copy](how-to/deploy-the-dev-copy.md) |
| Checks | what has been run live, and how to run it again | [Manual tests](manual-tests.md) |
| Reference | facts to look up | [Collective files](reference/collective-files.md) (and [the pod tree](reference/collective-files.md#the-pod-tree)) · [The following file](reference/following-file.md) · [The collectives file](reference/collectives-file.md) · [Examples](examples/) |
| Explanation | why it works this way | [Membership](explanation/membership.md) · [Access rules](explanation/access-rules.md) · [Sharing with a collective](explanation/sharing.md) · [Following](explanation/following.md) · [Reading pods quickly](explanation/reading-pods.md) · [Four questions before a grant](explanation/four-questions.md) · [Documents: Word and PDF](explanation/documents.md) · [When another version is online](explanation/new-version.md) |

Outside `docs/`: [`templates/collective/`](../templates/collective/), what a
collective copies onto its pod (`config.ttl`, `membres.ttl`, and the
members' guide in French). It is pod content, not a page of these docs.

Also here: [FAQ](faq.md) · [Journeys](journeys.md) · [Slices](slices.md)
(where we are, and what gets built next) · [UX principles](ux-principles.md) (from the kit) ·
[Layout brief](layout-brief.md) (the layout decisions, and the canvas they were drawn on) · [slice D's brief](layout-brief-d.md).

Anything that concerns more than this app lives in solid-kit: the
[atlas](https://github.com/nicolasdb/solid-kit/blob/main/docs/atlas.md) and
the ADRs. Most questions about sharing are answered by
[ADR 006](https://github.com/nicolasdb/solid-kit/blob/main/docs/adr/006-membership-and-publication-by-pull.md),
because the collective's agent does the collecting, not this app.
