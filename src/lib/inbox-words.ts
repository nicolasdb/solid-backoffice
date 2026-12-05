/**
 * Messages the admin page has no special place for, said in words
 * (issue #52). Known ActivityStreams types read as a sentence; an unknown
 * one keeps a generic line, with the short type name, never the full IRI.
 */
import { trimAddress } from "../ui/address";
import type { InboxMessage } from "./admin";

const AS = "https://www.w3.org/ns/activitystreams#";

/** "Accept" for "https://www.w3.org/ns/activitystreams#Accept"; the last part of any other IRI. */
export function shortType(rawType: string | null): string {
  if (!rawType) return "unknown";
  return rawType.split(/[#/]/).filter(Boolean).pop() ?? "unknown";
}

/**
 * One line for a message. `names` holds the names already read, by WebID
 * for people and by IRI for a collective; anything else shows by short address.
 */
export function describeMessage(message: InboxMessage, names: Map<string, string>, podUrl: string): string {
  if (message.problem) return message.problem;
  const who = message.actor ? (names.get(message.actor) ?? trimAddress(message.actor, podUrl)) : "Someone";
  // A collective or person named by their own description shows by that name.
  const where = (iri: string | null) => (iri ? (names.get(iri) ?? trimAddress(iri, podUrl)) : null);
  const object = message.object ? `: ${where(message.object)}` : "";
  switch (message.type === "other" ? message.rawType : null) {
    case AS + "Accept": return `${who} accepted you${message.target ? ` into ${where(message.target)}` : ""}.`;
    case AS + "Reject": return `${who} refused your request.`;
    case AS + "Remove": return `${who} removed you.`;
    case AS + "Move": return `${who} moved${message.target ? ` to ${where(message.target)}` : ""}.`;
  }
  if (message.type === "Announce") return `${who} shared a folder${object}.`;
  if (message.type === "Undo") return `${who} stopped sharing${message.object ? ` ${where(message.object)}` : ""}.`;
  if (message.type === "Join") return `${who} asked to join.`;
  return `A message of type ${shortType(message.rawType)}.`;
}
